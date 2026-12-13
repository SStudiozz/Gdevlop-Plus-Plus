# Rust + Bevy export: bugs found and fixed

Found with real exports through the pipeline (`work/bevy-real-export.cjs`,
`work/bevy-real-export2.cjs`, `work/bevy-scene-test.cjs`).

## Fixed: models are not fitted to their GDevelop size

**Was:** a 3D Model object was drawn much too big or too small and not centered
on its GDevelop position. GDevelop fits every model into the box of its object;
the export used the raw model with the object size as the scale.

**Example:** `Tractor Shovel.glb` is 9.11 × 4.56 × 4.69 units. A 78 px object
(0.78 world units) was drawn about 7.1 units wide, about 9 times too big, with
its glTF origin (not its center) on the object position.

**Now:**
- `BevySceneBuilder.js` reads the `min`/`max` of the glTF POSITION accessors of
  every model and writes `modelSize` and `modelCenter` in `scene.json`.
- `lib.rs` (`model_scale`, `object_transform`) scales each axis by
  `object size / model size` and moves the model back by its center, after
  rotation and scale, so the bounding box center sits on the object position.
- `game.rs` (`Instance::transform`) keeps that offset when events move the
  object. A model that cannot be read keeps the old behavior.
- `worldScale` in `scene.json` is now read again by the player (the field had
  the wrong name in Rust, so it always stayed 100).

## Fixed: file names came from the blob URL, not the resource name

**Was:** exported files were named `Tractor_Shovel.glb.glb` and
`jump.wav.ogg`: a `blob:` URL has no file name, so the exporter added a second
extension and always named sounds `.ogg`.

**Now:** `BevySceneBuilder.js` takes the name and the extension from the
resource name when the URL has none (`Tractor Shovel.glb` →
`Tractor_Shovel.glb`, `jump.wav` → `jump.wav`). The sound keeps its real
format, so "Convert the sounds to OGG on this device" now sees an MP3 as MP3
and converts it (before, the `.ogg` name made it skip the file).

## Fixed: the source ZIP had no engine and no Gradle wrapper

Reported from a real export inspection:

- **Engine:** the source ZIP had no `app/src/main/jniLibs/*.so`, so it could not
  build an APK without a full Rust + NDK setup. `BrowserBevyExport.js` now puts
  the same `.so` files in both ZIPs. `README-RUST.txt` and `README.txt` say so.
- **Gradle:** the project had no `gradlew`, so it needed a matching Gradle
  install. The Gradle 8.6 wrapper (`gradlew`, `gradlew.bat`,
  `gradle/wrapper/gradle-wrapper.jar` + `.properties`) is now in
  `public/bevy-template` and in both ZIPs. `build-apk.sh` runs
  `sh ./gradlew assembleDebug`, so a lost executable bit does not matter.

## New: what the report now lists

- **Sky:** a 3D layer can carry `Skybox` and `HemisphereLight` effects. The
  player draws a plain background, so these effects are now listed in
  `EXPORT-REPORT.txt` under "Features not exported" (before: silent).
- **Animations:** model animations are listed there too. The models are drawn
  in their first pose; animation instructions are listed as skipped.
- **Extensions on objects:** Tween, Physics3D, Pathfinding, Draggable and
  Anchor no longer appear under "Extensions the export runs". Only extensions
  with `full` or `partial` support are listed there.

## Still not supported

Custom sky rendering, model animation playback, 2D objects, other event types
(Else, Repeat, While, For each), and every extension not listed in
`KNOWN_EXTENSIONS` as full or partial.

## Expanded: what the exporter now writes

- **Background color:** the background color of the scene (`r`, `v`, `b` of the
  layout) is now written as `clearColor`; the player used a fixed dark color
  before.
- **3D lights:** the layer effects `AmbientLight`, `DirectionalLight` and
  `HemisphereLight` now become the ambient light and the lights of the scene,
  with their color and intensity. `Fog` and the other effects stay in the
  report. A layer with no light effect keeps the default sun.
- **Hidden layers:** instances on a layer hidden in the editor are no longer
  exported.
- **Repeat events:** `Repeat` with a fixed count from 0 to 20 is written as N
  copies of its body. `Else`, `While`, `For each` and linked events are listed
  in the report.
- **More instructions:**
  - `SetCenter`, `PutAroundPosition` (uses `cos` and `sin`),
    `ToggleSceneVariableAsBoolean`, `ToggleGlobalVariableAsBoolean`.
  - `CenterCameraOnObject` (camera X and Y follow the object), `FlipX`, `FlipY`
    (negative scale), `PlayMusic`, `PlayMusicOnChannel`, `SceneJustResumed`.
  - 3D extension: `SetRotationX`, `SetRotationY`, `SetRotationZ`, `SetScaleX`,
    `SetScaleY`, `SetScaleZ` and the `RotationZ` condition.
- **Export dialog:** it now lists what the Rust engine runs before the export.
