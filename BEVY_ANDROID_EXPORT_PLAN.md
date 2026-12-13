# Plan: Rust + Bevy Android export

Status: phase 1 built. Test project lives in `rust-bevy/`.
Phase 1 result: `rust-bevy/out/gdevelop-bevy-test.apk` (117 MB, both ABIs,
signed). Vulkan + GL code confirmed inside the `.so` files. Not yet run on a
phone, so nothing is confirmed working.

Phase 1 facts learned:

- NDK 27.2.12479018, Rust stable 1.100.1, `cargo-ndk` 4.1.2, Gradle 8.6,
  AGP 8.4, JDK 17. All build steps run on this machine.
- Rust release build for both ABIs: about 14 minutes cold, seconds warm.
- `.so` sizes: 67 MB (`arm64-v8a`), 44 MB (`armeabi-v7a`).
- The test APK is 117 MB because the debug build keeps both `.so` files
  uncompressed. Per-ABI release builds will be much smaller.
- Bevy 0.20.1 builds cleanly for API 26 and `arm64-v8a` + `armeabi-v7a`.
- Bevy API notes for 0.20: `RenderCreation::Automatic` takes a
  `Box<WgpuSettings>`, and `DirectionalLight` uses `shadow_maps_enabled`.
- The GL backend is switched on by adding `bevy_render` with the `gles`
  feature for Android. Both backends are present in the binary.

## Decisions from the user

- Engine: Bevy (Rust).
- Minimum Android: 8.0 (API 26).
- Graphics API: Vulkan, with an OpenGL ES fallback when a phone has no working
  Vulkan driver.
- ABIs: 32-bit (`armeabi-v7a`) and 64-bit (`arm64-v8a`).
- The export does NOT build an APK. The export gives compiled native code
  (`.so` files) plus a small Android project.
- The export result is a ZIP file.

## Renderer: Vulkan first, GL fallback

One binary holds both backends. The build enables the Bevy feature
`bevy_render/gles` and sets the wgpu backends to `VULKAN | GL`.

- Bevy 0.17 and later do not include GL by default. The `gles` feature turns it
  back on. Bevy itself says GL support is not tested, so GL is the plan B path.
- At start the player tries Vulkan. If no Vulkan device can be made, it makes
  a second wgpu instance with GL only and uses that.
- The visible backend is written to `log.txt` and shown once on screen when
  debug mode is on. This is how the user and I learn which phone used which.
- `AndroidManifest.xml` asks for GLES 3.0 and marks Vulkan as not required.
  Without this line, phones without Vulkan would not be offered the app.
- Bevy says GL may miss some features. If a game needs something GL cannot do,
  the player stops with a clear message instead of showing a black screen.

## What the export gives the user

The export makes a ZIP file, for example `MyGame-android-bevy.zip`.
The ZIP holds one folder:

```
MyGame-android-bevy/
  app/
    build.gradle
    src/main/AndroidManifest.xml
    src/main/java/com/example/mygame/MainActivity.java   (GameActivity)
    src/main/jniLibs/arm64-v8a/libgdevelop_bevy.so
    src/main/jniLibs/armeabi-v7a/libgdevelop_bevy.so
    src/main/assets/game/          (packed game data)
    src/main/assets/game/scene.json
    src/main/assets/game/models/*.glb
    src/main/assets/game/textures/*
  build-apk.sh                     (optional helper: gradle assembleDebug)
  README.txt
```

- The two `.so` files are already compiled Rust + Bevy. The game runs native
  code, not JavaScript in a WebView.
- `build-apk.sh` is optional. The user can also open `app/` in Android Studio.
- No APK in the export. No signing keys in the export.
- The ZIP is made with a small built-in writer (no compression, no new
  dependency). A Bevy build is mostly `.so` file, which does not compress much.
- In the Android editor app, the save dialog asks where to put the ZIP. In the
  desktop editor, the folder picker sets the place for the ZIP.

## Export options (shown in the export dialog)

