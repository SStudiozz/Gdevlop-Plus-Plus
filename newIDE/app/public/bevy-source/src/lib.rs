//! GDevelop Bevy player.
//!
//! Shows the scene written by the GDevelop exporter (`assets/game/scene.json`)
//! and runs the events of that file. The Android activity passes the data
//! folder, the graphics backend list and the scene text to Rust before the
//! engine starts. A Rust panic is written to `bevy-crash.txt`, and the
//! activity shows that text on the next start.

mod audio;
mod behaviors;
mod events;
mod expr;
mod game;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use bevy::{
    gltf::GltfAssetLabel,
    prelude::*,
    render::{
        RenderPlugin,
        renderer::RenderAdapterInfo,
        settings::{Backends, RenderCreation, WgpuSettings},
    },
    text::FontSize,
};
use serde::Deserialize;

use events::{EventNode, Input, Spawner};
use game::{BehaviorDef, BehaviorState, Game, Instance, ObjectTemplate};

const CRASH_FILE: &str = "bevy-crash.txt";

/// Values set by the Java activity before the engine starts.
struct Startup {
    files_dir: Option<String>,
    backends: Option<String>,
    scene_json: Option<String>,
}

static STARTUP: Mutex<Startup> = Mutex::new(Startup {
    files_dir: None,
    backends: None,
    scene_json: None,
});

/// A scene change asked by an event, applied by `apply_scene_change`.
pub enum SceneRequest {
    /// Replace the current scene with another one.
    Change(String),
    /// Pause the current scene and start another one.
    Push(String),
    /// Go back to the scene before the current one.
    Pop,
}

/// Scene requested by an event (change/push/pop scene).
static PENDING_SCENE: Mutex<Option<SceneRequest>> = Mutex::new(None);

pub fn request_scene_change(name: String) {
    if let Ok(mut guard) = PENDING_SCENE.lock() {
        *guard = Some(SceneRequest::Change(name));
    }
}

pub fn request_scene_push(name: String) {
    if let Ok(mut guard) = PENDING_SCENE.lock() {
        *guard = Some(SceneRequest::Push(name));
    }
}

pub fn request_scene_pop() {
    if let Ok(mut guard) = PENDING_SCENE.lock() {
        *guard = Some(SceneRequest::Pop);
    }
}

fn take_pending_scene() -> Option<SceneRequest> {
    PENDING_SCENE.lock().ok().and_then(|mut guard| guard.take())
}

fn crash_path() -> Option<PathBuf> {
    let guard = STARTUP.lock().ok()?;
    guard
        .files_dir
        .as_ref()
        .map(|dir| PathBuf::from(dir).join(CRASH_FILE))
}

fn parse_backends(text: &str) -> Option<Backends> {
    let mut backends = Backends::empty();
    for part in text.split(',') {
        match part.trim().to_ascii_lowercase().as_str() {
            "vulkan" => backends |= Backends::VULKAN,
            "gl" | "gles" | "opengl" => backends |= Backends::GL,
            _ => {}
        }
    }
    (!backends.is_empty()).then_some(backends)
}

fn write_crash_file(text: &str) {
    if let Some(path) = crash_path() {
        let _ = std::fs::write(path, text);
    }
}

fn delete_crash_file() {
    if let Some(path) = crash_path() {
        let _ = std::fs::remove_file(path);
    }
}

fn install_panic_hook() {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let text = format!(
            "Rust panic in GDevelop Bevy\n\n{info}\n\n{}",
            std::backtrace::Backtrace::force_capture()
        );
        error!("GDEVELOP_BEVY {text}");
        write_crash_file(&text);
        default_hook(info);
        // The Android process must die here: otherwise the next start reuses it
        // and winit fails with "RecreationAttempt".
        std::process::exit(1);
    }));
}

/// Called from `MainActivity` before the engine starts.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_gdevelop_bevy_MainActivity_nativeInit(
    mut env: jni::JNIEnv,
    _class: jni::objects::JClass,
    files_dir: jni::objects::JString,
    backends: jni::objects::JString,
    scene_json: jni::objects::JString,
) {
    let dir: String = env
        .get_string(&files_dir)
        .map(Into::into)
        .unwrap_or_else(|_| String::new());
    let backends: String = env
        .get_string(&backends)
        .map(Into::into)
        .unwrap_or_else(|_| String::new());
    let scene: String = env
        .get_string(&scene_json)
        .map(Into::into)
        .unwrap_or_else(|_| String::new());

    if let Ok(mut startup) = STARTUP.lock() {
        startup.files_dir = (!dir.is_empty()).then_some(dir);
        startup.backends = parse_backends(&backends).map(|_| backends);
        startup.scene_json = (!scene.trim().is_empty()).then_some(scene);
    }
}

