//! Rust/WASM hot kernels for the GDJS runtime.
//!
//! Everything here mirrors, operation for operation, the JavaScript it replaces
//! (same order of floating point operations, same edge cases) so that switching
//! a call site to the WASM path cannot change a game's behaviour.
//!
//! Only the kernels that are actually faster than their JavaScript counterpart
//! are kept (see `check.js`, which compares both paths and benchmarks them):
//! the separating axis collision test and the raycast. The smaller geometry
//! helpers (move, rotate, edges, center, point inside, AABB) were measured at
//! 0.5x-0.9x the speed of the JavaScript loops, because copying a handful of
//! vertices across the module boundary costs more than the loop itself, so
//! they stay in JavaScript.
//!
//! Memory model: no allocator. The JS side calls `gdjs_buf_a`, `gdjs_buf_b` and
//! `gdjs_buf_out` once to get pointers into three static buffers, then copies
//! polygon vertices (x, y interleaved f64) into them before each call.
//!
//! Polygons are passed as `(ptr, vertex_count)`; the buffer holds `2 * count` f64.

const BUF_LEN: usize = 8192; // 4096 vertices per buffer
/// Large enough for any output (edges of a full vertex buffer, raycast state).
const OUT_LEN: usize = BUF_LEN;

static mut BUF_A: [f64; BUF_LEN] = [0.0; BUF_LEN];
static mut BUF_B: [f64; BUF_LEN] = [0.0; BUF_LEN];
static mut OUT: [f64; OUT_LEN] = [0.0; OUT_LEN];

/// Version of the WASM ABI, used for diagnostics on the JS side.
#[no_mangle]
pub extern "C" fn gdjs_core_version() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn gdjs_buf_a() -> *mut f64 {
    core::ptr::addr_of_mut!(BUF_A) as *mut f64
}

#[no_mangle]
pub extern "C" fn gdjs_buf_b() -> *mut f64 {
    core::ptr::addr_of_mut!(BUF_B) as *mut f64
}

#[no_mangle]
pub extern "C" fn gdjs_buf_out() -> *mut f64 {
    core::ptr::addr_of_mut!(OUT) as *mut f64
}

/// Number of f64 slots in buffer A and B (vertices * 2).
#[no_mangle]
pub extern "C" fn gdjs_buf_capacity() -> u32 {
    BUF_LEN as u32
}

#[inline(always)]
unsafe fn vertices<'a>(ptr: *const f64, count: u32) -> &'a [f64] {
    core::slice::from_raw_parts(ptr, (count as usize) * 2)
}

#[inline(always)]
fn normalise(x: &mut f64, y: &mut f64) {
    let len = (*x * *x + *y * *y).sqrt();
    if len != 0.0 {
        *x /= len;
        *y /= len;
    }
}

/// Project a polygon on an axis, returning (min, max).
#[inline(always)]
fn project(ax: f64, ay: f64, v: &[f64]) -> (f64, f64) {
    let mut dp = ax * v[0] + ay * v[1];
    let mut min = dp;
    let mut max = dp;
    let mut i = 2;
    while i + 1 < v.len() {
        dp = ax * v[i] + ay * v[i + 1];
        if dp < min {
            min = dp;
        } else if dp > max {
            max = dp;
        }
        i += 2;
    }
    (min, max)
}

#[inline(always)]
fn center_of(v: &[f64]) -> (f64, f64) {
    let count = v.len() / 2;
    if count == 0 {
        return (f64::NAN, f64::NAN);
    }
    let mut x = 0.0;
    let mut y = 0.0;
    let mut i = 0;
    while i + 1 < v.len() {
        x += v[i];
        y += v[i + 1];
        i += 2;
    }
    let len = count as f64;
    (x / len, y / len)
}

