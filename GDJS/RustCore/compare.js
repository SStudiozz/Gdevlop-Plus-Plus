#!/usr/bin/env node
/**
 * Compare the original `Runtime/polygon.ts` (taken from git HEAD, before the
 * WASM core was added) with the WASM path of the working copy.
 *
 * This is the honest before/after measurement: the "before" module has no WASM
 * glue at all, so no dispatch or bailout cost can leak into it.
 *
 * Usage: node GDJS/RustCore/compare.js [iterations]
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const esbuild = require(path.join(__dirname, '..', 'node_modules', 'esbuild'));

const gdevelopRoot = path.join(__dirname, '..', '..');
const currentPath = path.join(__dirname, '..', 'Runtime', 'polygon.ts');
const originalSource = execSync('git show HEAD:GDJS/Runtime/polygon.ts', {
  cwd: gdevelopRoot,
  maxBuffer: 10 * 1024 * 1024,
}).toString();

const compile = (source) =>
  esbuild.transformSync(source, { loader: 'ts', target: 'es2020' }).code;

const makeModule = (code) => new Function(code + '\nreturn gdjs;')();

const original = makeModule(compile(originalSource));
const current = makeModule(compile(fs.readFileSync(currentPath, 'utf8')));
current.WasmCore.setEnabled(true);
if (!current.WasmCore.getInfo().available) {
  console.error('WASM core unavailable, cannot compare.');
  process.exit(1);
}

let seed = 42;
const random = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

const makePolygon = (namespace, centerX, centerY, radius, count) => {
  const angles = [];
  for (let i = 0; i < count; i++) angles.push(random() * Math.PI * 2);
  angles.sort((a, b) => a - b);
  const polygon = new namespace.Polygon();
  for (let i = 0; i < count; i++) {
    const distance = radius * (0.5 + random() * 0.5);
    polygon.vertices.push([
      centerX + Math.cos(angles[i]) * distance,
      centerY + Math.sin(angles[i]) * distance,
    ]);
  }
  return polygon;
};

const clone = (namespace, polygon) => {
  const copy = new namespace.Polygon();
  for (const vertex of polygon.vertices) copy.vertices.push([vertex[0], vertex[1]]);
  return copy;
};

// --- Equivalence between the original code and the WASM path ---------------

let mismatches = 0;
for (let i = 0; i < 300; i++) {
  const count1 = 3 + Math.floor(random() * 46);
  const count2 = 3 + Math.floor(random() * 46);
  const source1 = makePolygon(original, 0, 0, 40, count1);
  const source2 = makePolygon(original, 10, 5, 40, count2);
  const ignore = random() > 0.5;

  const before1 = clone(original, source1);
  const before2 = clone(original, source2);
  const before = original.Polygon.collisionTest(before1, before2, ignore);

  const after1 = clone(current, source1);
  const after2 = clone(current, source2);
  const after = current.Polygon.collisionTest(after1, after2, ignore);

  if (
    before.collision !== after.collision ||
    before.move_axis[0] !== after.move_axis[0] ||
    before.move_axis[1] !== after.move_axis[1]
  ) {
    mismatches++;
    if (mismatches < 5) {
      console.error(
        `Mismatch case ${i}: ${JSON.stringify([
          before.collision,
          before.move_axis,
        ])} vs ${JSON.stringify([after.collision, after.move_axis])}`
      );
    }
  }
}
console.log(
  `Before/after equivalence: 300 collision tests, ${mismatches} mismatch(es).`
);
if (mismatches > 0) process.exit(1);

// --- Benchmark -------------------------------------------------------------

const iterations = parseInt(process.argv[2], 10) || 200000;

const run = (namespace, operation) => {
  for (let i = 0; i < 20000; i++) operation(namespace);
  const start = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) operation(namespace);
  return Number(process.hrtime.bigint() - start) / iterations;
};

const scenarios = [
  ['collisionTest 4 vertices (sprite hitbox)', 4, 4],
  ['collisionTest 8 vertices', 8, 4],
  ['collisionTest 32 x 48 vertices (collision mask)', 32, 48],
];

const rows = [];
for (const [label, count1, count2] of scenarios) {
  const polygon1 = makePolygon(original, 0, 0, 50, count1);
  const polygon2 = makePolygon(original, 20, 10, 50, count2);
  const before1 = clone(original, polygon1);
  const before2 = clone(original, polygon2);
  const after1 = clone(current, polygon1);
  const after2 = clone(current, polygon2);

  const before = run(original, (namespace) =>
    namespace.Polygon.collisionTest(before1, before2, false)
  );
  const after = run(current, (namespace) =>
    namespace.Polygon.collisionTest(after1, after2, false)
  );
  rows.push({ label, before, after, ratio: before / after });
}

const raycastRows = [];
for (const [label, count] of [
  ['raycastTest 4 vertices', 4],
  ['raycastTest 32 vertices', 32],
]) {
  const source = makePolygon(original, 0, 0, 50, count);
  const before = clone(original, source);
  const after = clone(current, source);
  const beforeTime = run(original, (namespace) =>
    namespace.Polygon.raycastTest(before, -60, -60, 60, 60)
  );
  const afterTime = run(current, (namespace) =>
    namespace.Polygon.raycastTest(after, -60, -60, 60, 60)
  );
  raycastRows.push({
    label,
    before: beforeTime,
    after: afterTime,
    ratio: beforeTime / afterTime,
  });
}

console.log(`\nBefore (git HEAD) / after (WASM), ${iterations} iterations, ns/op:`);
console.log(
  'operation'.padEnd(48) +
    'before'.padStart(11) +
    'after'.padStart(11) +
    'speedup'.padStart(10)
);
for (const row of [...rows, ...raycastRows]) {
  console.log(
    row.label.padEnd(48) +
      row.before.toFixed(1).padStart(11) +
      row.after.toFixed(1).padStart(11) +
      `${row.ratio.toFixed(2)}x`.padStart(10)
  );
}
