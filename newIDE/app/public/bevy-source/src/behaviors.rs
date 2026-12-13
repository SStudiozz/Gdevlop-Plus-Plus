//! Behaviors of the GDevelop extensions: top-down movement, platformer,
//! platform and destroy-outside-screen.
//!
//! The exporter turns the behaviors of each object into a `BehaviorDef` (see
//! `BevySceneBuilder` and `BevyExtensionSupport`). This module moves the
//! objects every frame, before the scene is drawn. Positions and sizes are in
//! GDevelop pixels here: the Y axis goes down and the world scale is applied
//! when the value goes back to the Bevy transform.

use crate::events::Input;
use crate::game::{BehaviorState, Game, Instance};

/// A rectangle in GDevelop pixels (`top` is the smallest Y).
#[derive(Clone, Copy, Debug)]
struct Rect {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

impl Rect {
    fn overlaps(&self, other: &Rect) -> bool {
        self.left < other.right
            && self.right > other.left
            && self.top < other.bottom
            && self.bottom > other.top
    }
}

/// Size of the instance in GDevelop pixels.
fn gd_size(instance: &Instance, scale: f64) -> [f64; 2] {
    [
        instance.size[0] as f64 * scale * instance.scale[0],
        instance.size[1] as f64 * scale * instance.scale[1],
    ]
}

fn rect_at(x: f64, y: f64, size: [f64; 2]) -> Rect {
    Rect {
        left: x - size[0] / 2.0,
        top: y - size[1] / 2.0,
        right: x + size[0] / 2.0,
        bottom: y + size[1] / 2.0,
    }
}

fn has_kind(instance: &Instance, kind: &str) -> bool {
    instance.behaviors.iter().any(|behavior| behavior.def.kind == kind)
}

fn key_down(input: &Input, state: &BehaviorState, key: &str) -> bool {
    input.keys_down.contains(key) || state.simulated.iter().any(|item| item == key)
}

fn key_just(input: &Input, state: &BehaviorState, key: &str) -> bool {
    input.keys_just.contains(key) || state.simulated.iter().any(|item| item == key)
}

/// Moves `current` toward `target` by at most `rate * dt`.
fn approach(current: f64, target: f64, rate: f64, dt: f64) -> f64 {
    let step = rate.abs() * dt;
    if current < target {
        (current + step).min(target)
    } else if current > target {
        (current - step).max(target)
    } else {
        target
    }
}

/// Runs every behavior of the scene once.
pub fn tick(game: &mut Game, input: &Input, dt: f64) {
    if dt <= 0.0 || game.instances.is_empty() {
        return;
    }
    let scale = if game.world_scale.abs() < 1e-6 {
        100.0
    } else {
        game.world_scale
    };
    let window = game.window;

    let platforms: Vec<Rect> = game
        .instances
        .iter()
        .filter(|instance| instance.alive && has_kind(instance, "platform"))
        .map(|instance| {
            rect_at(
                instance.gd_x(scale),
                instance.gd_y(scale),
                gd_size(instance, scale),
            )
        })
        .collect();

    // Camera area, in GDevelop pixels.
    let camera = Rect {
        left: game.camera.position[0] * scale - window[0] / 2.0,
        right: game.camera.position[0] * scale + window[0] / 2.0,
        top: -game.camera.position[1] * scale - window[1] / 2.0,
        bottom: -game.camera.position[1] * scale + window[1] / 2.0,
    };

    for index in 0..game.instances.len() {
        if !game.instances[index].alive {
            continue;
        }
        let size = gd_size(&game.instances[index], scale);
        let mut x = game.instances[index].gd_x(scale);
        let mut y = game.instances[index].gd_y(scale);

        for behavior_index in 0..game.instances[index].behaviors.len() {
            match game.instances[index].behaviors[behavior_index].def.kind.as_str() {
                "topDown" => {
                    let (new_x, new_y) = top_down(
                        &mut game.instances[index].behaviors[behavior_index],
                        input,
                        x,
                        y,
                        dt,
                    );
                    x = new_x;
                    y = new_y;
                }
                "platformer" => {
                    let (new_x, new_y) = platformer(
                        &mut game.instances[index].behaviors[behavior_index],
                        input,
                        [x, y],
                        size,
                        &platforms,
                        window,
                        dt,
                    );
                    x = new_x;
                    y = new_y;
                }
                "destroyOutside" => {
                    let delete = {
                        let behavior = &mut game.instances[index].behaviors[behavior_index];
                        let radius = (size[0] * size[0] + size[1] * size[1]).sqrt() / 2.0;
                        let border = behavior.def.extra_border;
                        let outside = x + radius + border < camera.left
                            || x - radius - border > camera.right
                            || y + radius + border < camera.top
                            || y - radius - border > camera.bottom;
                        if outside {
                            let grace = behavior.def.grace_distance;
                            let far_away = x + radius + border + grace < camera.left
                                || x - radius - border - grace > camera.right
                                || y + radius + border + grace < camera.top
                                || y - radius - border - grace > camera.bottom;
                            behavior.seen_on_screen || far_away
                        } else {
                            behavior.seen_on_screen = true;
                            false
                        }
                    };
                    if delete {
                        game.instances[index].alive = false;
                    }
                }
                _ => {}
            }
        }

        if game.instances[index].alive {
            game.instances[index].position[0] = x / scale;
            game.instances[index].position[1] = -y / scale;
        }
        for behavior in game.instances[index].behaviors.iter_mut() {
            behavior.simulated.clear();
        }
    }

    // The rotation of a top-down object follows its direction.
    for instance in game.instances.iter_mut() {
        for behavior in instance.behaviors.iter_mut() {
            if behavior.def.kind == "topDown" && behavior.def.rotate_object {
                let speed_x = behavior.speed[0];
                let speed_y = behavior.speed[1];
                if speed_x.abs() > 1.0 || speed_y.abs() > 1.0 {
                    let degrees = (-speed_y).atan2(speed_x).to_degrees()
                        + behavior.def.angle_offset;
                    instance.rotation[2] = -degrees;
                }
            }
        }
    }
}

fn top_down(
    behavior: &mut BehaviorState,
    input: &Input,
    x: f64,
    y: f64,
    dt: f64,
) -> (f64, f64) {
    let mut direction_x: f64 = 0.0;
    let mut direction_y: f64 = 0.0;
    let use_default = !behavior.def.ignore_default_controls;
    if use_default
        && (key_down(input, behavior, "Left")
            || key_down(input, behavior, "Q")
            || key_down(input, behavior, "A"))
    {
        direction_x -= 1.0;
    }
    if use_default
        && (key_down(input, behavior, "Right") || key_down(input, behavior, "D"))
    {
        direction_x += 1.0;
    }
    if use_default
        && (key_down(input, behavior, "Up") || key_down(input, behavior, "W"))
    {
        direction_y -= 1.0;
    }
    if use_default
        && (key_down(input, behavior, "Down") || key_down(input, behavior, "S"))
    {
        direction_y += 1.0;
    }

    if !behavior.def.allow_diagonals && direction_x != 0.0 {
        direction_y = 0.0;
    }
    let length = (direction_x * direction_x + direction_y * direction_y).sqrt();
    if length > 1.0 {
        direction_x /= length;
        direction_y /= length;
    }

    let max_speed = behavior.def.max_speed;
    let target_x = direction_x * max_speed;
    let target_y = direction_y * max_speed;
    behavior.speed[0] = approach(
        behavior.speed[0],
        target_x,
        if direction_x == 0.0 {
            behavior.def.deceleration
        } else {
            behavior.def.acceleration
        },
        dt,
    );
    behavior.speed[1] = approach(
        behavior.speed[1],
        target_y,
        if direction_y == 0.0 {
            behavior.def.deceleration
        } else {
            behavior.def.acceleration
        },
        dt,
    );

    let speed = (behavior.speed[0] * behavior.speed[0]
        + behavior.speed[1] * behavior.speed[1])
        .sqrt();
    if speed > max_speed && speed > 1e-6 {
        let ratio = max_speed / speed;
        behavior.speed[0] *= ratio;
        behavior.speed[1] *= ratio;
    }

    (
        x + behavior.speed[0] * dt,
        y + behavior.speed[1] * dt,
    )
}

fn platformer(
    behavior: &mut BehaviorState,
    input: &Input,
    position: [f64; 2],
    size: [f64; 2],
    platforms: &[Rect],
    window: [f64; 2],
    dt: f64,
) -> (f64, f64) {
    let mut x = position[0];
    let mut y = position[1];

    // Horizontal movement.
    let mut direction = 0.0;
    if !behavior.def.ignore_default_controls {
        if key_down(input, behavior, "Left") || key_down(input, behavior, "A") {
            direction -= 1.0;
        }
        if key_down(input, behavior, "Right") || key_down(input, behavior, "D") {
            direction += 1.0;
        }
    }
    let target = direction * behavior.def.max_speed;
    behavior.speed[0] = approach(
        behavior.speed[0],
        target,
        if direction == 0.0 {
            behavior.def.deceleration
        } else {
            behavior.def.acceleration
        },
        dt,
    );

    // Jump: the Up key and the simulated jump key.
    if behavior.on_floor
        && (key_just(input, behavior, "Jump")
            || key_just(input, behavior, "Up")
            || key_just(input, behavior, "Space"))
    {
        behavior.speed[1] = -behavior.def.jump_speed;
        behavior.on_floor = false;
        behavior.jumping = true;
    }

    if !behavior.on_floor {
        behavior.speed[1] += behavior.def.gravity * dt;
        if behavior.speed[1] > behavior.def.max_falling_speed {
            behavior.speed[1] = behavior.def.max_falling_speed;
        }
    }

    behavior.on_floor = false;

    // Horizontal move, then push out of the platforms.
    x += behavior.speed[0] * dt;
    let mut rect = rect_at(x, y, size);
    for platform in platforms {
        if rect.overlaps(platform) {
            if behavior.speed[0] > 0.0 {
                x = platform.left - size[0] / 2.0;
            } else if behavior.speed[0] < 0.0 {
                x = platform.right + size[0] / 2.0;
            }
            behavior.speed[0] = 0.0;
            rect = rect_at(x, y, size);
        }
    }

    // Vertical move.
    y += behavior.speed[1] * dt;
    rect = rect_at(x, y, size);
    for platform in platforms {
        if rect.overlaps(platform) {
            if behavior.speed[1] >= 0.0 {
                y = platform.top - size[1] / 2.0;
                behavior.speed[1] = 0.0;
                behavior.on_floor = true;
                behavior.jumping = false;
            } else {
                y = platform.bottom + size[1] / 2.0;
                behavior.speed[1] = 0.0;
            }
            rect = rect_at(x, y, size);
        }
    }

    // With no platform below, the bottom of the screen is the floor.
    if platforms.is_empty() && window[1] > 0.0 {
        let bottom = y + size[1] / 2.0;
        if behavior.speed[1] >= 0.0 && bottom >= window[1] {
            y = window[1] - size[1] / 2.0;
            behavior.speed[1] = 0.0;
            behavior.on_floor = true;
            behavior.jumping = false;
        }
    }

    (x, y)
}
