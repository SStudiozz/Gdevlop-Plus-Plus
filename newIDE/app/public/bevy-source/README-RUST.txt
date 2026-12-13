How to build the engine from this source
========================================

This ZIP has the same Android project as the compiled one, with the Rust
source of the engine in the rust/ folder. It also holds the compiled engine
(app/src/main/jniLibs/) and the Gradle wrapper, so it builds an APK as it is:

     sh build-apk.sh

Build the engine only when you change the Rust code.

What you need
-------------

1. Rust: https://rustup.rs
2. The Android targets:

     rustup target add aarch64-linux-android armv7-linux-androideabi

3. cargo-ndk:

     cargo install cargo-ndk

4. The Android NDK (installed with Android Studio). Set ANDROID_NDK_HOME to
   its folder.

Build
-----

1. Build the APK with the engine that is already in the ZIP:

     sh build-apk.sh

2. After a change in rust/src, rebuild the engine and then the APK:

     sh rust/build-rust.sh
     sh build-apk.sh

The APK is written to app/build/outputs/apk/debug/app-debug.apk.
The Gradle wrapper (gradlew) is in the ZIP, so no Gradle install is needed.

Change the engine
-----------------

The engine reads assets/game/scene.json and runs the events of the game.
Its code is:

  rust/src/lib.rs     start of the engine, scene, Bevy systems
  rust/src/game.rs    objects, variables, timers, camera
  rust/src/events.rs  the event interpreter
  rust/src/expr.rs    the expression evaluator
  rust/src/audio.rs   sound playback with Oboe (Android 5+)

The prebuilt engine of the other ZIP has one extra patch: a fix for a Vulkan
driver crash on some phones. This source project uses the normal crates.io
version. If a phone crashes on Vulkan with a build from this source, change
BACKENDS in app/build.gradle to '"gl"' to use OpenGL only.