#[bevy_main]
pub fn main() {
    install_panic_hook();

    let requested = STARTUP
        .lock()
        .ok()
        .and_then(|startup| startup.backends.as_deref().and_then(parse_backends))
        // Vulkan first, GL when Vulkan is not there.
        .unwrap_or(Backends::VULKAN | Backends::GL);

    info!("GDEVELOP_BEVY requested backends={requested:?}");

    let sound_root = STARTUP
        .lock()
        .ok()
        .and_then(|startup| startup.files_dir.clone())
        .map(|dir| format!("{dir}/game/sounds"))
        .unwrap_or_default();
    audio::start(sound_root);

    App::new()
        .add_plugins(DefaultPlugins.set(RenderPlugin {
            render_creation: RenderCreation::Automatic(Box::new(WgpuSettings {
                backends: Some(requested),
                ..default()
            })),
            ..default()
        }))
        // Shadow maps are off: some phone drivers crash on them.
        .insert_resource(ClearColor(Color::srgb(0.05, 0.06, 0.09)))
        .init_resource::<HealthCheck>()
        .add_systems(Startup, (setup_scene, report_backend).chain())
        .add_systems(Update, (run_game_events, apply_instances, apply_camera, apply_scene_change).chain())
        .add_systems(
            Update,
            (
                spin_fallback_cube,
                update_status,
                hide_status,
                clear_crash_after_success,
            ),
        )
        .run();
    std::process::exit(0);
}

// ---------------------------------------------------------------------------
// scene.json
// ---------------------------------------------------------------------------

/// The file the exporter writes. Lengths are in Bevy world units, angles in
/// degrees, colors in 0..1.
///
/// The file is a bundle: `scenes` holds every scene of the project, each one
/// with its own 2D/3D mode, and `first_scene` says which scene starts the
/// game. A file written by an older exporter has no `scenes`: it is then a
/// bundle of one scene.
#[derive(Deserialize, Clone, Debug, Default)]
struct SceneDefinition {
    /// Name of the scene, when it is one scene of a bundle.
    #[serde(default)]
    name: Option<String>,
    /// Per-scene 2D or 3D mode chosen in the editor.
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    clear_color: Option<[f32; 3]>,
    #[serde(default)]
    ambient: Option<AmbientDef>,
    #[serde(default)]
    camera: Option<CameraDef>,
    #[serde(default)]
    lights: Vec<LightDef>,
    #[serde(default)]
    objects: Vec<ObjectDef>,
    #[serde(default)]
    templates: HashMap<String, TemplateDef>,
    #[serde(default)]
    events: Vec<EventNode>,
    #[serde(default)]
    sounds: HashMap<String, String>,
    #[serde(default, rename = "worldScale")]
    world_scale: Option<f32>,
    /// Screen size in GDevelop pixels.
    #[serde(default)]
    window: Option<[f32; 2]>,
    /// Other scenes of the project, when the export bundles them. Each keeps
    /// its own 2D/3D mode. Empty for a single-scene export.
    #[serde(default)]
    scenes: HashMap<String, SceneDefinition>,
    /// Name of the scene to start with, when `scenes` is not empty.
    #[serde(default)]
    first_scene: Option<String>,
}

/// Marks every entity of the scene that is being played: the camera, the
/// lights and the objects. A scene change despawns all of them.
#[derive(Component)]
struct SceneEntity;

/// Every scene of the exported game, and the scenes paused by `pushScene`.
#[derive(Resource, Default)]
struct SceneLibrary {
    scenes: HashMap<String, SceneDefinition>,
    first: String,
    current: String,
    /// Scenes paused by `pushScene`, most recent last. `popScene` returns to
    /// the last one, with its own mode and objects.
    stack: Vec<String>,
}

#[derive(Deserialize, Clone, Debug)]
struct AmbientDef {
    #[serde(default)]
    color: Option<[f32; 3]>,
    #[serde(default)]
    intensity: Option<f32>,
}

#[derive(Deserialize, Clone, Debug)]
struct CameraDef {
    #[serde(default)]
    position: [f32; 3],
    #[serde(default)]
    target: [f32; 3],
    #[serde(default)]
    rotation: Option<[f32; 3]>,
    #[serde(default)]
    fov: Option<f32>,
    #[serde(default)]
    near: Option<f32>,
    #[serde(default)]
    far: Option<f32>,
}

#[derive(Deserialize, Clone, Debug)]
struct LightDef {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    color: Option<[f32; 3]>,
    #[serde(default)]
    intensity: Option<f32>,
    #[serde(default)]
    position: [f32; 3],
    #[serde(default)]
    target: [f32; 3],
}

