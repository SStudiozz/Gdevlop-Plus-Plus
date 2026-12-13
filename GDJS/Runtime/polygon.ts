/*
 * GDevelop JS Platform
 * Copyright 2013-2016 Florian Rival (Florian.Rival@gmail.com). All rights reserved.
 * This project is released under the MIT License.
 */
namespace gdjs {
  /**
   * @category Utils > Geometry
   */
  export type CollisionTestResult = {
    collision: boolean;
    move_axis: FloatPoint;
  };

  /**
   * @category Utils > Geometry
   */
  export type RaycastTestResult = {
    collision: boolean;
    closeX: float;
    closeY: float;
    closeSqDist: float;
    farX: float;
    farY: float;
    farSqDist: float;
    edgeX: float;
    edgeY: float;
  };

  /** Build a new object to store collision test results. */
  const makeNewCollisionTestResult = (): CollisionTestResult => {
    return { collision: false, move_axis: [0, 0] };
  };

  /** Build a new object to store raycast test results. */
  const makeNewRaycastTestResult = (): RaycastTestResult => {
    return {
      collision: false,
      closeX: 0,
      closeY: 0,
      closeSqDist: 0,
      farX: 0,
      farY: 0,
      farSqDist: 0,
      edgeX: 0,
      edgeY: 0,
    };
  };

  /**
   * Arrays and data structure that are (re)used by Polygon.collisionTest to
   * avoid any allocation.
   */
  const collisionTestStatics: {
    minMaxA: FloatPoint;
    minMaxB: FloatPoint;
    edge: FloatPoint;
    axis: FloatPoint;
    move_axis: FloatPoint;
    result: CollisionTestResult;
  } = {
    minMaxA: [0, 0],
    minMaxB: [0, 0],
    edge: [0, 0],
    axis: [0, 0],
    move_axis: [0, 0],
    result: makeNewCollisionTestResult(),
  };

  /**
   * Arrays and data structure that are (re)used by Polygon.raycastTest to
   * avoid any allocation.
   */
  const raycastTestStatics: {
    p: FloatPoint;
    q: FloatPoint;
    r: FloatPoint;
    s: FloatPoint;
    deltaQP: FloatPoint;
    axis: FloatPoint;
    result: RaycastTestResult;
  } = {
    p: [0, 0],
    q: [0, 0],
    r: [0, 0],
    s: [0, 0],
    deltaQP: [0, 0],
    axis: [0, 0],
    result: makeNewRaycastTestResult(),
  };

  /**
   * Rust/WASM kernels of the collision code.
   *
   * A small Rust module compiled to WebAssembly and embedded below as base64,
   * so that it ships with every export (HTML5, Android, Electron) without any
   * additional file to download or to declare in the exporter file lists.
   *
   * The module is instantiated synchronously on the first use. Each kernel
   * falls back to the plain JavaScript implementation when WebAssembly is not
   * available or when the core cannot handle the data (too many vertices), so
   * the behaviour is unchanged: the WASM path computes the exact same values,
   * it only keeps the per-frame loops out of JavaScript.
   *
   * Measured with `GDJS/RustCore/check.js`, only the separating axis collision
   * test (1.6x to 1.9x faster) and the raycast (1.2x to 3.2x faster) win: the
   * smaller geometry helpers (move, rotate, edges, center, point inside, AABB)
   * and the bounding circle reject are 0.3x to 0.9x as fast with WASM, because
   * copying a handful of vertices across the module boundary costs more than
   * the loop it replaces. Those stay in JavaScript.
   *
   * It can be disabled at runtime with `gdjs.WasmCore.setEnabled(false)`, or
   * for a whole exported game with the "Do not use the WASM core" option of
   * the HTML5 export (which sets `window.GDJS_WASM_CORE_DISABLED = true`).
   * @category Utils > Geometry
   */
  export namespace WasmCore {
    /** Kinds of things a kernel can do, used for diagnostics. */
    export type CoreInfo = {
      available: boolean;
      enabled: boolean;
      version: number;
    };