| Option | Default | Notes |
| --- | --- | --- |
| Fullscreen (hide status and nav bar) | on | Immersive sticky mode |
| Keep screen on | on | `FLAG_KEEP_SCREEN_ON` |
| Orientation | from project | portrait / landscape / sensor |
| ABIs | arm64-v8a + armeabi-v7a | user can pick one |
| Renderer | Vulkan, GL fallback | both built in, chosen at start |
| Resolution scale | 100 % | 50-200 %, helps weak phones |
| VSync | on | |
| MSAA | 4x | off / 2x / 4x |
| Shadows | on | off / on / quality |
| Target FPS limit | 60 | 30 / 60 / 120 / unlimited |
| Write log file | off | `log.txt` in app files, for debug |

The options are written into `scene.json` (or `app/config.json`), so the same
`.so` files serve every game. No recompile for a settings change.

## How the game data becomes Bevy data

The runtime today is JS (`GDJS`). Bevy cannot run JS events. So the exporter
must convert:

1. Objects: 3D box/sphere/model/sprite -> `scene.json` + `.glb` + textures.
2. Scene setup: camera, lights, background colour, layers -> `scene.json`.
3. Events: event sheet -> a small opcode table (`events.bin`) that a Rust
   interpreter runs each frame.

Step 1 and 2 are simple. Step 3 is the big one. It is not a weekend job.

## Phases

1. **Toolchain proof (1-2 days of machine time).**
   Install Android NDK, `cargo-ndk`, Rust targets, JDK. Build one Bevy sample
   for both ABIs with Vulkan and GL. Confirm the `.so` files load and a triangle
   shows. Needs a real phone to see the result. This is also the first test of
   the GL fallback, on any phone that has no Vulkan.
2. **Player shell.**
   `MainActivity` (GameActivity) + Rust entry point. Fullscreen, keep screen
   on, orientation, log file. Reads `scene.json` and shows the scene.
3. **Data export, no events.**
   New exporter in `newIDE/app/src/ExportAndShare/` that writes the folder
   above: `scene.json`, `.glb`, textures, `.so` files copied from the IDE.
   Scenes show, but do nothing.
4. **Event interpreter, small subset.**
   Begin with: create/delete object, set position/rotation/scale, camera
   move, key/touch input, timer, variable set/add. Grow the list as needed.
5. **Export dialog options.**
   Add the table above to the new export tab.
6. **Keep Cordova.**
   The old HTML/Cordova export stays untouched and is still the default for
   games that use JS events or extensions.

## Risks (plain)

- **Vulkan is not on every Android 8 phone.** Android 8 requires Vulkan on
  many but not all devices, and 32-bit Vulkan drivers are the weakest case.
  The GL fallback covers this, but Bevy marks GL as not tested, so the fallback
  may show missing effects. It must be tried on a real phone.
- **Two backends in one binary** makes the `.so` a little larger and makes the
  start path more complex. If it causes trouble, the fallback becomes a second
  `.so` per ABI, and the Java side picks one.
- **Bevy has no JS.** Any game logic in JS events or custom extensions will
  not work in phase 3 or 4. Such games must stay on Cordova.
- **Binary size.** Bevy adds tens of MB per ABI.
- **I cannot test on a phone here.** There is no device or emulator in this
  workspace. Every "it runs" claim needs the user's phone.

## What happens to the current APK

The Android editor APK is not affected. It keeps its WebView export. The new
Bevy export is a second option in the export dialog.

## Fix build after the phone crash (Dec 9)

Phone report: the APK showed something for a moment, then it crashed at
start, and it was not fullscreen.

What changed in `rust-bevy/`:

- **Fullscreen.** Window is fullscreen before the surface is made
  (`windowFullscreen` style, `FLAG_FULLSCREEN`, cutout `shortEdges`), and
  system bars are hidden with `WindowInsetsController` (API 30+) plus the
  old flags. It hides again on every focus change.
- **Crash report on screen.** Rust panics go to `bevy-crash.txt`; Java
  crashes go to `java-crash.txt`; both in the app `files` folder. The next
  start shows the text on screen (tap to clear). A healthy run deletes the
  file after 20 seconds.
- **Safer drawing.** MSAA off (camera component in Bevy 0.20), shadow maps
  off. Some phone drivers crash on these.