#[derive(Deserialize, Clone, Debug)]
struct ObjectDef {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    position: [f32; 3],
    /// Euler angles in degrees, applied in Z, then Y, then X order.
    #[serde(default)]
    rotation: [f32; 3],
    #[serde(default = "one")]
    scale: [f32; 3],
    #[serde(default)]
    color: Option<[f32; 3]>,
    /// Box size, in world units.
    #[serde(default)]
    size: Option<[f32; 3]>,
    /// glTF file path inside the assets folder, for `model` objects.
    #[serde(default)]
    asset: Option<String>,
    /// Size of the model bounding box in model units, measured by the exporter.
    #[serde(default)]
    model_size: Option<[f32; 3]>,
    /// Center of the model bounding box in model units.
    #[serde(default)]
    model_center: Option<[f32; 3]>,
    /// Behaviors of the GDevelop extensions on this object.
    #[serde(default)]
    behaviors: Vec<BehaviorDef>,
}

/// Object description used when an event creates an object.
#[derive(Deserialize, Clone, Debug, Default)]
struct TemplateDef {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    size: [f32; 3],
    #[serde(default)]
    color: [f32; 3],
    #[serde(default)]
    asset: Option<String>,
    #[serde(default)]
    model_size: Option<[f32; 3]>,
    #[serde(default)]
    model_center: Option<[f32; 3]>,
    #[serde(default = "one")]
    scale: [f32; 3],
    #[serde(default)]
    behaviors: Vec<BehaviorDef>,
}

fn one() -> [f32; 3] {
    [1.0, 1.0, 1.0]
}

/// Scale that makes a model of `model` size fill the object `target` size.
/// GDevelop stretches every model to the box of its object.
fn model_scale(target: [f32; 3], model: Option<[f32; 3]>) -> [f32; 3] {
    match model {
        Some(model) => [
            if model[0] > 0.0 { target[0] / model[0] } else { 1.0 },
            if model[1] > 0.0 { target[1] / model[1] } else { 1.0 },
            if model[2] > 0.0 { target[2] / model[2] } else { 1.0 },
        ],
        None => one(),
    }
}

/// Transform of an object: position is the center of its GDevelop box (the
/// center of its bounding box). A model is moved back by the offset of its own
/// center, after rotation and scale.
fn object_transform(
    position: [f32; 3],
    rotation: [f32; 3],
    scale: [f32; 3],
    model_center: Option<[f32; 3]>,
) -> Transform {
    let radians = |degrees: f32| degrees.to_radians();
    let rotation = Quat::from_euler(
        EulerRot::ZYX,
        radians(rotation[2]),
        radians(rotation[1]),
        radians(rotation[0]),
    );
    let scale = vec3(scale);
    let mut translation = vec3(position);
    if let Some(center) = model_center {
        translation -= rotation * (scale * vec3(center));
    }
    Transform {
        translation,
        rotation,
        scale,
    }
}

fn to_color(rgb: [f32; 3]) -> Color {
    Color::srgb(rgb[0], rgb[1], rgb[2])
}

fn vec3(value: [f32; 3]) -> Vec3 {
    Vec3::new(value[0], value[1], value[2])
}

#[derive(Component)]
struct GameCamera;

fn setup_scene(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    asset_server: Res<AssetServer>,
) {
    let scene_text = STARTUP
        .lock()
        .ok()
        .and_then(|startup| startup.scene_json.clone());

    let bundle = match scene_text.as_deref().map(serde_json::from_str::<SceneDefinition>) {
        Some(Ok(bundle)) => bundle,
        Some(Err(error)) => {
            let text = format!("Cannot read game/scene.json:\n\n{error}");
            error!("GDEVELOP_BEVY {text}");
            write_crash_file(&text);
            commands.insert_resource(SceneLibrary::default());
            spawn_error_scene(&mut commands, "Scene file is not valid. See the crash text.");
            return;
        }
        None => {
            commands.insert_resource(SceneLibrary::default());
            spawn_fallback_scene(
                &mut commands,
                &mut meshes,
                &mut materials,
                "No game/scene.json in this build.",
            );
            return;
        }
    };

    // Older exports hold one scene. Newer ones hold every scene of the
    // project, each with its own mode.
    let mut library = SceneLibrary::default();
    let first_scene = if bundle.scenes.is_empty() {
        let name = bundle.name.clone().unwrap_or_else(|| "Scene".to_string());
        library.scenes.insert(name.clone(), bundle.clone());
        name
    } else {
        library.scenes = bundle.scenes.clone();
        bundle
            .first_scene
            .clone()
            .filter(|name| library.scenes.contains_key(name))
            .or_else(|| library.scenes.keys().next().cloned())
            .unwrap_or_default()
    };
    library.first = first_scene.clone();
    library.current = first_scene.clone();

    let Some(scene) = library.scenes.get(&first_scene).cloned() else {
        commands.insert_resource(library);
        spawn_fallback_scene(
            &mut commands,
            &mut meshes,
            &mut materials,
            "No scene in the game file.",
        );
        return;
    };

    info!(
        "GDEVELOP_BEVY scenes loaded: {} (first: '{}', mode: {:?})",
        library.scenes.len(),
        first_scene,
        scene.mode
    );
    commands.insert_resource(library);
    spawn_scene(
        &mut commands,
        &mut meshes,
        &mut materials,
        &asset_server,
        &scene,
    );
}