    type CoreExports = {
      memory: WebAssembly.Memory;
      gdjs_core_version(): number;
      gdjs_buf_a(): number;
      gdjs_buf_b(): number;
      gdjs_buf_out(): number;
      gdjs_buf_capacity(): number;
      gdjs_polygon_collision_test(
        a: number,
        aCount: number,
        b: number,
        bCount: number,
        ignoreTouchingEdges: number,
        out: number
      ): number;
      gdjs_polygon_raycast_test(
        v: number,
        vCount: number,
        startX: number,
        startY: number,
        endX: number,
        endY: number,
        out: number
      ): number;
    };

    let core: CoreExports | null = null;
    let coreFailed = false;
    let coreVersion = 0;

    /**
     * The HTML5 export can write this flag in the exported index.html (the
     * "Do not use the WASM core" export option) so that the game only uses the
     * JavaScript implementations.
     */
    const isDisabledByExportOption = (): boolean => {
      const scope = (typeof globalThis !== 'undefined'
        ? globalThis
        : typeof window !== 'undefined'
          ? window
          : undefined) as unknown as
        { GDJS_WASM_CORE_DISABLED?: unknown } | undefined;
      return !!scope && !!scope.GDJS_WASM_CORE_DISABLED;
    };

    let enabled = !isDisabledByExportOption();
    let capacity = 0;
    let bufferAPointer = 0;
    let bufferBPointer = 0;
    let bufferOutPointer = 0;
    let bufferA: Float64Array | null = null;
    let bufferB: Float64Array | null = null;
    let bufferOut: Float64Array | null = null;

    /** Decode the embedded module, in a browser, Cordova, Electron or Node. */
    const decodeBase64 = (base64: string): Uint8Array | null => {
      try {
        const globalObject = globalThis as unknown as {
          atob?: (input: string) => string;
          Buffer?: {
            from: (input: string, encoding: string) => Uint8Array;
          };
        };
        if (typeof globalObject.atob === 'function') {
          const binary = globalObject.atob(base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }
          return bytes;
        }
        if (globalObject.Buffer) {
          return new Uint8Array(globalObject.Buffer.from(base64, 'base64'));
        }
      } catch (error) {
        // Fall through to the JavaScript implementations.
      }
      return null;
    };

    /** Instantiate the core lazily, once. Returns null if it is unavailable. */
    const getCore = (): CoreExports | null => {
      if (!enabled || coreFailed) {
        return null;
      }
      if (core) {
        return core;
      }
      try {
        if (typeof WebAssembly === 'undefined') {
          coreFailed = true;
          return null;
        }
        const bytes = decodeBase64(CORE_WASM_BASE64);
        if (!bytes) {
          coreFailed = true;
          return null;
        }
        const instance = new WebAssembly.Instance(
          new WebAssembly.Module(bytes),
          {}
        );
        const exports = instance.exports as unknown as CoreExports;
        capacity = exports.gdjs_buf_capacity();
        bufferAPointer = exports.gdjs_buf_a();
        bufferBPointer = exports.gdjs_buf_b();
        bufferOutPointer = exports.gdjs_buf_out();
        bufferA = new Float64Array(
          exports.memory.buffer,
          bufferAPointer,
          capacity
        );
        bufferB = new Float64Array(
          exports.memory.buffer,
          bufferBPointer,
          capacity
        );
        bufferOut = new Float64Array(
          exports.memory.buffer,
          bufferOutPointer,
          capacity
        );
        coreVersion = exports.gdjs_core_version();
        core = exports;
      } catch (error) {
        coreFailed = true;
        core = null;
      }
      return core;
    };

    /** Diagnostics, useful in the debugger or in a console. */
    export const getInfo = (): CoreInfo => {
      const activeCore = getCore();
      return {
        available: activeCore !== null,
        enabled,
        version: activeCore ? coreVersion : 0,
      };
    };