- **Java to Rust link.** `nativeInit(filesDir, backends)` passes the data
  folder and the backend list; `BuildConfig.BACKENDS` is set by a Gradle
  flavor.
- **Native libs are unpacked at install** (`useLegacyPackaging`), so APK page
  alignment cannot break loading on newer Android versions.

Two APKs, same code, different `BACKENDS`:

| APK | Package | Backends |
| --- | --- | --- |
| `gdevelop-bevy-vulkan-gl.apk` | `com.gdevelop.bevy.test` | Vulkan, then GL |
| `gdevelop-bevy-glonly.apk` | `com.gdevelop.bevy.test.gl` | GL only |

Both install side by side. Size 52,207,753 bytes each; libs are compressed
in the APK (last build was 117 MB with unpacked libs).

Checked here: Rust `cargo check` is clean; Gradle build is clean; `aapt2`
shows minSdk 26, target 34, both ABIs, `extractNativeLibs=true`,
`Java_com_gdevelop_bevy_MainActivity_nativeInit` is exported in the `.so`.
Not checked: any runtime behaviour. No phone or emulator in this workspace.

## v1.1: automatic OpenGL fallback between starts (Dec 9)

Bevy 0.20.1 is still the newest release (Oct 28, 2026), so the engine did not
change. A Vulkan driver crash kills the process inside the driver, so the app
cannot catch it in code. Instead `MainActivity` now remembers each start:

- `SharedPreferences` `gdevelop-bevy`: `backend`, `start-pending`,
  `start-fails`.
- A start sets `start-pending`. Twenty-five seconds later it is cleared and
  the backends go back to the flavor default.
- If the next start sees `start-pending` still set, that run died. It then
  uses `gl` instead of `vulkan,gl`, so the second launch comes up on OpenGL.
- The overlay shows phone model, Android version, the Vulkan version the
  phone reports (from `FEATURE_VULKAN_HARDWARE_VERSION`), and the old crash
  text. A tap clears it and tries Vulkan again.

Version is now `versionCode 2`, `versionName 1.1` (`1.1-gl` for the GL-only
flavor). Both APKs rebuilt and signed; new md5s: vulkan-gl
`06eea5047443718e68b2ca64d4c55668`, glonly
`661bdf04544c5945ba165aa92c4bfd0e`. Runtime still not verified here.

## v1.2: fix "RecreationAttempt" (Dec 9)

The v1.1 test showed a Rust panic: `bevy_winit ... Failed to build event loop: RecreationAttempt`.
This happens when `android_main` runs more than once in one process (crash recovery, or
activity recreation). winit 0.30.13 refuses a second EventLoop in one process.

Changes:
- Vendored winit 0.30.13 into `rust-bevy/player/vendor/winit` and applied the upstream
  patch (commit c28e425): `allow_event_loop_recreation()` is now also enabled on Android,
  the Android backend calls `exit()` on `Destroy`, and `Drop` for `EventLoop` clears the
  "event loop created" flag.
- Rust panic hook now calls `std::process::exit(1)` after writing the crash file, so a
  crashed process cannot be reused.
- `main()` calls `std::process::exit(0)` after the run loop ends.
- `MainActivity.onDestroy()` calls `System.exit(0)`.

Result: versionCode 3 / versionName "1.2", both flavors rebuilt and signed.
Uploads:
- Vulkan+GL: https://gofile.io/d/SoTZdk9s (md5 63b0d57a02c0c725f06ec499b7e409b1)
- GL only: https://gofile.io/d/0V0wePpj (md5 858d4e302eea80cb7d8cddd8666bcd2c)

## v1.4: the player draws a GDevelop scene (Dec 10)

The player no longer shows a test cube. It reads the scene the exporter
writes and draws it. The phone report that the GL fallback works is the base
for this step.

- `MainActivity` reads `assets/game/scene.json` and passes the text to Rust in
  `nativeInit(filesDir, backends, sceneJson)`. The scene stays small, so no
  asset loader is needed for it.