/// Spawns the camera, the lights and the objects of a scene and makes it the
/// running scene. The 2D/3D mode saved for the scene chooses the camera
/// projection: orthographic for 2D, perspective for 3D.
fn spawn_scene(
    commands: &mut Commands,
    meshes: &mut Assets<Mesh>,
    materials: &mut Assets<StandardMaterial>,
    asset_server: &AssetServer,
    scene: &SceneDefinition,
) {
    if let Some(rgb) = scene.clear_color {
        commands.insert_resource(ClearColor(to_color(rgb)));
    }
    let ambient = match &scene.ambient {
        Some(ambient) => GlobalAmbientLight {
            color: to_color(ambient.color.unwrap_or([1.0, 1.0, 1.0])),
            brightness: ambient.intensity.unwrap_or(200.0),
            ..default()
        },
        None => GlobalAmbientLight::default(),
    };
    commands.insert_resource(ambient);

    // Camera: the file gives it, or we frame all objects. The per-scene mode
    // chooses a perspective (3D) or an orthographic (2D) projection.
    let camera = scene
        .camera
        .clone()
        .unwrap_or_else(|| auto_camera(&scene.objects));
    let world_scale = scene.world_scale.unwrap_or(100.0).max(0.0001);
    let is_2d = scene.mode.as_deref() == Some("2d");
    let projection = if is_2d {
        let mut ortho = OrthographicProjection::default_2d();
        // One GDevelop pixel is 1 / world_scale world units: this scale shows
        // the whole window, so a 2D scene looks like it does in the editor.
        ortho.scale = 1.0 / world_scale;
        Projection::Orthographic(ortho)
    } else {
        let fov = camera.fov.unwrap_or(45.0).to_radians();
        Projection::Perspective(PerspectiveProjection {
            fov,
            near: camera.near.unwrap_or(0.05),
            far: camera.far.unwrap_or(10_000.0),
            ..default()
        })
    };
    commands.spawn((
        Camera3d::default(),
        projection,
        Msaa::Off,
        Transform::from_translation(vec3(camera.position))
            .looking_at(vec3(camera.target), Vec3::Y),
        GameCamera,
        SceneEntity,
    ));

    // Lights from the file, or one sun.
    if scene.lights.is_empty() {
        commands.spawn((
            DirectionalLight {
                illuminance: 12_000.0,
                shadow_maps_enabled: false,
                ..default()
            },
            Transform::from_xyz(3.0, 5.0, 4.0).looking_at(Vec3::ZERO, Vec3::Y),
            SceneEntity,
        ));
    }
    for light in &scene.lights {
        let color = to_color(light.color.unwrap_or([1.0, 1.0, 1.0]));
        let intensity = light.intensity.unwrap_or(12_000.0);
        let transform = Transform::from_translation(vec3(light.position)).looking_at(
            vec3(light.target),
            Vec3::Y,
        );
        match light.kind.as_str() {
            "point" => {
                commands.spawn((
                    PointLight {
                        color,
                        intensity,
                        shadow_maps_enabled: false,
                        ..default()
                    },
                    transform,
                    SceneEntity,
                ));
            }
            _ => {
                commands.spawn((
                    DirectionalLight {
                        color,
                        illuminance: intensity,
                        shadow_maps_enabled: false,
                        ..default()
                    },
                    transform,
                    SceneEntity,
                ));
            }
        }
    }

    // Objects.
    let mut instances: Vec<Instance> = Vec::new();
    for def in &scene.objects {
        let size = def.size.unwrap_or([1.0, 1.0, 1.0]);
        let color = def.color.unwrap_or([0.8, 0.8, 0.8]);
        let is_model = def.kind == "model";
        // A model is stretched to the size of its object, unless the exporter
        // could not measure it: then the old scale written by the exporter is
        // used. The exporter writes that size in `scale` for a model and in
        // `size` for a box.
        let target = if is_model { def.scale } else { size };
        let base_scale = if is_model {
            if def.model_size.is_some() {
                model_scale(target, def.model_size)
            } else {
                def.scale
            }
        } else {
            one()
        };
        let model_center = if is_model { def.model_center } else { None };
        let entity = spawn_object(
            commands,
            meshes,
            materials,
            asset_server,
            &def.kind,
            color,
            def.asset.as_deref(),
            def.position,
            def.rotation,
            base_scale,
            model_center,
        );
        // Every object of the scene goes away when the scene changes.
        commands.entity(entity).insert(SceneEntity);
        instances.push(Instance {
            entity,
            object: def.name.clone().unwrap_or_default(),
            kind: def.kind.clone(),
            size,
            color,
            asset: def.asset.clone(),
            base_scale,
            model_center: model_center.unwrap_or([0.0, 0.0, 0.0]),
            position: [
                def.position[0] as f64,
                def.position[1] as f64,
                def.position[2] as f64,
            ],
            rotation: [
                def.rotation[0] as f64,
                def.rotation[1] as f64,
                def.rotation[2] as f64,
            ],
            scale: [1.0, 1.0, 1.0],
            visible: true,
            alive: true,
            despawned: false,
            variables: HashMap::new(),
            behaviors: def
                .behaviors
                .iter()
                .map(|behavior| BehaviorState {
                    def: behavior.clone(),
                    ..Default::default()
                })
                .collect(),
        });

        // Boxes are a unit cube scaled to their size.
        if !is_model {
            commands
                .entity(entity)
                .insert(object_transform(def.position, def.rotation, size, None));
        }
    }

    let templates = scene
        .templates
        .iter()
        .map(|(name, template)| {
            let size = if template.size == [0.0, 0.0, 0.0] {
                [1.0, 1.0, 1.0]
            } else {
                template.size
            };
            let color = if template.color == [0.0, 0.0, 0.0] {
                [0.8, 0.8, 0.8]
            } else {
                template.color
            };
            (
                name.clone(),
                ObjectTemplate {
                    kind: template.kind.clone(),
                    size,
                    color,
                    asset: template.asset.clone(),
                    base_scale: if template.kind == "model" {
                        if template.model_size.is_some() {
                            model_scale(template.scale, template.model_size)
                        } else {
                            template.scale
                        }
                    } else {
                        [1.0, 1.0, 1.0]
                    },
                    model_center: if template.kind == "model" {
                        template.model_center.unwrap_or([0.0, 0.0, 0.0])
                    } else {
                        [0.0, 0.0, 0.0]
                    },
                    behaviors: template.behaviors.clone(),
                },
            )
        })
        .collect::<HashMap<_, _>>();

    let sound_root = STARTUP
        .lock()
        .ok()
        .and_then(|startup| startup.files_dir.clone())
        .map(|dir| format!("{dir}/game/sounds"))
        .unwrap_or_default();

    info!(
        "GDEVELOP_BEVY scene loaded: {} object(s), {} light(s), {} event(s), {} sound(s)",
        instances.len(),
        scene.lights.len(),
        scene.events.len(),
        scene.sounds.len()
    );

    commands.insert_resource(Game {
        world_scale: scene.world_scale.unwrap_or(100.0) as f64,
        instances,
        templates,
        events: scene.events.clone(),
        sounds: scene.sounds.clone(),
        camera: game::CameraState {
            position: [
                camera.position[0] as f64,
                camera.position[1] as f64,
                camera.position[2] as f64,
            ],
            rotation: camera
                .rotation
                .map(|rotation| [rotation[0] as f64, rotation[1] as f64, 0.0])
                .unwrap_or([0.0, 0.0, 0.0]),
        },
        sound_root,
        mode: scene.mode.clone().unwrap_or_else(|| "3d".to_string()),
        window: scene
            .window
            .map(|window| [window[0] as f64, window[1] as f64])
            .unwrap_or([800.0, 600.0]),
        ..default()
    });
}

