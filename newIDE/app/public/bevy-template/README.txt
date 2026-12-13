__GAME_NAME__ - Android project (GDevelop Rust + Bevy export)
================================================================

This folder holds the game and an Android project that already contains the
compiled game engine (app/src/main/jniLibs/) and the Gradle wrapper (gradlew).
No Rust, no C++ and no separate Gradle download are needed to build the APK.

What is inside
--------------

  app/src/main/assets/game/scene.json   the scene: camera, lights, objects,
                                        events, sounds and object templates
  app/src/main/assets/game/models/      the 3D models of the scene (glTF .glb)
  app/src/main/assets/game/sounds/      the sounds used by the events
  app/src/main/jniLibs/                 the compiled engine (.so), one per CPU
  app/src/main/java/com/gdevelop/bevy/  the activity that starts the engine
  app/build.gradle                      Android settings: name, version, ABIs

Build the APK
-------------

1. Install the Android SDK and a JDK 17. Set JAVA_HOME and ANDROID_HOME.
2. Open this folder in Android Studio and press Run, or run:

     sh build-apk.sh

   The script uses the included Gradle wrapper, so it downloads Gradle 8.6 by
   itself. A separate Gradle install is not needed.

3. The APK is written to:

     app/build/outputs/apk/debug/app-debug.apk

Install it on the phone with:

     adb install app/build/outputs/apk/debug/app-debug.apk

The APK is signed with the debug key of the build machine. To publish on a
store, use Android Studio > Build > Generate Signed Bundle / APK.

Export options
--------------

The export screen lets you choose:
- the 32-bit engine (armeabi-v7a) in addition to the 64-bit one. Both are
  Android 5+ (API 21).
- hardware acceleration on or off (AndroidManifest.xml).
- fullscreen on or off (BuildConfig.FULLSCREEN).
- a second ZIP with the Rust source of the engine, if you want to change or
  rebuild the engine yourself. It also holds the compiled engine and the
  Gradle wrapper, so it builds an APK as it is. Rebuilding the engine needs
  Rust and the Android NDK.

Graphics
--------

The engine tries Vulkan first. If the phone cannot use Vulkan, or if a start
crashes inside the Vulkan driver, the next start uses OpenGL ES instead. That
fallback stays on until the user taps the overlay on the screen.

If nothing is drawn, the app shows a text overlay with the crash text of the
last run, and writes log.txt / bevy-crash.txt in the app files folder.

What this export supports today
-------------------------------

Objects:
- 3D Box objects: size, tint colour, position, Z rotation.
- 3D Model objects: .glb model, scale, rotations. The model is stretched to
  the width, height and depth of its object, and centered on its position, like
  GDevelop does.
- The 3D camera of the first layer (position, rotation, field of view, near,
  far), the ambient colour, a sun light and the background colour.
- The first scene of the project.

Events (conditions and actions):
- Always, At the beginning of the scene, Trigger once.
- Compare two numbers / two texts.
- Timers: Value of a scene timer, Start (or reset) a timer.
- Keyboard: key pressed, key just pressed, key released.
- Mouse/touch: button pressed, button released (a touch is the left button).
- Variables: scene number/text variable value and changes.
- Objects: X/Y/Z position, angle, visibility; object number variable value
  and changes.
- Actions: change X/Y/Z position, angle, rotate, rotation X/Y, scale X/Y/Z,
  create an object, delete an object, hide/show, camera center X/Y/Z and
  camera rotation X/Y, play a sound (WAV or OGG).

Extensions
----------
- Top-down movement behavior: arrow keys / WASD, acceleration, maximum speed,
  diagonals, turn the object to its direction, simulated keys.
- Platformer behavior: gravity, jump, maximum falling speed, floors and walls
  made of objects with the platform behavior. Without a platform object, the
  bottom of the screen is the floor.
- Platform behavior: the object is a floor or a wall for the platformer.
- Destroy outside behavior: the object is deleted when it leaves the camera.
- Events of these behaviors: Is moving, Is on floor, Is jumping, Can jump,
  Simulate left/right/up/down/jump key, Ignore default controls, Gravity,
  Acceleration, Deceleration, Maximum speed, Maximum falling speed,
  Extra border.

EXPORT-REPORT.txt in this folder lists the objects, instructions and
instructions of extensions that the engine did not export.

Sounds and OGG
--------------

The export screen has "Convert the sounds to OGG on this device". When it is
on, every sound that is not OGG is decoded and written as OGG Vorbis in the
browser: no server, no ffmpeg. The engine plays OGG Vorbis and WAV.

Not supported yet
-----------------

- Custom sky: layer effects (Skybox, HemisphereLight) are not drawn. The
  background is a plain colour.
- Model animations: the models are drawn in their first pose, and animation
  instructions are not run.
- Other event types: Else, Repeat, While, For each, groups of instructions.
- 2D objects (sprites, texts, animations), particles and physics.
- Behaviors other than the four above (tween, physics, draggable, pathfinding,
  anchor...), collisions between objects, object links.
- Textures on the faces of 3D boxes: the box tint is used instead.
- Sounds that the browser cannot decode: they keep their format and the
  engine cannot play them (see EXPORT-REPORT.txt).
- Object picking with several instances is simple: an action changes all the
  instances of the object that the conditions kept.

Use the HTML5 or Cordova export for a game that needs these.

Engine version: __ENGINE_VERSION__