- The player draws: 3D Box objects (size, color, position, Z rotation) and 3D
  Model objects (`.glb` by Bevy glTF), plus the camera (position, target, fov,
  near, far) and lights/ambient colour from the file. A missing or broken
  scene file shows a message on screen and writes `bevy-crash.txt`.
- `tools/gdevelop-to-bevy.mjs` converts a `.gdevelop`/`game.json` to
  `scene.json` + `models/*.glb`. It reads the scene the user picks, the world
  scale (`renderer3DWorldScale`), the layer 3D camera settings and the
  instance position/size/angle. Objects it cannot draw yet are listed.
- `demo/bevy-demo.gdevelop` is a small box scene used to test the chain.
- Still missing: events. The scene shows, but nothing moves on its own, and
  textures on box faces are replaced by the box tint.
- Only `arm64-v8a` and `armeabi-v7a` are built; the APK is not an export yet.

Version `versionCode 5`, `versionName "1.4"`. Built for both ABIs, both flavors
signed with the shared test key. The APK holds `assets/game/scene.json`, the
demo scene (4 boxes, camera, sun, ambient). Not run here: no phone or emulator
in this workspace.

Uploads:
- Vulkan then GL: https://gofile.io/d/Yk6nPtvk (md5 `433f0d2d65b31f6d6ac9273aed27e11d`)
- GL only: https://gofile.io/d/FsdQHblz (md5 `3daedea5fc03cfafd6efdd1367d806bf`)

Next: send your `.gdevelop` file and I convert your scene with
`tools/gdevelop-to-bevy.mjs`, or I start the events step.

## v1.3: fix the Vulkan descriptor pool panic (Dec 10)

The v1.2 test passed the winit fix (no more `RecreationAttempt`), but Vulkan
still crashed:

```
panicked at wgpu-hal-30.0.2/src/vulkan/descriptor.rs:208:55:
internal error: entered unreachable code
```

Line 208 is `Err(vk::Result::ERROR_FRAGMENTED_POOL) => unreachable!()` inside
`DescriptorAllocator::alloc`. Upstream wgpu-hal expects that error never to
happen. Some phone drivers (the MediaTek Vulkan driver on the Xiaomi 23106RN0DA,
Android 15, Vulkan 1.3.0) return it for a pool that still has room, and the
`unreachable!()` kills the game.

Changes:
- Vendored `wgpu-hal` 30.0.2 into `rust-bevy/player/vendor/wgpu-hal` and patched
  `DescriptorAllocator::alloc`: on `VK_ERROR_OUT_OF_POOL_MEMORY` or
  `VK_ERROR_FRAGMENTED_POOL` the pool is marked as full, a new pool is opened and
  the allocation is retried (up to 4 times). After that the call returns
  `DeviceError::OutOfMemory` instead of panicking.
- `Cargo.toml`: `[patch.crates-io] wgpu-hal = { path = "vendor/wgpu-hal" }`.
- Version `versionCode 4`, `versionName "1.3"` (`1.3-gl` for the GL-only flavor).

Runtime not verified here: there is no Android phone or emulator in this
workspace. The GL fallback of v1.2 does work on the test phone.
Uploads:
- Vulkan+GL: https://gofile.io/d/xy5BCuYA (md5 9efddacc16b3bccd1fb50bf2a5f69f7e)
- GL only: https://gofile.io/d/mjTHxQOT (md5 5a7e7e4854ba2c03c58fd063c241c5da)

Also changed: after a failed start the app now stays on OpenGL until the user
taps the overlay. Before, it went back to Vulkan on its own after 25 good
seconds, so every new start crashed again on that phone.

The build log shows `Compiling wgpu-hal v30.0.2 (.../player/vendor/wgpu-hal)`, so
the patched code is the one that went into the APKs.

## v1.5: export from the editor (Dec 10)

The export is now a button in the editor, not a script. Share > Publish >
Android > "Rust + Bevy (3D)" > "Package Android (Rust) project" gives a ZIP
with the game and an Android project that already holds the compiled engine.

New files:

- `newIDE/app/src/ExportAndShare/BevyExport/BevySceneBuilder.js`: reads the
  project (`serializeToJSObject`), writes the `scene.json` the player reads
  and lists the models of the scene. Same rules as
  `rust-bevy/tools/gdevelop-to-bevy.mjs` (boxes, models, camera, ambient).
- `newIDE/app/src/ExportAndShare/BrowserExporters/BrowserBevyExport.js`:
  the export steps. Fetches the project files and the engine from the editor
  itself, adds the scene and the models, then makes the ZIP with the existing
  `archiveFiles`.
- `newIDE/app/src/ExportAndShare/GenericExporters/BevyExport.js`: title, text,
  checkbox and the download button.
- `newIDE/app/public/bevy-template/`: the Android project files (Gradle build,
  manifest, `MainActivity.java`, theme, `build-apk.sh`, README). Placeholders
  `__GAME_NAME__`, `__GAME_SLUG__`, `__PACKAGE_ID__`, `__ORIENTATION__`,
  `__ABI_FILTERS__`, `__VERSION_NAME__`, `__ENGINE_VERSION__`.
- `newIDE/app/public/bevy-libs/{arm64-v8a,armeabi-v7a}/libgdevelop_bevy.so`:
  the engine. 108 MB together, so the editor APK grew to 85 MB.
  `rust-bevy/copy-libs-to-editor.sh` is the way to refresh them after a
  player rebuild.

Changed: `BrowserExporters/index.js`, `ShareDialog/index.js` (new exporter key
`bevyexport`, new sub-section `bevy`) and `ShareDialog/PublishHome.js` (one
more line in the Android menu). The Cordova export is untouched.

ZIP layout (one folder, named after the game):

```
<Game>-android-bevy/
  app/build.gradle, app/src/main/{AndroidManifest.xml,java,res}
  app/src/main/jniLibs/arm64-v8a/libgdevelop_bevy.so   (+ armeabi-v7a if asked)
  app/src/main/assets/game/scene.json
  app/src/main/assets/game/models/*.glb
  build.gradle, settings.gradle, gradle.properties, gradle/libs.versions.toml
  build-apk.sh, README.txt
```

Fixed: the model path written by the converter was `models/x.glb`, but Bevy
reads from the APK `assets` folder, so it is now `game/models/x.glb`.

Checked here (browser, blank project, editor build served on port 3005):

- `npm run build` of the editor is clean.
- The new menu line, the export screen and the checkbox appear.
- "Package Android (Rust) project" makes the ZIP: 12 files, `scene.json`,
  `applicationId com.gdevelop.bevy.<slug>`, label, orientation and ABI list
  filled in.
- The engine download was replaced by a 200 KB stand-in for the test: this
  preview proxy resets a 68 MB fetch ("Connection reset by peer" in the
  server log), while a 68 MB `fetch` of the same URL without a query string
  worked. Not a player problem, but not proven on a phone either.
- The unzipped ZIP with the real `.so` builds:
  `./gradlew assembleDebug` -> BUILD SUCCESSFUL in 16s, `app-debug.apk`
  29,946,417 bytes, `com.gdevelop.bevy.daringjuice`, minSdk 26, holds
  `lib/arm64-v8a/libgdevelop_bevy.so` and `assets/game/scene.json`.

Not checked: the real 68 MB download inside the editor app on a phone, a
project with 3D Model objects (the test project was empty), and the built APK
on a phone. The ZIP has no Gradle wrapper, so the user needs Android Studio or
Gradle 8.x.

Editor APK rebuilt (same web app, plus the engine and templates):
https://gofile.io/d/rtPEPhNH (85 MB, md5 `ab5b17ad6078da074a9b8c2e7a7d106b`)

## v1.6: events, options, compiled and source ZIPs (Dec 11)

Events are now exported and run, so the game moves.

Player (`rust-bevy/player/src`), split in modules:
- `game.rs`: objects, GDevelop variables (number/text), timers, camera,
  world scale (project units <-> Bevy units).