/// Spawns one object and returns its entity.
fn spawn_object(
    commands: &mut Commands,
    meshes: &mut Assets<Mesh>,
    materials: &mut Assets<StandardMaterial>,
    asset_server: &AssetServer,
    kind: &str,
    color: [f32; 3],
    asset: Option<&str>,
    position: [f32; 3],
    rotation: [f32; 3],
    scale: [f32; 3],
    model_center: Option<[f32; 3]>,
) -> Entity {
    let transform = object_transform(position, rotation, scale, model_center);
    match kind {
        "model" => match asset {
            Some(asset) => commands
                .spawn((
                    WorldAssetRoot(
                        asset_server.load(GltfAssetLabel::Scene(0).from_asset(asset.to_string())),
                    ),
                    transform,
                ))
                .id(),
            None => commands.spawn(transform).id(),
        },
        _ => {
            let material = materials.add(StandardMaterial {
                base_color: to_color(color),
                perceptual_roughness: 0.6,
                ..default()
            });
            commands
                .spawn((
                    Mesh3d(meshes.add(Cuboid::new(1.0, 1.0, 1.0))),
                    MeshMaterial3d(material),
                    transform,
                ))
                .id()
        }
    }
}

struct BevySpawner<'a, 'w, 's> {
    commands: &'a mut Commands<'w, 's>,
    meshes: &'a mut Assets<Mesh>,
    materials: &'a mut Assets<StandardMaterial>,
    asset_server: &'a AssetServer,
}