    export const isEnabled = (): boolean => enabled && getCore() !== null;

    /**
     * Enable or disable the WASM path. When disabled, every kernel uses the
     * JavaScript implementation, which is always kept in the runtime.
     */
    export const setEnabled = (value: boolean): void => {
      enabled = value;
      if (value) {
        coreFailed = false;
      }
    };

    const canHandle = (vertexCount: number): boolean =>
      vertexCount * 2 <= capacity;

    /** Copy a polygon's vertices to a scratch buffer. */
    const uploadPolygon = (polygon: Polygon, target: Float64Array): number => {
      const vertexCount = polygon.vertices.length;
      for (let i = 0; i < vertexCount; i++) {
        const vertex = polygon.vertices[i];
        target[i * 2] = vertex[0];
        target[i * 2 + 1] = vertex[1];
      }
      return vertexCount;
    };

    /**
     * Separating Axis Theorem collision test.
     * Returns false when the JavaScript implementation must be used instead.
     */
    export const polygonCollisionTest = (
      p1: Polygon,
      p2: Polygon,
      ignoreTouchingEdges: boolean,
      result: CollisionTestResult
    ): boolean => {
      const activeCore = getCore();
      if (!activeCore || !bufferA || !bufferB || !bufferOut) {
        return false;
      }
      const count1 = p1.vertices.length;
      const count2 = p2.vertices.length;
      if (count1 < 3 || count2 < 3) return false;
      if (!canHandle(count1) || !canHandle(count2)) return false;
      uploadPolygon(p1, bufferA);
      uploadPolygon(p2, bufferB);
      activeCore.gdjs_polygon_collision_test(
        bufferAPointer,
        count1,
        bufferBPointer,
        count2,
        ignoreTouchingEdges ? 1 : 0,
        bufferOutPointer
      );
      result.collision = bufferOut[0] === 1;
      result.move_axis[0] = bufferOut[1];
      result.move_axis[1] = bufferOut[2];
      if (result.collision) {
        // Same side effect as the JavaScript implementation.
        p1.center[0] = bufferOut[3];
        p1.center[1] = bufferOut[4];
        p2.center[0] = bufferOut[5];
        p2.center[1] = bufferOut[6];
      }
      return true;
    };

    /** Raycast against a convex polygon. */
    export const polygonRaycastTest = (
      polygon: Polygon,
      startX: float,
      startY: float,
      endX: float,
      endY: float,
      result: RaycastTestResult
    ): boolean => {
      const activeCore = getCore();
      if (!activeCore || !bufferA || !bufferOut) {
        return false;
      }
      const vertexCount = polygon.vertices.length;
      if (!canHandle(vertexCount)) return false;
      uploadPolygon(polygon, bufferA);
      activeCore.gdjs_polygon_raycast_test(
        bufferAPointer,
        vertexCount,
        startX,
        startY,
        endX,
        endY,
        bufferOutPointer
      );
      result.collision = bufferOut[0] === 1;
      result.closeX = bufferOut[1];
      result.closeY = bufferOut[2];
      result.closeSqDist = bufferOut[3];
      result.farX = bufferOut[4];
      result.farY = bufferOut[5];
      result.farSqDist = bufferOut[6];
      result.edgeX = bufferOut[7];
      result.edgeY = bufferOut[8];
      return true;
    };
  }

  /**
   * Polygon represents a polygon which can be used to create collisions masks for RuntimeObject.
   * @category Utils > Geometry
   */
  export class Polygon {
    /**
     * The vertices of the polygon
     */
    vertices: Array<FloatPoint> = [];

    /**
     * The edges of the polygon. This property is only valid after calling
     * computeEdges, and remains valid until vertices are modified.
     */
    edges: Array<FloatPoint> = [];

    /**
     * The center of the polygon. This property is only valid after calling
     * computeCenter, and remains valid until vertices are modified.
     */
    center: FloatPoint = [0, 0];

