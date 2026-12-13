#!/usr/bin/env node
/**
 * Compare the WASM kernels with the JavaScript implementations of
 * `Runtime/polygon.ts` and measure both.
 *
 * `polygon.ts` is transpiled as-is: the JavaScript code is still in the file
 * (it is the fallback), so toggling `gdjs.WasmCore.setEnabled(...)` runs the
 * same public API through either implementation.
 *
 * Usage: node GDJS/RustCore/check.js [iterations]
 */
const fs = require('fs');
const path = require('path');

const esbuild = require(path.join(__dirname, '..', 'node_modules', 'esbuild'));

const polygonPath = path.join(__dirname, '..', 'Runtime', 'polygon.ts');
const source = fs.readFileSync(polygonPath, 'utf8');
const compiled = esbuild.transformSync(source, {
  loader: 'ts',
  target: 'es2020',
}).code;

/** Build a fresh `gdjs` namespace (fresh statics) from the runtime source. */
const makeGdjs = () => new Function(compiled + '\nreturn gdjs;')();

const gdjs = makeGdjs();
if (!gdjs.WasmCore || !gdjs.WasmCore.getInfo().available) {
  console.error(
    'WASM core unavailable:',
    gdjs.WasmCore && gdjs.WasmCore.getInfo()
  );
  process.exit(1);
}

// --- Helpers ---------------------------------------------------------------

let seed = 123456789;
const random = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

const makeConvexPolygon = (gdjsNamespace, centerX, centerY, radius, count) => {
  const angles = [];
  for (let i = 0; i < count; i++) angles.push(random() * Math.PI * 2);
  angles.sort((a, b) => a - b);
  const polygon = new gdjsNamespace.Polygon();
  for (let i = 0; i < count; i++) {
    const distance = radius * (0.5 + random() * 0.5);
    polygon.vertices.push([
      centerX + Math.cos(angles[i]) * distance,
      centerY + Math.sin(angles[i]) * distance,
    ]);
  }
  return polygon;
};

const copyPolygon = (gdjsNamespace, polygon) => {
  const copy = new gdjsNamespace.Polygon();
  for (let i = 0; i < polygon.vertices.length; i++) {
    copy.vertices.push([polygon.vertices[i][0], polygon.vertices[i][1]]);
  }
  return copy;
};

const sameNumbers = (a, b) => a === b || (Number.isNaN(a) && Number.isNaN(b));

let failures = 0;
const check = (label, value, expected) => {
  if (value !== expected) {
    failures++;
    console.error(`FAIL ${label}: got ${value}, expected ${expected}`);
  }
};
const checkFloats = (label, value, expected) => {
  for (let i = 0; i < expected.length; i++) {
    if (!sameNumbers(value[i], expected[i])) {
      failures++;
      console.error(
        `FAIL ${label}[${i}]: got ${value[i]}, expected ${expected[i]}`
      );
      return;
    }
  }
};

// --- Equivalence -----------------------------------------------------------

const cases = [];
for (let i = 0; i < 400; i++) {
  // Small polygons (the common sprite hitbox) and large collision masks.
  const large = i % 2 === 1;
  const vertices1 = large
    ? 16 + Math.floor(random() * 33)
    : 3 + Math.floor(random() * 6);
  const vertices2 = large
    ? 16 + Math.floor(random() * 33)
    : 3 + Math.floor(random() * 6);
  cases.push({
    p1: makeConvexPolygon(gdjs, 0, 0, 40, vertices1),
    p2: makeConvexPolygon(gdjs, 10, 5, 40, vertices2),
    ignoreTouchingEdges: random() > 0.5,
    ray: {
      startX: random() * 200 - 100,
      startY: random() * 200 - 100,
      endX: random() * 200 - 100,
      endY: random() * 200 - 100,
    },
  });
}

let collisions = 0;
let raycasts = 0;

for (let i = 0; i < cases.length; i++) {
  const test = cases[i];

  const run = (wasmEnabled) => {
    const namespace = makeGdjs();
    namespace.WasmCore.setEnabled(wasmEnabled);
    const p1 = copyPolygon(namespace, test.p1);
    const p2 = copyPolygon(namespace, test.p2);
    const collision = namespace.Polygon.collisionTest(
      p1,
      p2,
      test.ignoreTouchingEdges
    );
    const collisionCopy = {
      collision: collision.collision,
      moveAxis: [collision.move_axis[0], collision.move_axis[1]],
      center1: [p1.center[0], p1.center[1]],
      center2: [p2.center[0], p2.center[1]],
    };
    const raycast = namespace.Polygon.raycastTest(
      p1,
      test.ray.startX,
      test.ray.startY,
      test.ray.endX,
      test.ray.endY
    );
    const raycastCopy = {
      collision: raycast.collision,
      close: [raycast.closeX, raycast.closeY, raycast.closeSqDist],
      far: [raycast.farX, raycast.farY, raycast.farSqDist],
      edge: [raycast.edgeX, raycast.edgeY],
    };
    return { collisionCopy, raycastCopy };
  };

  const js = run(false);
  const wasm = run(true);

  check(
    `case ${i} collision`,
    wasm.collisionCopy.collision,
    js.collisionCopy.collision
  );
  checkFloats(
    `case ${i} moveAxis`,
    wasm.collisionCopy.moveAxis,
    js.collisionCopy.moveAxis
  );
  checkFloats(
    `case ${i} center1`,
    wasm.collisionCopy.center1,
    js.collisionCopy.center1
  );
  checkFloats(
    `case ${i} center2`,
    wasm.collisionCopy.center2,
    js.collisionCopy.center2
  );
  check(
    `case ${i} raycast collision`,
    wasm.raycastCopy.collision,
    js.raycastCopy.collision
  );
  checkFloats(
    `case ${i} raycast close`,
    wasm.raycastCopy.close,
    js.raycastCopy.close
  );
  checkFloats(`case ${i} raycast far`, wasm.raycastCopy.far, js.raycastCopy.far);
  checkFloats(
    `case ${i} raycast edge`,
    wasm.raycastCopy.edge,
    js.raycastCopy.edge
  );

  if (js.collisionCopy.collision) collisions++;
  if (js.raycastCopy.collision) raycasts++;
}

console.log(
  `Equivalence: ${cases.length} cases (${collisions} collisions, ` +
    `${raycasts} raycasts), ${failures} failure(s).`
);
if (failures > 0) process.exit(1);
