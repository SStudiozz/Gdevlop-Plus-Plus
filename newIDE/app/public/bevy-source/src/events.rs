//! Interpreter for the events written by the exporter.
//!
//! The exporter turns GDevelop events into a small tree of conditions and
//! actions (see `BevySceneBuilder.js`). This module runs that tree every
//! frame. Object picking is simple: conditions filter the instances of their
//! object, and actions then change every instance that is still picked.

use std::collections::{HashMap, HashSet};

use bevy::prelude::Entity;
use serde::Deserialize;

use crate::expr::{eval_number, eval_text, Env};
use crate::game::{BehaviorState, Game, ObjectTemplate, Value};

/// Keyboard and pointer state for the current frame.
#[derive(Default)]
pub struct Input {
    /// Key names as GDevelop writes them ("Left", "Space", "A"...).
    pub keys_down: HashSet<String>,
    pub keys_just: HashSet<String>,
    pub keys_released: HashSet<String>,
    pub mouse_down: bool,
    pub mouse_just: bool,
    pub mouse_released: bool,
    pub mouse_position: [f64; 2],
}

#[derive(Deserialize, Clone, Debug, Default)]
pub struct EventNode {
    #[serde(default)]
    pub conditions: Vec<Condition>,
    #[serde(default)]
    pub actions: Vec<Action>,
    #[serde(default)]
    pub children: Vec<EventNode>,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Condition {
    pub kind: String,
    #[serde(default)]
    pub inverted: bool,
    #[serde(default)]
    pub object: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub axis: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub comparison: Option<String>,
    #[serde(default)]
    pub left: Option<String>,
    #[serde(default)]
    pub right: Option<String>,
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub button: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub seconds: Option<String>,
    #[serde(default)]
    pub visible: Option<bool>,
    #[serde(default)]
    pub on_screen: Option<bool>,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub kind: String,
    #[serde(default)]
    pub object: Option<String>,
    #[serde(default)]
    pub axis: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub op: Option<String>,
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub x: Option<String>,
    #[serde(default)]
    pub y: Option<String>,
    #[serde(default)]
    pub z: Option<String>,
    #[serde(default)]
    pub speed: Option<String>,
    #[serde(default)]
    pub sound: Option<String>,
    #[serde(default)]
    pub looping: Option<bool>,
    #[serde(default)]
    pub volume: Option<String>,
    #[serde(default)]
    pub pitch: Option<String>,
    /// Key of a "simulate key" action of a movement behavior.
    #[serde(default)]
    pub key: Option<String>,
    /// True or false value of a "set behavior option" action.
    #[serde(default)]
    pub flag: Option<bool>,
    /// Target scene name for change/push scene actions.
    #[serde(default)]
    pub scene: Option<String>,
    /// Whether to clear other paused scenes.
    #[serde(default)]
    pub clear: Option<bool>,
}

/// Makes a new object when an event asks for it.
pub trait Spawner {
    /// Creates an object at a position in Bevy world units.
    fn spawn(&mut self, object: &str, template: &ObjectTemplate, position: [f64; 3])
    -> Option<Entity>;
}

fn compare(comparison: Option<&str>, left: f64, right: f64) -> bool {
    match comparison.unwrap_or("=") {
        "=" | "==" => (left - right).abs() < 1e-6,
        "!=" | "<>" => (left - right).abs() >= 1e-6,
        "<" => left < right,
        ">" => left > right,
        "<=" => left <= right + 1e-6,
        ">=" => left >= right - 1e-6,
        _ => false,
    }
}

fn compare_text(comparison: Option<&str>, left: &str, right: &str) -> bool {
    match comparison.unwrap_or("=") {
        "=" | "==" => left == right,
        "!=" | "<>" => left != right,
        "<" => left < right,
        ">" => left > right,
        "<=" => left <= right,
        ">=" => left >= right,
        _ => false,
    }
}

pub fn run(game: &mut Game, events: &[EventNode], input: &Input, dt: f64, spawner: &mut dyn Spawner) {
    run_list(game, events, "", input, dt, spawner);
}

fn run_list(
    game: &mut Game,
    events: &[EventNode],
    prefix: &str,
    input: &Input,
    dt: f64,
    spawner: &mut dyn Spawner,
) {
    for (index, event) in events.iter().enumerate() {
        let path = if prefix.is_empty() {
            format!("{index}")
        } else {
            format!("{prefix}.{index}")
        };
        run_event(game, event, &path, input, dt, spawner);
    }
}

fn run_event(
    game: &mut Game,
    event: &EventNode,
    path: &str,
    input: &Input,
    dt: f64,
    spawner: &mut dyn Spawner,
) {
    let mut selection: HashMap<String, Vec<usize>> = HashMap::new();
    let mut trigger_once = false;
    let mut all_true = true;

    for condition in &event.conditions {
        if condition.kind == "once" {
            trigger_once = true;
            continue;
        }
        let value = if condition.kind == "atStart" {
            game.first_frame
        } else {
            check_condition(game, condition, input, &mut selection)
        };
        let value = if condition.inverted { !value } else { value };
        if !value {
            all_true = false;
            break;
        }
    }

    let previous = game.once.get(path).copied().unwrap_or(false);
    let once_ok = !trigger_once || !previous;
    let run = all_true && once_ok;
    game.once.insert(path.to_string(), all_true);

    if !run {
        return;
    }
    if trigger_once {
        // "Trigger once" must not fire again while the event stays true.
        game.once.insert(path.to_string(), true);
    }

    for action in &event.actions {
        apply_action(game, action, input, dt, &selection, spawner);
    }
    run_list(game, &event.children, path, input, dt, spawner);
}

fn env_for<'a>(game: &'a Game, object: Option<&'a str>, input: &Input) -> Env<'a> {
    Env {
        game,
        object,
        mouse: input.mouse_position,
    }
}

fn check_condition(
    game: &mut Game,
    condition: &Condition,
    input: &Input,
    selection: &mut HashMap<String, Vec<usize>>,
) -> bool {
    let object = condition.object.clone().unwrap_or_default();
    match condition.kind.as_str() {
        "always" => true,
        "compare" => {
            let env = env_for(game, None, input);
            let left = eval_number(&env, condition.left.as_deref().unwrap_or("0"));
            let right = eval_number(&env, condition.right.as_deref().unwrap_or("0"));
            compare(condition.comparison.as_deref(), left, right)
        }
        "compareText" => {
            let env = env_for(game, None, input);
            let left = eval_text(&env, condition.left.as_deref().unwrap_or(""));
            let right = eval_text(&env, condition.right.as_deref().unwrap_or(""));
            compare_text(condition.comparison.as_deref(), &left, &right)
        }
        "timer" => {
            let name = condition.name.clone().unwrap_or_default();
            let Some(elapsed) = game.timers.get(&name).copied() else {
                return false;
            };
            let env = env_for(game, None, input);
            let seconds = eval_number(&env, condition.seconds.as_deref().unwrap_or("0"));
            compare(condition.comparison.as_deref(), elapsed, seconds)
        }
        "key" => {
            let key = condition.key.clone().unwrap_or_default();
            match condition.mode.as_deref().unwrap_or("down") {
                "just" => input.keys_just.contains(&key),
                "released" => input.keys_released.contains(&key),
                _ => input.keys_down.contains(&key),
            }
        }
        "mouse" => match condition.mode.as_deref().unwrap_or("down") {
            "just" => input.mouse_just,
            "released" => input.mouse_released,
            _ => input.mouse_down,
        },
        "var" => {
            let name = condition.name.clone().unwrap_or_default();
            let scope = condition.scope.clone().unwrap_or_else(|| "scene".to_string());
            let env = env_for(game, None, input);
            let expected = eval_number(&env, condition.value.as_deref().unwrap_or("0"));
            let actual = game
                .get_var(&scope, &name)
                .map(Value::number)
                .unwrap_or(0.0);
            compare(condition.comparison.as_deref(), actual, expected)
        }
        "varText" => {
            let name = condition.name.clone().unwrap_or_default();
            let scope = condition.scope.clone().unwrap_or_else(|| "scene".to_string());
            let env = env_for(game, None, input);
            let expected = eval_text(&env, condition.value.as_deref().unwrap_or(""));
            let actual = game
                .get_var(&scope, &name)
                .map(Value::text)
                .unwrap_or_default();
            compare_text(condition.comparison.as_deref(), &actual, &expected)
        }
        "behaviorMoving" | "behaviorOnFloor" | "behaviorJumping" | "behaviorCanJump" => {
            let mut indexes = selection
                .remove(&object)
                .unwrap_or_else(|| game.indexes_of(&object));
            indexes.retain(|index| {
                let instance = &game.instances[*index];
                instance.behaviors.iter().any(|behavior| match condition.kind.as_str() {
                    "behaviorMoving" => {
                        behavior.speed[0].abs() > 1.0 || behavior.speed[1].abs() > 1.0
                    }
                    "behaviorOnFloor" => behavior.on_floor,
                    "behaviorJumping" => behavior.jumping,
                    "behaviorCanJump" => {
                        behavior.def.kind == "platformer" && behavior.on_floor
                    }
                    _ => false,
                })
            });
            let result = !indexes.is_empty();
            selection.insert(object.clone(), indexes);
            result
        }
        "objectOnScreen" => {
            let scale = game.world_scale;
            let camera_left = game.camera.position[0] * scale - game.window[0] / 2.0;
            let camera_right = game.camera.position[0] * scale + game.window[0] / 2.0;
            let camera_top = -game.camera.position[1] * scale - game.window[1] / 2.0;
            let camera_bottom = -game.camera.position[1] * scale + game.window[1] / 2.0;
            let wanted = condition.on_screen.unwrap_or(true);
            let mut indexes = selection
                .remove(&object)
                .unwrap_or_else(|| game.indexes_of(&object));
            indexes.retain(|index| {
                let instance = &game.instances[*index];
                let x = instance.gd_x(scale);
                let y = instance.gd_y(scale);
                let half_width = instance.size[0] as f64 * scale * instance.scale[0] / 2.0;
                let half_height = instance.size[1] as f64 * scale * instance.scale[1] / 2.0;
                let on_screen = x + half_width > camera_left
                    && x - half_width < camera_right
                    && y + half_height > camera_top
                    && y - half_height < camera_bottom;
                on_screen == wanted
            });
            let result = !indexes.is_empty();
            selection.insert(object.clone(), indexes);
            result
        }
        "objectVar" | "objectPos" | "objectAngle" | "objectVisible" | "objectExists" => {
            let mut indexes = selection
                .remove(&object)
                .unwrap_or_else(|| game.indexes_of(&object));
            let env = env_for(game, Some(&object), input);
            let expected = match condition.kind.as_str() {
                "objectVar" => eval_number(&env, condition.value.as_deref().unwrap_or("0")),
                "objectPos" | "objectAngle" => {
                    eval_number(&env, condition.value.as_deref().unwrap_or("0"))
                }
                _ => 0.0,
            };
            let axis = condition.axis.as_deref().unwrap_or("x");
            let name = condition.name.clone().unwrap_or_default();
            let scale = game.world_scale;
            indexes.retain(|index| {
                let instance = &game.instances[*index];
                match condition.kind.as_str() {
                    "objectVar" => {
                        let actual = instance
                            .variables
                            .get(&name)
                            .map(Value::number)
                            .unwrap_or(0.0);
                        compare(condition.comparison.as_deref(), actual, expected)
                    }
                    "objectPos" => {
                        let actual = match axis {
                            "y" => instance.gd_y(scale),
                            "z" => instance.gd_z(scale),
                            _ => instance.gd_x(scale),
                        };
                        compare(condition.comparison.as_deref(), actual, expected)
                    }
                    "objectAngle" => compare(
                        condition.comparison.as_deref(),
                        instance.angle(),
                        expected,
                    ),
                    "objectVisible" => instance.visible == condition.visible.unwrap_or(true),
                    "objectExists" => instance.alive,
                    _ => true,
                }
            });
            let result = !indexes.is_empty();
            selection.insert(object.clone(), indexes);
            result
        }
        _ => false,
    }
}

fn targets(game: &Game, selection: &HashMap<String, Vec<usize>>, object: &str) -> Vec<usize> {
    selection
        .get(object)
        .cloned()
        .unwrap_or_else(|| game.indexes_of(object))
}

fn apply_op(current: f64, op: Option<&str>, value: f64) -> f64 {
    match op.unwrap_or("=") {
        "=" | "==" => value,
        "+" => current + value,
        "-" => current - value,
        "*" => current * value,
        "/" => {
            if value == 0.0 {
                current
            } else {
                current / value
            }
        }
        _ => current,
    }
}

fn apply_action(
    game: &mut Game,
    action: &Action,
    input: &Input,
    dt: f64,
    selection: &HashMap<String, Vec<usize>>,
    spawner: &mut dyn Spawner,
) {
    let object = action.object.clone().unwrap_or_default();
    let scale = game.world_scale;

    match action.kind.as_str() {
        "resetTimer" => {
            if let Some(name) = &action.name {
                game.timers.insert(name.clone(), 0.0);
            }
        }
        "setVar" | "setTextVar" => {
            let name = action.name.clone().unwrap_or_default();
            let scope = action.scope.clone().unwrap_or_else(|| "scene".to_string());
            let env = env_for(game, None, input);
            let value = if action.kind == "setTextVar" {
                Value::Text(eval_text(&env, action.value.as_deref().unwrap_or("")))
            } else {
                let number = eval_number(&env, action.value.as_deref().unwrap_or("0"));
                Value::Number(number)
            };
            let current = game.get_var(&scope, &name).cloned().unwrap_or(Value::Number(0.0));
            let updated = match (action.op.as_deref().unwrap_or("="), (&current, &value)) {
                ("=" | "==", _) => value.clone(),
                (operator, (Value::Number(current), Value::Number(value))) => {
                    Value::Number(apply_op(*current, Some(operator), *value))
                }
                (_, (_, new_value)) => new_value.clone(),
            };
            game.set_var(&scope, &name, updated);
        }
        "playSound" => {
            let name = action.sound.clone().unwrap_or_default();
            let env = env_for(game, None, input);
            let volume = eval_number(&env, action.volume.as_deref().unwrap_or("100")) / 100.0;
            let pitch = eval_number(&env, action.pitch.as_deref().unwrap_or("1"));
            if let Some(file) = game.sounds.get(&name).cloned() {
                let root = game.sound_root.clone();
                crate::audio::play(&root, &file, action.looping.unwrap_or(false), volume as f32, pitch as f32);
            }
        }
        "changeScene" => {
            if let Some(scene) = &action.scene {
                crate::request_scene_change(scene.clone());
            }
        }
        "pushScene" => {
            if let Some(scene) = &action.scene {
                crate::request_scene_push(scene.clone());
            }
        }
        "popScene" => crate::request_scene_pop(),
        "quit" => {
            std::process::exit(0);
        }
        "camera" | "cameraRotation" => {
            let env = env_for(game, None, input);
            let value = eval_number(&env, action.value.as_deref().unwrap_or("0"));
            let axis = action.axis.as_deref().unwrap_or("x");
            if action.kind == "camera" {
                let index = match axis {
                    "y" => 1,
                    "z" => 2,
                    _ => 0,
                };
                let current = game.camera.position[index];
                let world_value = match (action.op.as_deref().unwrap_or("="), axis) {
                    ("=" | "==", "x") => value / scale,
                    ("=" | "==", "y") => -value / scale,
                    ("=" | "==", _) => value / scale,
                    ("+", "x") => current + value / scale,
                    ("+", "y") => current - value / scale,
                    ("+", _) => current + value / scale,
                    ("-", "x") => current - value / scale,
                    ("-", "y") => current + value / scale,
                    ("-", _) => current - value / scale,
                    (operator, _) => apply_op(current, Some(operator), value),
                };
                game.camera.position[index] = world_value;
            } else {
                let index = if axis == "y" { 1 } else { 0 };
                let current = game.camera.rotation[index];
                game.camera.rotation[index] = apply_op(current, action.op.as_deref(), value);
            }
        }
        _ => {}
    }

    if !matches!(
        action.kind.as_str(),
        "setPos"
            | "setAngle"
            | "rotate"
            | "setRotation"
            | "setScale"
            | "create"
            | "delete"
            | "hide"
            | "show"
            |         "setObjectVar"
            | "simulateKey"
            | "setBehaviorFlag"
            | "setBehaviorValue"
    ) {
        return;
    }

    if action.kind == "create" {
        let Some(template) = game.templates.get(&object).cloned() else {
            return;
        };
        let env = env_for(game, Some(&object), input);
        let x = eval_number(&env, action.x.as_deref().unwrap_or("0"));
        let y = eval_number(&env, action.y.as_deref().unwrap_or("0"));
        let z = eval_number(&env, action.z.as_deref().unwrap_or("0"));
        let position = game.gd_to_world(x, y, z);
        if let Some(entity) = spawner.spawn(&object, &template, position) {
            game.instances.push(crate::game::Instance {
                entity,
                object: object.clone(),
                kind: template.kind.clone(),
                size: template.size,
                color: template.color,
                asset: template.asset.clone(),
                base_scale: template.base_scale,
                model_center: template.model_center,
                position,
                rotation: [0.0, 0.0, 0.0],
                scale: [1.0, 1.0, 1.0],
                visible: true,
                alive: true,
                despawned: false,
                variables: HashMap::new(),
                behaviors: template
                    .behaviors
                    .iter()
                    .map(|def| BehaviorState {
                        def: def.clone(),
                        ..Default::default()
                    })
                    .collect(),
            });
        }
        return;
    }

    let indexes = targets(game, selection, &object);

    for index in indexes {
        if !game.instances[index].alive {
            continue;
        }
        match action.kind.as_str() {
            "delete" => game.instances[index].alive = false,
            "hide" => game.instances[index].visible = false,
            "show" => game.instances[index].visible = true,
            "setPos" => {
                let env = Env {
                    game: &*game,
                    object: Some(&object),
                    mouse: input.mouse_position,
                };
                let value = eval_number(&env, action.value.as_deref().unwrap_or("0"));
                let axis = action.axis.as_deref().unwrap_or("x");
                let index_axis = match axis {
                    "y" => 1,
                    "z" => 2,
                    _ => 0,
                };
                let current = game.instances[index].position[index_axis];
                let updated = match (action.op.as_deref().unwrap_or("="), axis) {
                    ("=" | "==", "x") => value / scale,
                    ("=" | "==", "y") => -value / scale,
                    ("=" | "==", _) => value / scale,
                    ("+", "x") => current + value / scale,
                    ("+", "y") => current - value / scale,
                    ("+", _) => current + value / scale,
                    ("-", "x") => current - value / scale,
                    ("-", "y") => current + value / scale,
                    ("-", _) => current - value / scale,
                    (operator, _) => apply_op(current, Some(operator), value),
                };
                game.instances[index].position[index_axis] = updated;
            }
            "setAngle" => {
                let env = Env {
                    game: &*game,
                    object: Some(&object),
                    mouse: input.mouse_position,
                };
                let value = eval_number(&env, action.value.as_deref().unwrap_or("0"));
                let angle = -game.instances[index].rotation[2];
                let updated = apply_op(angle, action.op.as_deref(), value);
                game.instances[index].rotation[2] = -updated;
            }
            "rotate" => {
                let env = Env {
                    game: &*game,
                    object: Some(&object),
                    mouse: input.mouse_position,
                };
                let speed = eval_number(&env, action.speed.as_deref().unwrap_or("0"));
                let angle = -game.instances[index].rotation[2] + speed * dt;
                game.instances[index].rotation[2] = -angle;
            }
            "setRotation" => {
                let env = Env {
                    game: &*game,
                    object: Some(&object),
                    mouse: input.mouse_position,
                };
                let value = eval_number(&env, action.value.as_deref().unwrap_or("0"));
                let axis = action.axis.as_deref().unwrap_or("x");
                if axis == "y" {
                    let current = -game.instances[index].rotation[1];
                    let updated = apply_op(current, action.op.as_deref(), value);
                    game.instances[index].rotation[1] = -updated;
                } else {
                    let is_model = game.instances[index].kind == "model";
                    let current = game.instances[index].rotation[0]
                        + if is_model { 90.0 } else { 0.0 };
                    let updated = apply_op(current, action.op.as_deref(), value);
                    game.instances[index].rotation[0] = updated - if is_model { 90.0 } else { 0.0 };
                }
            }
            "setScale" => {
                let env = Env {
                    game: &*game,
                    object: Some(&object),
                    mouse: input.mouse_position,
                };
                let value = eval_number(&env, action.value.as_deref().unwrap_or("1"));
                let axis = match action.axis.as_deref().unwrap_or("x") {
                    "y" => 1,
                    "z" => 2,
                    _ => 0,
                };
                let current = game.instances[index].scale[axis];
                game.instances[index].scale[axis] = apply_op(current, action.op.as_deref(), value);
            }
            "simulateKey" => {
                if let Some(key) = action.key.clone() {
                    for behavior in game.instances[index].behaviors.iter_mut() {
                        behavior.simulated.push(key.clone());
                    }
                }
            }
            "setBehaviorFlag" => {
                let value = action.flag.unwrap_or(true);
                let name = action.name.as_deref().unwrap_or("");
                for behavior in game.instances[index].behaviors.iter_mut() {
                    match name {
                        "ignoreDefaultControls" => behavior.def.ignore_default_controls = value,
                        "allowDiagonals" => behavior.def.allow_diagonals = value,
                        "rotateObject" => behavior.def.rotate_object = value,
                        _ => {}
                    }
                }
            }
            "setBehaviorValue" => {
                let env = Env {
                    game: &*game,
                    object: Some(&object),
                    mouse: input.mouse_position,
                };
                let value = eval_number(&env, action.value.as_deref().unwrap_or("0"));
                let name = action.name.as_deref().unwrap_or("");
                for behavior in game.instances[index].behaviors.iter_mut() {
                    let field = match name {
                        "acceleration" => &mut behavior.def.acceleration,
                        "deceleration" => &mut behavior.def.deceleration,
                        "maxSpeed" => &mut behavior.def.max_speed,
                        "gravity" => &mut behavior.def.gravity,
                        "jumpSpeed" => &mut behavior.def.jump_speed,
                        "maxFallingSpeed" => &mut behavior.def.max_falling_speed,
                        "extraBorder" => &mut behavior.def.extra_border,
                        _ => continue,
                    };
                    *field = apply_op(*field, action.op.as_deref(), value);
                }
            }
            "setObjectVar" => {
                let name = action.name.clone().unwrap_or_default();
                let env = Env {
                    game: &*game,
                    object: Some(&object),
                    mouse: input.mouse_position,
                };
                let value = eval_number(&env, action.value.as_deref().unwrap_or("0"));
                let current = game.instances[index]
                    .variables
                    .get(&name)
                    .map(Value::number)
                    .unwrap_or(0.0);
                let updated = apply_op(current, action.op.as_deref(), value);
                game.instances[index]
                    .variables
                    .insert(name, Value::Number(updated));
            }
            _ => {}
        }
    }
}

impl std::fmt::Debug for Input {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Input")
            .field("mouse_down", &self.mouse_down)
            .finish()
    }
}