/// Separating Axis Theorem collision test between two convex polygons.
///
/// Writes to `out`: `[collision (0/1), move_axis_x, move_axis_y, center1_x,
/// center1_y, center2_x, center2_y]`. Returns the collision flag.
///
/// Measured 1.7x to 2.1x faster than `gdjs.Polygon.collisionTest`.
#[no_mangle]
pub unsafe extern "C" fn gdjs_polygon_collision_test(
    aptr: *const f64,
    acount: u32,
    bptr: *const f64,
    bcount: u32,
    ignore_touching_edges: u32,
    out: *mut f64,
) -> u32 {
    let a = vertices(aptr, acount);
    let b = vertices(bptr, bcount);
    let ignore_touching = ignore_touching_edges != 0;

    let mut min_dist = f64::MAX;
    let mut move_x = 0.0;
    let mut move_y = 0.0;

    let total = acount as usize + bcount as usize;
    for i in 0..total {
        let (poly, count, index) = if i < acount as usize {
            (a, acount as usize, i)
        } else {
            (b, bcount as usize, i - acount as usize)
        };
        let i0 = index * 2;
        let i1 = if index + 1 >= count { 0 } else { (index + 1) * 2 };
        let ex = poly[i1] - poly[i0];
        let ey = poly[i1 + 1] - poly[i0 + 1];

        let mut ax = -ey;
        let mut ay = ex;
        normalise(&mut ax, &mut ay);

        let (min_a, max_a) = project(ax, ay, a);
        let (min_b, max_b) = project(ax, ay, b);

        let dist = if min_a < min_b {
            min_b - max_a
        } else {
            min_a - max_b
        };
        if dist > 0.0 || (dist == 0.0 && ignore_touching) {
            *out.add(0) = 0.0;
            *out.add(1) = 0.0;
            *out.add(2) = 0.0;
            *out.add(3) = f64::NAN;
            *out.add(4) = f64::NAN;
            *out.add(5) = f64::NAN;
            *out.add(6) = f64::NAN;
            return 0;
        }
        let abs_dist = dist.abs();
        if abs_dist < min_dist {
            min_dist = abs_dist;
            move_x = ax;
            move_y = ay;
        }
    }

    let (c1x, c1y) = center_of(a);
    let (c2x, c2y) = center_of(b);

    // Ensure the move axis points from polygon 2 to polygon 1.
    let dx = c1x - c2x;
    let dy = c1y - c2y;
    let dp = dx * move_x + dy * move_y;
    if dp < 0.0 {
        move_x = -move_x;
        move_y = -move_y;
    }

    *out.add(0) = 1.0;
    *out.add(1) = move_x * min_dist;
    *out.add(2) = move_y * min_dist;
    *out.add(3) = c1x;
    *out.add(4) = c1y;
    *out.add(5) = c2x;
    *out.add(6) = c2y;
    1
}

/// Persistent state of `raycastTest`, mirroring the JavaScript static result:
/// values from a previous call are kept when a field is not set again.
#[derive(Clone, Copy)]
struct RaycastState {
    collision: f64,
    close_x: f64,
    close_y: f64,
    close_sq_dist: f64,
    far_x: f64,
    far_y: f64,
    far_sq_dist: f64,
    edge_x: f64,
    edge_y: f64,
}

static mut RAYCAST_STATE: RaycastState = RaycastState {
    collision: 0.0,
    close_x: 0.0,
    close_y: 0.0,
    close_sq_dist: 0.0,
    far_x: 0.0,
    far_y: 0.0,
    far_sq_dist: 0.0,
    edge_x: 0.0,
    edge_y: 0.0,
};

#[inline(always)]
unsafe fn write_raycast_state(out: *mut f64, s: &RaycastState) {
    *out.add(0) = s.collision;
    *out.add(1) = s.close_x;
    *out.add(2) = s.close_y;
    *out.add(3) = s.close_sq_dist;
    *out.add(4) = s.far_x;
    *out.add(5) = s.far_y;
    *out.add(6) = s.far_sq_dist;
    *out.add(7) = s.edge_x;
    *out.add(8) = s.edge_y;
}