impl Spawner for BevySpawner<'_, '_, '_> {
    fn spawn(
        &mut self,
        object: &str,
        template: &ObjectTemplate,
        position: [f64; 3],
    ) -> Option<Entity> {
        let is_model = template.kind == "model";
        let rotation = if is_model {
            [-90.0, 0.0, 0.0]
        } else {
            [0.0, 0.0, 0.0]
        };
        let scale = if is_model {
            template.base_scale
        } else {
            template.size
        };
        let entity = spawn_object(
            self.commands,
            self.meshes,
            self.materials,
            self.asset_server,
            &template.kind,
            template.color,
            template.asset.as_deref(),
            [position[0] as f32, position[1] as f32, position[2] as f32],
            rotation,
            scale,
            if is_model {
                Some(template.model_center)
            } else {
                None
            },
        );
        // Objects made by events belong to the scene too.
        self.commands.entity(entity).insert(SceneEntity);
        let _ = object;
        Some(entity)
    }
}

fn auto_camera(objects: &[ObjectDef]) -> CameraDef {
    let mut min = Vec3::splat(f32::MAX);
    let mut max = Vec3::splat(f32::MIN);
    for def in objects {
        let center = vec3(def.position);
        let half = vec3(def.size.unwrap_or([1.0, 1.0, 1.0])) * 0.5;
        min = min.min(center - half);
        max = max.max(center + half);
    }
    if !min.is_finite() || !max.is_finite() || min.x > max.x {
        return CameraDef {
            position: [0.0, 1.0, 5.0],
            target: [0.0, 0.0, 0.0],
            rotation: None,
            fov: None,
            near: None,
            far: None,
        };
    }
    let center = (min + max) * 0.5;
    let radius = ((max - min).length() * 0.5).max(0.5);
    let distance = radius * 2.4;
    CameraDef {
        position: [
            center.x + distance * 0.35,
            center.y + distance * 0.45,
            center.z + distance,
        ],
        target: [center.x, center.y, center.z],
        rotation: None,
        fov: None,
        near: Some((radius * 0.01).max(0.01)),
        far: Some(radius * 100.0),
    }
}

// ---------------------------------------------------------------------------
// Event runtime
// ---------------------------------------------------------------------------

/// GDevelop key names and the matching Bevy keys.
const KEYS: &[(KeyCode, &str)] = &[
    (KeyCode::KeyA, "A"),
    (KeyCode::KeyB, "B"),
    (KeyCode::KeyC, "C"),
    (KeyCode::KeyD, "D"),
    (KeyCode::KeyE, "E"),
    (KeyCode::KeyF, "F"),
    (KeyCode::KeyG, "G"),
    (KeyCode::KeyH, "H"),
    (KeyCode::KeyI, "I"),
    (KeyCode::KeyJ, "J"),
    (KeyCode::KeyK, "K"),
    (KeyCode::KeyL, "L"),
    (KeyCode::KeyM, "M"),
    (KeyCode::KeyN, "N"),
    (KeyCode::KeyO, "O"),
    (KeyCode::KeyP, "P"),
    (KeyCode::KeyQ, "Q"),
    (KeyCode::KeyR, "R"),
    (KeyCode::KeyS, "S"),
    (KeyCode::KeyT, "T"),
    (KeyCode::KeyU, "U"),
    (KeyCode::KeyV, "V"),
    (KeyCode::KeyW, "W"),
    (KeyCode::KeyX, "X"),
    (KeyCode::KeyY, "Y"),
    (KeyCode::KeyZ, "Z"),
    (KeyCode::Digit0, "Num0"),
    (KeyCode::Digit1, "Num1"),
    (KeyCode::Digit2, "Num2"),
    (KeyCode::Digit3, "Num3"),
    (KeyCode::Digit4, "Num4"),
    (KeyCode::Digit5, "Num5"),
    (KeyCode::Digit6, "Num6"),
    (KeyCode::Digit7, "Num7"),
    (KeyCode::Digit8, "Num8"),
    (KeyCode::Digit9, "Num9"),
    (KeyCode::ArrowLeft, "Left"),
    (KeyCode::ArrowRight, "Right"),
    (KeyCode::ArrowUp, "Up"),
    (KeyCode::ArrowDown, "Down"),
    (KeyCode::Space, "Space"),
    (KeyCode::Enter, "Enter"),
    (KeyCode::Escape, "Escape"),
    (KeyCode::Tab, "Tab"),
    (KeyCode::Backspace, "Backspace"),
    (KeyCode::Delete, "Delete"),
    (KeyCode::Home, "Home"),
    (KeyCode::End, "End"),
    (KeyCode::PageUp, "PageUp"),
    (KeyCode::PageDown, "PageDown"),
    (KeyCode::ShiftLeft, "LShift"),
    (KeyCode::ShiftRight, "RShift"),
    (KeyCode::ControlLeft, "LCtrl"),
    (KeyCode::ControlRight, "RCtrl"),
    (KeyCode::AltLeft, "LAlt"),
    (KeyCode::AltRight, "RAlt"),
    (KeyCode::F1, "F1"),
    (KeyCode::F2, "F2"),
    (KeyCode::F3, "F3"),
    (KeyCode::F4, "F4"),
    (KeyCode::F5, "F5"),
    (KeyCode::F6, "F6"),
    (KeyCode::F7, "F7"),
    (KeyCode::F8, "F8"),
    (KeyCode::F9, "F9"),
    (KeyCode::F10, "F10"),
    (KeyCode::F11, "F11"),
    (KeyCode::F12, "F12"),
];

