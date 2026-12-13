//! State of the running game: objects, variables, timers and camera.
//!
//! The exporter writes `assets/game/scene.json`; this module turns it into
//! live data that the event interpreter can change every frame.

use std::collections::HashMap;

use bevy::prelude::*;
use serde::Deserialize;

use crate::events::EventNode;

/// A behavior of a GDevelop extension, as the exporter writes it.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BehaviorDef {
    /// `topDown`, `platformer`, `platform` or `destroyOutside`.
    pub kind: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub acceleration: f64,
    #[serde(default)]
    pub deceleration: f64,
    #[serde(default)]
    pub max_speed: f64,
    #[serde(default)]
    pub gravity: f64,
    #[serde(default)]
    pub jump_speed: f64,
    #[serde(default)]
    pub max_falling_speed: f64,
    #[serde(default)]
    pub jump_sustain_time: f64,
    #[serde(default)]
    pub allow_diagonals: bool,
    #[serde(default)]
    pub rotate_object: bool,
    #[serde(default)]
    pub angle_offset: f64,
    #[serde(default)]
    pub angular_max_speed: f64,
    #[serde(default)]
    pub ignore_default_controls: bool,
    #[serde(default)]
    pub extra_border: f64,
    #[serde(default)]
    pub grace_distance: f64,
}

/// What a behavior remembers between two frames.
#[derive(Clone, Debug, Default)]
pub struct BehaviorState {
    pub def: BehaviorDef,
    /// Speed on X and Y, in GDevelop pixels per second.
    pub speed: [f64; 2],
    pub on_floor: bool,
    pub jumping: bool,
    pub seen_on_screen: bool,
    /// Keys pressed by an event for this frame (`SimulateKey`).
    pub simulated: Vec<String>,
}

/// A number or a text, like a GDevelop variable.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Number(f64),
    Text(String),
}

impl Value {
    pub fn number(&self) -> f64 {
        match self {
            Value::Number(value) => *value,
            Value::Text(text) => text.trim().parse().unwrap_or(0.0),
        }
    }

    pub fn text(&self) -> String {
        match self {
            Value::Number(value) => format_number(*value),
            Value::Text(text) => text.clone(),
        }
    }
}

pub fn format_number(value: f64) -> String {
    if value.fract() == 0.0 && value.abs() < 1e15 {
        format!("{}", value as i64)
    } else {
        format!("{value}")
    }
}

/// What kind of object to make when an event creates one.
#[derive(Clone, Debug, Default)]
pub struct ObjectTemplate {
    /// `box` or `model`.
    pub kind: String,
    /// Box size, in world units.
    pub size: [f32; 3],
    pub color: [f32; 3],
    /// glTF path inside the assets folder, for `model`.
    pub asset: Option<String>,
    /// World scale of the model.
    pub base_scale: [f32; 3],
    /// Center of the model bounding box, in model units: the model is moved
    /// so this point sits on the object position, like in GDevelop.
    pub model_center: [f32; 3],
    /// Behaviors given to a new object made by an event.
    pub behaviors: Vec<BehaviorDef>,
}

/// One object in the scene.
#[derive(Clone, Debug)]
pub struct Instance {
    pub entity: Entity,
    pub object: String,
    pub kind: String,
    pub size: [f32; 3],
    pub color: [f32; 3],
    pub asset: Option<String>,
    pub base_scale: [f32; 3],
    /// Center of the model bounding box, in model units (zero for boxes).
    pub model_center: [f32; 3],
    /// Position in Bevy world units.
    pub position: [f64; 3],
    /// Euler angles in degrees, Z then Y then X, Bevy convention.
    pub rotation: [f64; 3],
    /// GDevelop scale multiplier (1 by default).
    pub scale: [f64; 3],
    pub visible: bool,
    pub alive: bool,
    pub despawned: bool,
    pub variables: HashMap<String, Value>,
    /// Behaviors of the extensions that move this object.
    pub behaviors: Vec<BehaviorState>,
}

