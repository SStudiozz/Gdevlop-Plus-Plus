#!/bin/sh
# Builds the debug APK of this game. The Gradle wrapper is in this folder, so
# a separate Gradle install is not needed: only the Android SDK and a JDK 17.
set -e
cd "$(dirname "$0")"
if [ -n "$JAVA_HOME" ]; then
  echo "Java: $JAVA_HOME"
else
  echo "Warning: JAVA_HOME is not set. Gradle needs a JDK 17." >&2
fi
if [ -z "$ANDROID_HOME" ] && [ -n "$ANDROID_SDK_ROOT" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
  export ANDROID_HOME
fi
if [ -f ./gradlew ]; then
  # `sh` is used because the executable bit can be lost when a ZIP is unpacked.
  sh ./gradlew assembleDebug
else
  gradle assembleDebug
fi
echo
echo "APK: app/build/outputs/apk/debug/app-debug.apk"