fn read_input(
    keys: &ButtonInput<KeyCode>,
    mouse: &ButtonInput<MouseButton>,
    touches: &Touches,
    window: Option<&Window>,
) -> Input {
    let mut input = Input::default();
    for (key, name) in KEYS {
        if keys.pressed(*key) {
            input.keys_down.insert((*name).to_string());
        }
        if keys.just_pressed(*key) {
            input.keys_just.insert((*name).to_string());
        }
        if keys.just_released(*key) {
            input.keys_released.insert((*name).to_string());
        }
    }
    input.mouse_down = mouse.pressed(MouseButton::Left);
    input.mouse_just = mouse.just_pressed(MouseButton::Left);
    input.mouse_released = mouse.just_released(MouseButton::Left);
    if let Some(window) = window {
        if let Some(position) = window.cursor_position() {
            input.mouse_position = [position.x as f64, position.y as f64];
        }
    }
    // A touch counts as the left mouse button, like in GDevelop.
    if touches.iter().next().is_some() {
        input.mouse_down = true;
    }
    if touches.any_just_pressed() {
        input.mouse_just = true;
    }
    if touches.any_just_released() {
        input.mouse_released = true;
    }
    if let Some(position) = touches.first_pressed_position() {
        input.mouse_position = [position.x as f64, position.y as f64];
    }
    input
}

fn run_game_events(
    time: Res<Time>,
    keys: Res<ButtonInput<KeyCode>>,
    mouse: Res<ButtonInput<MouseButton>>,
    touches: Res<Touches>,
    windows: Query<&Window>,
    mut game: ResMut<Game>,
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    asset_server: Res<AssetServer>,
) {
    let dt = time.delta_secs_f64();
    game.last_delta = dt;
    game.time += dt;
    for timer in game.timers.values_mut() {
        *timer += dt;
    }

    let input = read_input(&keys, &mouse, &touches, windows.iter().next());
    if !game.events.is_empty() {
        let events = game.events.clone();
        let mut spawner = BevySpawner {
            commands: &mut commands,
            meshes: &mut meshes,
            materials: &mut materials,
            asset_server: &asset_server,
        };
        events::run(&mut game, &events, &input, dt, &mut spawner);
    }
    // Movement behaviors run after the events, like in GDevelop.
    behaviors::tick(&mut game, &input, dt);
    game.first_frame = false;
}

fn apply_instances(
    mut game: ResMut<Game>,
    mut query: Query<(&mut Transform, &mut Visibility)>,
    mut commands: Commands,
) {
    let mut removed = false;
    for instance in &game.instances {
        if !instance.alive {
            if !instance.despawned {
                commands.entity(instance.entity).despawn();
            }
            removed = true;
            continue;
        }
        if let Ok((mut transform, mut visibility)) = query.get_mut(instance.entity) {
            *transform = instance.transform();
            *visibility = if instance.visible {
                Visibility::Visible
            } else {
                Visibility::Hidden
            };
        }
    }
    if removed {
        // Dead objects are dropped: the next frame must not use their entity.
        let mut index = 0;
        while index < game.instances.len() {
            if game.instances[index].alive {
                index += 1;
            } else {
                game.instances.remove(index);
            }
        }
    }
}

/// Loads the scene an event asked for, and unloads the current one. The
/// destination scene starts with its own saved mode, camera, lights and
/// objects. `popScene` returns to the paused scene with its own mode too.
fn apply_scene_change(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    asset_server: Res<AssetServer>,
    mut library: ResMut<SceneLibrary>,
    scene_entities: Query<Entity, With<SceneEntity>>,
) {
    let Some(request) = take_pending_scene() else {
        return;
    };
    let target = match request {
        SceneRequest::Change(name) => {
            library.stack.clear();
            Some(name)
        }
        SceneRequest::Push(name) => {
            let current = library.current.clone();
            if !current.is_empty() {
                library.stack.push(current);
            }
            Some(name)
        }
        SceneRequest::Pop => library.stack.pop(),
    };
    let Some(name) = target else {
        return;
    };
    let Some(scene) = library.scenes.get(&name).cloned() else {
        warn!("GDEVELOP_BEVY scene '{name}' is not in this export");
        return;
    };

    for entity in &scene_entities {
        commands.entity(entity).despawn();
    }
    library.current = name.clone();
    info!(
        "GDEVELOP_BEVY scene change to '{}' (mode: {:?})",
        name, scene.mode
    );
    spawn_scene(
        &mut commands,
        &mut meshes,
        &mut materials,
        &asset_server,
        &scene,
    );
}