    move(x: float, y: float): void {
      for (let i = 0, len = this.vertices.length; i < len; ++i) {
        this.vertices[i][0] += x;
        this.vertices[i][1] += y;
      }
    }

    rotate(angle: float): void {
      let t: float = 0;

      //We want a clockwise rotation
      const cosa = Math.cos(-angle);
      const sina = Math.sin(-angle);
      for (let i = 0, len = this.vertices.length; i < len; ++i) {
        t = this.vertices[i][0];
        this.vertices[i][0] = t * cosa + this.vertices[i][1] * sina;
        this.vertices[i][1] = -t * sina + this.vertices[i][1] * cosa;
      }
    }

    computeEdges(): void {
      //Ensure edge array has the right size (and avoid recreating an edge array).
      while (this.edges.length < this.vertices.length) {
        this.edges.push([0, 0]);
      }
      if (this.edges.length != this.vertices.length) {
        this.edges.length = this.vertices.length;
      }
      for (let i = 0, len = this.vertices.length; i < len; ++i) {
        const v1 = this.vertices[i];
        const v2 = i + 1 >= len ? this.vertices[0] : this.vertices[i + 1];
        this.edges[i][0] = v2[0] - v1[0];
        this.edges[i][1] = v2[1] - v1[1];
      }
    }

    isConvex(): boolean {
      this.computeEdges();
      const edgesLen = this.edges.length;
      if (edgesLen < 3) {
        return false;
      }
      const zProductIsPositive =
        this.edges[0][0] * this.edges[0 + 1][1] -
          this.edges[0][1] * this.edges[0 + 1][0] >
        0;
      for (let i = 1; i < edgesLen - 1; ++i) {
        const zCrossProduct =
          this.edges[i][0] * this.edges[i + 1][1] -
          this.edges[i][1] * this.edges[i + 1][0];
        if (zCrossProduct > 0 !== zProductIsPositive) {
          return false;
        }
      }
      const lastZCrossProduct =
        this.edges[edgesLen - 1][0] * this.edges[0][1] -
        this.edges[edgesLen - 1][1] * this.edges[0][0];
      if (lastZCrossProduct > 0 !== zProductIsPositive) {
        return false;
      }
      return true;
    }

    computeCenter(): FloatPoint {
      this.center[0] = 0;
      this.center[1] = 0;
      const len = this.vertices.length;
      for (let i = 0; i < len; ++i) {
        this.center[0] += this.vertices[i][0];
        this.center[1] += this.vertices[i][1];
      }
      this.center[0] /= len;
      this.center[1] /= len;
      return this.center;
    }

    static createRectangle(width: float, height: float): gdjs.Polygon {
      const rect = new gdjs.Polygon();
      rect.vertices.push([-width / 2.0, -height / 2.0]);
      rect.vertices.push([+width / 2.0, -height / 2.0]);
      rect.vertices.push([+width / 2.0, +height / 2.0]);
      rect.vertices.push([-width / 2.0, +height / 2.0]);
      return rect;
    }