/// Raycast against a convex polygon.
///
/// Writes the same 9 fields as `gdjs.Polygon.raycastTest` into `out`:
/// `[collision, closeX, closeY, closeSqDist, farX, farY, farSqDist, edgeX, edgeY]`.
///
/// Measured 1.7x to 3.2x faster than `gdjs.Polygon.raycastTest`.
#[no_mangle]
pub unsafe extern "C" fn gdjs_polygon_raycast_test(
    vptr: *const f64,
    vcount: u32,
    start_x: f64,
    start_y: f64,
    end_x: f64,
    end_y: f64,
    out: *mut f64,
) -> u32 {
    let state = &mut *core::ptr::addr_of_mut!(RAYCAST_STATE);
    state.collision = 0.0;

    let v = vertices(vptr, vcount);
    if vcount < 2 {
        write_raycast_state(out, state);
        return 0;
    }

    let px = start_x;
    let py = start_y;
    let rx = end_x - start_x;
    let ry = end_y - start_y;
    let mut min_sq_dist = f64::MAX;

    let count = vcount as usize;
    for i in 0..count {
        let qx = v[i * 2];
        let qy = v[i * 2 + 1];
        let i1 = if i + 1 >= count { 0 } else { (i + 1) * 2 };
        let sx = v[i1] - qx;
        let sy = v[i1 + 1] - qy;

        let dqp_x = qx - px;
        let dqp_y = qy - py;

        let cross_rs = rx * sy - ry * sx;
        let t = (dqp_x * sy - dqp_y * sx) / cross_rs;
        let u = (dqp_x * ry - dqp_y * rx) / cross_rs;

        if cross_rs.abs() <= 0.0001 && (dqp_x * ry - dqp_y * rx).abs() <= 0.0001 {
            // Collinear segments (or a zero length ray): project both on the ray axis.
            let mut ax = rx;
            let mut ay = ry;
            normalise(&mut ax, &mut ay);
            let ray_a = 0.0;
            let ray_b = ax * rx + ay * ry;
            let edge_a = ax * dqp_x + ay * dqp_y;
            let edge_b = ax * (dqp_x + sx) + ay * (dqp_y + sy);

            let ray_min = if ray_a < ray_b { ray_a } else { ray_b };
            let edge_min = if edge_a < edge_b { edge_a } else { edge_b };
            let ray_max = if ray_a > ray_b { ray_a } else { ray_b };
            let edge_max = if edge_a > edge_b { edge_a } else { edge_b };
            // Math.max(min(rayA, rayB), min(edgeA, edgeB))
            let min_overlap = if ray_min > edge_min { ray_min } else { edge_min };
            // Math.min(max(rayA, rayB), max(edgeA, edgeB))
            let max_overlap = if ray_max < edge_max { ray_max } else { edge_max };
            if min_overlap > max_overlap {
                write_raycast_state(out, state);
                return state.collision as u32;
            }
            state.collision = 1.0;

            if ray_b == 0.0 {
                state.close_x = start_x;
                state.close_y = start_y;
                state.close_sq_dist = 0.0;
                state.far_x = start_x;
                state.far_y = start_y;
                state.far_sq_dist = 0.0;
                state.edge_x = sx;
                state.edge_y = sy;
                write_raycast_state(out, state);
                return 1;
            }
            let t1 = min_overlap / ray_b.abs();
            let t2 = max_overlap / ray_b.abs();
            state.close_x = start_x + t1 * rx;
            state.close_y = start_y + t1 * ry;
            state.close_sq_dist = t1 * t1 * (rx * rx + ry * ry);
            state.far_x = start_x + t2 * rx;
            state.far_y = start_y + t2 * ry;
            state.far_sq_dist = t2 * t2 * (rx * rx + ry * ry);
            state.edge_x = sx;
            state.edge_y = sy;
            write_raycast_state(out, state);
            return 1;
        } else if cross_rs != 0.0 && t >= 0.0 && t <= 1.0 && u >= 0.0 && u <= 1.0 {
            let x = px + t * rx;
            let y = py + t * ry;
            let sq_dist = (x - start_x) * (x - start_x) + (y - start_y) * (y - start_y);
            if sq_dist < min_sq_dist {
                if state.collision == 0.0 {
                    state.far_x = x;
                    state.far_y = y;
                    state.far_sq_dist = sq_dist;
                }
                min_sq_dist = sq_dist;
                state.close_x = x;
                state.close_y = y;
                state.close_sq_dist = sq_dist;
                state.edge_x = sx;
                state.edge_y = sy;
                state.collision = 1.0;
            } else {
                state.far_x = x;
                state.far_y = y;
                state.far_sq_dist = sq_dist;
            }
        }
    }

    write_raycast_state(out, state);
    state.collision as u32
}