fn apply_camera(game: Res<Game>, mut query: Query<&mut Transform, With<GameCamera>>) {
    let Ok(mut transform) = query.single_mut() else {
        return;
    };
    let radians = |degrees: f64| (degrees as f32).to_radians();
    transform.translation = Vec3::new(
        game.camera.position[0] as f32,
        game.camera.position[1] as f32,
        game.camera.position[2] as f32,
    );
    transform.rotation = Quat::from_rotation_y(radians(game.camera.rotation[1]))
        * Quat::from_rotation_x(radians(game.camera.rotation[0]));
}

// ---------------------------------------------------------------------------
// Diagnostic fallback and status text
// ---------------------------------------------------------------------------

fn spawn_error_scene(commands: &mut Commands, message: &str) {
    commands.spawn((
        Camera3d::default(),
        Msaa::Off,
        Transform::from_xyz(0.0, 1.0, 4.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
    spawn_status_text(commands, message);
}

fn spawn_fallback_scene(
    commands: &mut Commands,
    meshes: &mut Assets<Mesh>,
    materials: &mut Assets<StandardMaterial>,
    message: &str,
) {
    commands.spawn((
        Camera3d::default(),
        Msaa::Off,
        Transform::from_xyz(0.0, 1.2, 3.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
    commands.spawn((
        DirectionalLight {
            illuminance: 12_000.0,
            shadow_maps_enabled: false,
            ..default()
        },
        Transform::from_xyz(3.0, 5.0, 2.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
    commands.spawn((
        Mesh3d(meshes.add(Cuboid::new(1.0, 1.0, 1.0))),
        MeshMaterial3d(materials.add(StandardMaterial {
            base_color: Color::srgb(0.25, 0.55, 0.95),
            perceptual_roughness: 0.4,
            ..default()
        })),
        Spinning,
    ));
    spawn_status_text(commands, message);
}

fn spawn_status_text(commands: &mut Commands, message: &str) {
    commands.spawn((
        Text::new(message),
        TextFont {
            font_size: FontSize::Px(20.0),
            ..default()
        },
        TextColor(Color::WHITE),
        Node {
            position_type: PositionType::Absolute,
            top: Val::Px(16.0),
            left: Val::Px(20.0),
            ..default()
        },
        StatusText,
        HideStatus {
            timer: Timer::from_seconds(8.0, TimerMode::Once),
        },
    ));
}

#[derive(Component)]
struct Spinning;

#[derive(Component)]
struct StatusText;

#[derive(Component)]
struct HideStatus {
    timer: Timer,
}

#[derive(Resource)]
struct HealthCheck {
    timer: Timer,
    cleared: bool,
}

impl Default for HealthCheck {
    fn default() -> Self {
        // When the first frames are done, the last crash report is no longer
        // useful. Delete it so it is not shown on every start.
        Self {
            timer: Timer::from_seconds(20.0, TimerMode::Once),
            cleared: false,
        }
    }
}

fn report_backend(adapter: Res<RenderAdapterInfo>) {
    info!(
        "GDEVELOP_BEVY backend={:?} name={} driver={}",
        adapter.backend, adapter.name, adapter.driver
    );
}

fn spin_fallback_cube(time: Res<Time>, mut query: Query<&mut Transform, With<Spinning>>) {
    for mut transform in &mut query {
        transform.rotate_y(time.delta_secs() * 0.8);
    }
}

fn update_status(
    adapter: Res<RenderAdapterInfo>,
    windows: Query<&Window>,
    time: Res<Time>,
    mut text: Query<&mut Text, With<StatusText>>,
) {
    if time.elapsed_secs_f64() < 1.0 {
        return;
    }
    let size = windows
        .iter()
        .next()
        .map(|window| {
            format!(
                "{}x{}",
                window.resolution.physical_width(),
                window.resolution.physical_height()
            )
        })
        .unwrap_or_else(|| "?".to_string());
    let line = format!("{:?} | {} | {}", adapter.backend, size, adapter.name);
    for mut value in &mut text {
        if value.as_str() != line {
            **value = line.clone();
        }
    }
}

fn hide_status(time: Res<Time>, mut commands: Commands, mut query: Query<(Entity, &mut HideStatus)>) {
    for (entity, mut hide) in &mut query {
        hide.timer.tick(time.delta());
        if hide.timer.is_finished() {
            commands.entity(entity).despawn();
        }
    }
}

fn clear_crash_after_success(time: Res<Time>, mut health: ResMut<HealthCheck>) {
    if health.cleared {
        return;
    }
    health.timer.tick(time.delta());
    if health.timer.is_finished() {
        health.cleared = true;
        delete_crash_file();
        info!("GDEVELOP_BEVY startup ok, old crash report cleared");
    }
}