- `expr.rs`: small evaluator for the GDevelop expressions of events
  (numbers, `+ - * / %`, `Variable`, `GlobalVariable`, `Player.X()`, `.Y()`,
  `.Z()`, `.Angle()`, `.Width()`, `.ScaleX()`, `TimeDelta`,
  `TimeFromStart`, `MouseX/Y`, `TouchX/Y`, `Random`, `RandomFloatInRange`,
  `floor`, `abs`, `min`, `max`...).
- `events.rs`: event tree (conditions -> actions -> sub-events), simple
  object picking, "trigger once" per event.
- `audio.rs`: Oboe output (Android 5+, API 16+). Sounds are decoded once
  (WAV and OGG with `lewton`), mixed at 44100 Hz, with looping, volume and
  pitch. MP3 is not decoded.
- `lib.rs`: scene, Bevy systems (run events, apply transforms, apply camera),
  keyboard/touch input, spawn of created objects.

Supported conditions: Always, At the beginning of the scene, Trigger once,
Compare two numbers/texts, scene timer, key pressed / just pressed /
released, mouse button pressed/released (a touch is the left button), scene
number/text variable, object number variable, object X/Y/Z, angle,
visibility.
Supported actions: X/Y/Z position (set/add/sub/mul/div), angle, rotate,
rotation X/Y, scale X/Y/Z, create an object, delete, hide, show, camera
center X/Y/Z, camera rotation X/Y, scene number/text variable, object number
variable, play a sound, reset a timer.
Skipped and listed: Else, Repeat, While, For each, unknown extensions.

Sound files are copied by `MainActivity` from the APK assets to the files
folder of the app, because Rust reads them with `std::fs`.

Exporter:
- `BevySceneBuilder.js` also writes `templates` (for Create), `sounds`,
  `events` and `worldScale`.
- `BrowserBevyExport.js` has these options: 32-bit engine, Rust source ZIP,
  hardware acceleration, fullscreen. It can make two ZIPs in one export:
  the compiled project and `<game>-android-bevy-source.zip` (same project
  with `rust/` instead of the `.so`).
- `public/bevy-source/` holds the engine source and `build-rust.sh`;
  `copy-libs-to-editor.sh` refreshes both the libs and the source.
- Template: `android:hardwareAccelerated="__HARDWARE_ACCELERATED__"`,
  `BuildConfig.FULLSCREEN` (Java sets fullscreen only when asked),
  `MainActivity` copies `assets/game` to the files folder.
- `java.nio.file` use removed from `MainActivity` (it needs API 26); reading
  the crash file works on Android 5+.

Checked:
- `cargo ndk -t arm64-v8a -P 21 check` and `cargo ndk ... build --release`
  for both ABIs: OK. The new `.so` exports `ANativeActivity_onCreate` and
  `Java_com_gdevelop_bevy_MainActivity_nativeInit`.
- `npm run build` of the editor: OK, bundle contains the new options.
- BevySceneBuilder test with a fixture project (box, model, 2 keys event,
  timer + Create + PlaySound, variable, trigger once, group, 3D camera,
  unknown collision): the JSON has the expected conditions/actions,
  templates, sounds and the skipped list.
- The template with a scene that has events, the new `.so` and the replaced
  placeholders builds: `./gradlew :app:assembleDebug` BUILD SUCCESSFUL,
  `app-debug.apk` 29,632,020 bytes.
- Editor APK rebuilt (87,830,121 bytes, same certificate).

Not checked: the export screens and the two downloads in a browser (the
preview browser blocked localhost this round, and the port 3005 host asked
for a sign-in link), and nothing ran on a phone. So the event runtime, the
sound playback and the whole ZIP on a phone are not proven yet.

Editor APK: https://gofile.io/d/S1vECyEF
(md5 7423aab1a364d1f4463d502028b1ada9)

## v1.7 - Local OGG conversion and extension behaviors

Sounds:
- `public/bevy-audio/` holds `WasmMediaEncoder.min.js` (wasm-media-encoders
  0.7.0, MIT) and `ogg.wasm` (libvorbis in WebAssembly).
- `BevyExport/BevyAudioConverter.js` loads them with a script tag, decodes each
  sound with the Web Audio API and writes OGG Vorbis. No server, no ffmpeg.
  A sound that cannot be read keeps its file and is listed in the report.