    /**
     * Do a collision test between two polygons.
     * Please note that polygons must *convexes*!
     *
     * You can read the result but do not keep a reference to it as it's a static object
     * reused between function calls. If you need to keep the results, use `copyCollisionTestResult`.
     *
     * Uses <a href="http://en.wikipedia.org/wiki/Hyperplane_separation_theorem">Separating Axis Theorem </a>.<br>
     * Based on <a href="http://www.codeproject.com/Articles/15573/2D-Polygon-Collision-Detection">this</a>
     * and <a href="http://stackoverflow.com/questions/5742329/problem-with-collision-response-sat">this</a> article.
     *
     * @return A collision result. `collision` property is equal to true if polygons are overlapping. Do NOT keep a reference to this.
     * @param p1 The first polygon
     * @param p2 The second polygon
     * @param ignoreTouchingEdges If true, then edges that are touching each other, without the polygons actually overlapping, won't be considered in collision.
     */
    static collisionTest(
      p1: gdjs.Polygon,
      p2: gdjs.Polygon,
      ignoreTouchingEdges: boolean
    ): CollisionTestResult {
      if (
        WasmCore.polygonCollisionTest(
          p1,
          p2,
          ignoreTouchingEdges,
          collisionTestStatics.result
        )
      ) {
        return collisionTestStatics.result;
      }

      //Algorithm core :
      p1.computeEdges();
      p2.computeEdges();
      let edge = collisionTestStatics.edge;
      const move_axis = collisionTestStatics.move_axis;
      const result = collisionTestStatics.result;
      let minDist = Number.MAX_VALUE;
      edge[0] = 0;
      edge[1] = 0;
      edge[0] = 0;
      edge[1] = 0;
      result.collision = false;
      result.move_axis[0] = 0;
      result.move_axis[1] = 0;

      //Iterate over all the edges composing the polygons
      for (
        let i = 0, len1 = p1.vertices.length, len2 = p2.vertices.length;
        i < len1 + len2;
        i++
      ) {
        if (i < len1) {
          // or <=
          edge = p1.edges[i];
        } else {
          edge = p2.edges[i - len1];
        }
        const axis = collisionTestStatics.axis;

        //Get the axis to which polygons will be projected
        axis[0] = -edge[1];
        axis[1] = edge[0];
        Polygon.normalise(axis);
        const minMaxA = collisionTestStatics.minMaxA;
        const minMaxB = collisionTestStatics.minMaxB;
        Polygon.project(
          axis,
          p1,
          //Do projection on the axis.
          minMaxA
        );
        Polygon.project(axis, p2, minMaxB);

        //If the projections on the axis do not overlap, then their is no collision
        const dist = Polygon.distance(
          minMaxA[0],
          minMaxA[1],
          minMaxB[0],
          minMaxB[1]
        );
        if (dist > 0 || (dist === 0 && ignoreTouchingEdges)) {
          result.collision = false;
          result.move_axis[0] = 0;
          result.move_axis[1] = 0;
          return result;
        }
        const absDist = Math.abs(dist);
        if (absDist < minDist) {
          minDist = absDist;
          move_axis[0] = axis[0];
          move_axis[1] = axis[1];
        }
      }
      result.collision = true;

      //Ensure move axis is correctly oriented.
      const p1Center = p1.computeCenter();
      const p2Center = p2.computeCenter();
      const d: FloatPoint = [
        p1Center[0] - p2Center[0],
        p1Center[1] - p2Center[1],
      ];
      if (Polygon.dotProduct(d, move_axis) < 0) {
        move_axis[0] = -move_axis[0];
        move_axis[1] = -move_axis[1];
      }

      //Add the magnitude to the move axis.
      result.move_axis[0] = move_axis[0] * minDist;
      result.move_axis[1] = move_axis[1] * minDist;
      return result;
    }