impl Instance {
    pub fn transform(&self) -> Transform {
        let radians = |degrees: f64| (degrees as f32).to_radians();
        let scale = Vec3::new(
            (self.base_scale[0] as f64 * self.scale[0]) as f32,
            (self.base_scale[1] as f64 * self.scale[1]) as f32,
            (self.base_scale[2] as f64 * self.scale[2]) as f32,
        );
        let rotation = Quat::from_euler(
            EulerRot::ZYX,
            radians(self.rotation[2]),
            radians(self.rotation[1]),
            radians(self.rotation[0]),
        );
        // The glTF origin is often not the center of the model: move it so the
        // bounding box center is on the object position.
        let center = Vec3::new(
            self.model_center[0],
            self.model_center[1],
            self.model_center[2],
        );
        let translation = Vec3::new(
            self.position[0] as f32,
            self.position[1] as f32,
            self.position[2] as f32,
        ) - rotation * (scale * center);
        Transform::from_translation(translation)
            .with_scale(scale)
            .with_rotation(rotation)
    }

    /// GDevelop X position, in the units of the project (pixels).
    pub fn gd_x(&self, world_scale: f64) -> f64 {
        self.position[0] * world_scale
    }

    /// GDevelop Y position (down is positive), in project units.
    pub fn gd_y(&self, world_scale: f64) -> f64 {
        -self.position[1] * world_scale
    }

    /// GDevelop Z position, in project units.
    pub fn gd_z(&self, world_scale: f64) -> f64 {
        self.position[2] * world_scale
    }

    /// Angle around Z, in degrees, counter-clockwise like GDevelop.
    pub fn angle(&self) -> f64 {
        -self.rotation[2]
    }
}

#[derive(Clone, Debug)]
pub struct CameraState {
    pub position: [f64; 3],
    pub rotation: [f64; 3],
}

/// All the game data changed by events.
#[derive(Resource)]
pub struct Game {
    pub world_scale: f64,
    pub instances: Vec<Instance>,
    pub templates: HashMap<String, ObjectTemplate>,
    pub events: Vec<EventNode>,
    pub scene_vars: HashMap<String, Value>,
    pub global_vars: HashMap<String, Value>,
    /// Elapsed seconds of each scene timer.
    pub timers: HashMap<String, f64>,
    /// Previous result of each event, for "trigger once".
    pub once: HashMap<String, bool>,
    pub first_frame: bool,
    pub camera: CameraState,
    pub sounds: HashMap<String, String>,
    /// Size of the game screen in GDevelop pixels (width, height).
    pub window: [f64; 2],
    /// Folder that holds the sound files, empty when unknown.
    pub sound_root: String,
    /// Per-scene 2D or 3D mode of this game.
    pub mode: String,
    pub time: f64,
    /// Seconds of the previous frame, for expressions and actions.
    pub last_delta: f64,
}

impl Default for Game {
    fn default() -> Self {
        Self {
            world_scale: 100.0,
            instances: Vec::new(),
            templates: HashMap::new(),
            events: Vec::new(),
            scene_vars: HashMap::new(),
            global_vars: HashMap::new(),
            timers: HashMap::new(),
            once: HashMap::new(),
            first_frame: true,
            camera: CameraState {
                position: [0.0, 0.0, 5.0],
                rotation: [0.0, 0.0, 0.0],
            },
            sounds: HashMap::new(),
            window: [800.0, 600.0],
            sound_root: String::new(),
            mode: "3d".to_string(),
            time: 0.0,
            last_delta: 0.0,
        }
    }
}

impl Game {
    pub fn get_var<'a>(&'a self, scope: &str, name: &str) -> Option<&'a Value> {
        match scope {
            "global" => self.global_vars.get(name),
            _ => self.scene_vars.get(name),
        }
    }

    pub fn set_var(&mut self, scope: &str, name: &str, value: Value) {
        let map = if scope == "global" {
            &mut self.global_vars
        } else {
            &mut self.scene_vars
        };
        map.insert(name.to_string(), value);
    }

    /// All live instance indexes of one object (or group name, same thing).
    pub fn indexes_of(&self, object: &str) -> Vec<usize> {
        self.instances
            .iter()
            .enumerate()
            .filter(|(_, instance)| instance.alive && instance.object == object)
            .map(|(index, _)| index)
            .collect()
    }

    pub fn gd_to_world(&self, x: f64, y: f64, z: f64) -> [f64; 3] {
        let scale = if self.world_scale.abs() < 1e-6 {
            100.0
        } else {
            self.world_scale
        };
        [x / scale, -y / scale, z / scale]
    }

    /// Rotation for an object, from GDevelop rotation values.
    pub fn gd_rotation(&self, kind: &str, angle: f64, rotation_x: f64, rotation_y: f64) -> [f64; 3] {
        let x = if kind == "model" {
            rotation_x - 90.0
        } else {
            rotation_x
        };
        [x, -rotation_y, -angle]
    }
}