- Export option "Convert the sounds to OGG on this device" (default on).
  `scene.json` sound names are rewritten by `renameSoundsInScene`.
- Checked: `work/ogg-encoder-test.js` encodes a 1 s sine (OGG, 6763 bytes) and
  `lewton` (the decoder of the player) reads it back: 2 channels, 44100 Hz,
  44608 frames.

Extensions:
- `BevyExport/BevyExtensionSupport.js` maps GDevelop behavior types to the
  Rust kinds `topDown`, `platformer`, `platform`, `destroyOutside`, and the
  extension instructions to engine conditions/actions. Instruction types are
  matched by their last `::` part, so both
  `PlatformBehavior::IsOnFloor` and
  `PlatformBehavior::PlatformerObjectBehavior::IsOnFloor` work.
- `BevySceneBuilder.js` writes `behaviors` on objects and templates and the
  screen size (`window`) in `scene.json`.
- `rust-bevy/player/src/behaviors.rs` moves the objects every frame:
  top-down (acceleration, deceleration, max speed, diagonals, rotate),
  platformer (gravity, jump, max falling speed, collisions with platform
  objects, the bottom of the screen is the floor when there is no platform),
  destroy outside (camera area, extra border, grace distance).
- `events.rs` adds the conditions Is moving, Is on floor, Is jumping, Can jump,
  object on screen / outside the screen, and the actions Simulate key,
  Set behavior option, Set behavior value.
- Every instruction, expression and object the engine does not run is written
  in `EXPORT-REPORT.txt` in both ZIPs and in short lines under the download
  buttons.

Checked:
- `cargo ndk -t arm64-v8a -P 21 check` and `build --release` for both ABIs: OK
  (4 warnings about unused fields, same as before).
- `npm run build`: compiled with warnings only (existing no-loop-func).
- `work/bevy-extension-test.js`: 13 checks on behavior properties, instruction
  mapping and sound renames: PASS.

Not checked: the export screen with the new checkbox in a browser, a ZIP with
a converted MP3, and the behaviors on a phone.

## v1.8 - Models fitted, file names, engine and Gradle wrapper in both ZIPs

- `BevySceneBuilder.js` reads the bounds of every `.glb` (glTF POSITION
  accessors) and writes `modelSize` and `modelCenter` in `scene.json`. The
  player stretches each model to its object size and centers it, like GDevelop.
- `lib.rs` (`model_scale`, `object_transform`) and `game.rs`
  (`Instance::transform`) apply that scale and the center offset. `worldScale`
  is read again (the Rust field had the wrong name).
- File names now come from the resource name: `Tractor_Shovel.glb`, not
  `Tractor_Shovel.glb.glb`; `swish.wav`, not `swish.wav.ogg`. The OGG
  conversion therefore sees imported MP3 files and converts them.
- Both ZIPs include the compiled engine (`jniLibs/*.so`) and the Gradle 8.6
  wrapper (`gradlew`, `gradlew.bat`, `gradle/wrapper/*`), so the source ZIP
  builds an APK as it is. `build-apk.sh` runs `sh ./gradlew assembleDebug`.
- `EXPORT-REPORT.txt` has a "Features not exported" section for sky layer
  effects and model animations, and only extensions with support are listed
  under "Extensions the export runs".

Checked:
- `cargo ndk ... build --release` for arm64-v8a and armeabi-v7a: OK.
- `npm run build`: OK.
- `work/bevy-scene-test.cjs`: 18 checks (model size/center, file name, sky and
  animation listing): PASS.
- Export of "Sky and Animation Test" (4 models, skybox, 24 animation clips):
  names correct, `modelSize`/`modelCenter` in `scene.json`, both ZIPs contain
  the `.so` files and the wrapper.
- `sh build-apk.sh` in the compiled ZIP and in the source ZIP, with no Gradle
  on the PATH: BUILD SUCCESSFUL, `minSdkVersion 21`, `arm64-v8a` and
  `armeabi-v7a`.

Not checked: the game on a phone, so the new model scale and center were not
seen on a screen.