    /**
     * Do a raycast test.
     * Please note that the polygon must be **convex**!
     *
     * You can read the result but do not keep a reference to it as it's a static object
     * reused between function calls. If you need to keep the results, use `copyRaycastTestResult`.
     *
     * For some theory, check <a href="https://www.codeproject.com/Tips/862988/Find-the-Intersection-Point-of-Two-Line-Segments">Find the Intersection Point of Two Line Segments</a>.
     *
     * @param poly The polygon to test
     * @param startX The raycast start point X
     * @param startY The raycast start point Y
     * @param endX The raycast end point X
     * @param endY The raycast end point Y
     * @return A raycast result with the contact points and distances. Do NOT keep a reference to this.
     */
    static raycastTest(
      poly: gdjs.Polygon,
      startX: float,
      startY: float,
      endX: float,
      endY: float
    ): RaycastTestResult {
      if (
        WasmCore.polygonRaycastTest(
          poly,
          startX,
          startY,
          endX,
          endY,
          raycastTestStatics.result
        )
      ) {
        return raycastTestStatics.result;
      }
      const result = raycastTestStatics.result;
      result.collision = false;
      if (poly.vertices.length < 2) {
        return result;
      }
      poly.computeEdges();
      const p = raycastTestStatics.p;
      const q = raycastTestStatics.q;
      const r = raycastTestStatics.r;
      const s = raycastTestStatics.s;
      let minSqDist = Number.MAX_VALUE;

      // Ray segment: p + t*r, with p = start and r = end - start
      p[0] = startX;
      p[1] = startY;
      r[0] = endX - startX;
      r[1] = endY - startY;
      for (let i = 0; i < poly.edges.length; i++) {
        // Edge segment: q + u*s
        q[0] = poly.vertices[i][0];
        q[1] = poly.vertices[i][1];
        s[0] = poly.edges[i][0];
        s[1] = poly.edges[i][1];
        const deltaQP = raycastTestStatics.deltaQP;
        deltaQP[0] = q[0] - p[0];
        deltaQP[1] = q[1] - p[1];
        const crossRS = Polygon.crossProduct(r, s);
        const t = Polygon.crossProduct(deltaQP, s) / crossRS;
        const u = Polygon.crossProduct(deltaQP, r) / crossRS;

        // Collinear
        // One point intersection
        if (
          Math.abs(crossRS) <= 0.0001 &&
          Math.abs(Polygon.crossProduct(deltaQP, r)) <= 0.0001
        ) {
          // Project the ray and the edge to work on floats, keeping linearity through t
          const axis = raycastTestStatics.axis;
          axis[0] = r[0];
          axis[1] = r[1];
          Polygon.normalise(axis);
          const rayA = 0;
          const rayB = Polygon.dotProduct(axis, r);
          const edgeA = Polygon.dotProduct(axis, deltaQP);
          const edgeB = Polygon.dotProduct(axis, [
            deltaQP[0] + s[0],
            deltaQP[1] + s[1],
          ]);

          // Get overlapping range
          const minOverlap = Math.max(
            Math.min(rayA, rayB),
            Math.min(edgeA, edgeB)
          );
          const maxOverlap = Math.min(
            Math.max(rayA, rayB),
            Math.max(edgeA, edgeB)
          );
          if (minOverlap > maxOverlap) {
            return result;
          }
          result.collision = true;

          // Zero distance ray
          if (rayB === 0) {
            result.closeX = startX;
            result.closeY = startY;
            result.closeSqDist = 0;
            result.farX = startX;
            result.farY = startY;
            result.farSqDist = 0;
            result.edgeX = s[0];
            result.edgeY = s[1];
            return result;
          }
          const t1 = minOverlap / Math.abs(rayB);
          const t2 = maxOverlap / Math.abs(rayB);
          result.closeX = startX + t1 * r[0];
          result.closeY = startY + t1 * r[1];
          result.closeSqDist = t1 * t1 * (r[0] * r[0] + r[1] * r[1]);
          result.farX = startX + t2 * r[0];
          result.farY = startY + t2 * r[1];
          result.farSqDist = t2 * t2 * (r[0] * r[0] + r[1] * r[1]);
          result.edgeX = s[0];
          result.edgeY = s[1];
          return result;
        } else {
          if (crossRS !== 0 && 0 <= t && t <= 1 && 0 <= u && u <= 1) {
            const x = p[0] + t * r[0];
            const y = p[1] + t * r[1];
            const sqDist =
              (x - startX) * (x - startX) + (y - startY) * (y - startY);
            if (sqDist < minSqDist) {
              if (!result.collision) {
                result.farX = x;
                result.farY = y;
                result.farSqDist = sqDist;
              }
              minSqDist = sqDist;
              result.closeX = x;
              result.closeY = y;
              result.closeSqDist = sqDist;
              result.edgeX = s[0];
              result.edgeY = s[1];
              result.collision = true;
            } else {
              result.farX = x;
              result.farY = y;
              result.farSqDist = sqDist;
            }
          }
        }
      }
      return result;
    }

    //Tools functions :
    static normalise(v: FloatPoint): void {
      const len = Math.sqrt(v[0] * v[0] + v[1] * v[1]);
      if (len != 0) {
        v[0] /= len;
        v[1] /= len;
      }
    }

    static dotProduct(a: FloatPoint, b: FloatPoint): float {
      const dp = a[0] * b[0] + a[1] * b[1];
      return dp;
    }

    static crossProduct(a: FloatPoint, b: FloatPoint): float {
      const cp = a[0] * b[1] - a[1] * b[0];
      return cp;
    }

    static project(
      axis: FloatPoint,
      p: gdjs.Polygon,
      result: FloatPoint
    ): void {
      let dp = Polygon.dotProduct(axis, p.vertices[0]);
      result[0] = dp;
      result[1] = dp;
      for (let i = 1, len = p.vertices.length; i < len; ++i) {
        dp = Polygon.dotProduct(axis, p.vertices[i]);
        if (dp < result[0]) {
          result[0] = dp;
        } else {
          if (dp > result[1]) {
            result[1] = dp;
          }
        }
      }
    }

    static distance(minA: float, maxA: float, minB: float, maxB: float): float {
      if (minA < minB) {
        return minB - maxA;
      } else {
        return minA - maxB;
      }
    }

    /**
     * Check if a point is inside a polygon.
     *
     * Uses <a href="https://wrf.ecse.rpi.edu//Research/Short_Notes/pnpoly.html">PNPOLY</a> by W. Randolph Franklin.
     *
     * @param poly The polygon to test
     * @param x The point x coordinate
     * @param y The point y coordinate
     * @return true if the point is inside the polygon
     */
    static isPointInside(poly: gdjs.Polygon, x: float, y: float): boolean {
      let inside = false;
      for (
        let i = 0, j = poly.vertices.length - 1;
        i < poly.vertices.length;
        j = i++
      ) {
        let vi = poly.vertices[i];
        let vj = poly.vertices[j];
        if (
          vi[1] > y != vj[1] > y &&
          x < ((vj[0] - vi[0]) * (y - vi[1])) / (vj[1] - vi[1]) + vi[0]
        ) {
          inside = !inside;
        }
      }
      return inside;
    }

    /**
     * Copy a `CollisionTestResult` into another one.
     * Use `gdjs.Polygon.makeNewCollisionTestResult()` to build a new
     * destination before copying the existing source inside it.
     */
    static copyCollisionTestResult(
      source: CollisionTestResult,
      dest: CollisionTestResult
    ) {
      dest.collision = source.collision;
      dest.move_axis[0] = source.move_axis[0];
      dest.move_axis[1] = source.move_axis[1];
    }

    static makeNewCollisionTestResult = makeNewCollisionTestResult;

    /**
     * Copy a `RaycastTestResult` into another one.
     * Use `gdjs.Polygon.makeNewRaycastTestResult()` to build a new
     * destination before copying the existing source inside it.
     */
    static copyRaycastTestResult(
      source: RaycastTestResult,
      dest: RaycastTestResult
    ) {
      dest.collision = source.collision;
      dest.closeX = source.closeX;
      dest.closeY = source.closeY;
      dest.closeSqDist = source.closeSqDist;
      dest.farX = source.farX;
      dest.farY = source.farY;
      dest.farSqDist = source.farSqDist;
      dest.edgeX = source.edgeX;
      dest.edgeY = source.edgeY;
    }

    static makeNewRaycastTestResult = makeNewRaycastTestResult;
  }

  /* <gdjs-wasm-core> generated by GDJS/RustCore/build.sh, do not edit */
  export const CORE_WASM_BASE64 =
    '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';
  /* </gdjs-wasm-core> */
}
