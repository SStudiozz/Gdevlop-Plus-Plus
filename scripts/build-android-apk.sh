#!/usr/bin/env bash
#
# Build the Android APK of the modified GDevelop editor.
#
# The application is the web version of the editor (newIDE/app) packaged in an
# Android WebView, served from a virtual HTTPS origin so that IndexedDB works
# (project storage, templates).
#
# Requirements:
#   - Java 17 (JAVA_HOME)
#   - Android SDK with build-tools (34.x) and platforms;android-34 (ANDROID_HOME)
#   - Node.js + npm (to build the editor)
#
# Usage:  scripts/build-android-apk.sh [--skip-web-build]
set -euo pipefail

GDEVELOP_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WEB_APP_DIR="$GDEVELOP_ROOT/newIDE/app"
ANDROID_DIR="$GDEVELOP_ROOT/android-app"
JAVA_HOME="${JAVA_HOME:?JAVA_HOME must be set to a JDK 17}"
ANDROID_HOME="${ANDROID_HOME:?ANDROID_HOME must be set to the Android SDK}"
BUILD_TOOLS_VERSION="${BUILD_TOOLS_VERSION:-34.0.0}"
ANDROID_PLATFORM="${ANDROID_PLATFORM:-android-34}"
MIN_SDK="${MIN_SDK:-24}"
TARGET_SDK="${TARGET_SDK:-34}"
OUTPUT_DIR="${OUTPUT_DIR:-$GDEVELOP_ROOT/android-build}"
APK_NAME="gdevelop-android-mod.apk"

BUILD_TOOLS="$ANDROID_HOME/build-tools/$BUILD_TOOLS_VERSION"
ANDROID_JAR="$ANDROID_HOME/platforms/$ANDROID_PLATFORM/android.jar"

if [ ! -d "$BUILD_TOOLS" ]; then
  echo "Android build-tools not found at $BUILD_TOOLS" >&2
  exit 1
fi
if [ ! -f "$ANDROID_JAR" ]; then
  echo "Android platform not found at $ANDROID_JAR" >&2
  exit 1
fi

if [ "${1:-}" != "--skip-web-build" ]; then
  echo "== Building the editor (web) =="
  (cd "$WEB_APP_DIR" && npm run build)
fi

if [ ! -f "$WEB_APP_DIR/build/index.html" ]; then
  echo "The editor build is missing ($WEB_APP_DIR/build/index.html)" >&2
  exit 1
fi

echo "== Adding the game engine (GDJS Runtime) to the application =="
# Previews and exports use the game engine built with the editor: shipping it
# inside the application makes them work without any connection (the editor
# would otherwise download it from resources.gdevelop-app.com).
(cd "$WEB_APP_DIR" && node scripts/copy-GDJS-Runtime-to-build.js)

echo "== Packaging the editor in the Android application =="
# The compiled editor is staged in the build directory (never committed):
# only the Android sources and resources live in android-app/.
ASSETS_DIR="$OUTPUT_DIR/assets"
rm -rf "$ASSETS_DIR"
mkdir -p "$ASSETS_DIR"
# Source maps are only useful when debugging in a browser: they are heavy
# (hundreds of megabytes) and not needed by the application.
(cd "$WEB_APP_DIR/build" && find . -type f ! -name '*.map' -print0 | \
  while IFS= read -r -d '' file; do
    mkdir -p "$ASSETS_DIR/$(dirname "$file")"
    cp "$file" "$ASSETS_DIR/$file"
  done)
rm -f "$ASSETS_DIR/CNAME"
# The service worker is kept: the editor uses it to serve game previews
# (projects are exported to its cache before being previewed).

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
mkdir -p "$WORK_DIR/compiled" "$WORK_DIR/java" "$WORK_DIR/classes" "$WORK_DIR/dex"

echo "== Compiling resources =="
"$BUILD_TOOLS/aapt2" compile \
  --dir "$ANDROID_DIR/res" \
  -o "$WORK_DIR/compiled/resources.zip"

echo "== Linking resources and manifest =="
"$BUILD_TOOLS/aapt2" link \
  -o "$WORK_DIR/base.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$ANDROID_DIR/AndroidManifest.xml" \
  --java "$WORK_DIR/java" \
  --min-sdk-version "$MIN_SDK" \
  --target-sdk-version "$TARGET_SDK" \
  --version-code 1 \
  --version-name 1.0.0 \
  --auto-add-overlay \
  -R "$WORK_DIR/compiled/resources.zip" \
  -A "$ASSETS_DIR"

echo "== Compiling Java sources =="
find "$ANDROID_DIR/src" "$WORK_DIR/java" -name '*.java' > "$WORK_DIR/sources.txt"
"$JAVA_HOME/bin/javac" \
  -source 8 -target 8 \
  -classpath "$ANDROID_JAR" \
  -d "$WORK_DIR/classes" \
  @"$WORK_DIR/sources.txt" 2>&1 | grep -v "bootstrap class path\|source value 8\|target value 8\|deprecat" || true

if [ ! -d "$WORK_DIR/classes/org" ]; then
  echo "Java compilation failed." >&2
  exit 1
fi

echo "== Converting to DEX =="
find "$WORK_DIR/classes" -name '*.class' > "$WORK_DIR/classes.txt"
"$BUILD_TOOLS/d8" \
  --lib "$ANDROID_JAR" \
  --min-api "$MIN_SDK" \
  --output "$WORK_DIR/dex" \
  @"$WORK_DIR/classes.txt"

echo "== Adding the DEX file to the APK =="
cp "$WORK_DIR/base.apk" "$WORK_DIR/unsigned.apk"
(cd "$WORK_DIR/dex" && zip -q "$WORK_DIR/unsigned.apk" classes.dex)

echo "== Aligning and signing =="
mkdir -p "$OUTPUT_DIR"
KEYSTORE="$OUTPUT_DIR/debug.keystore"
if [ ! -f "$KEYSTORE" ]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass android -keypass android \
    -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=GDevelop community build,OU=Developer,O=GDevelop community build,L=Unknown,ST=Unknown,C=FR" >/dev/null 2>&1
fi

"$BUILD_TOOLS/zipalign" -f -p 4 "$WORK_DIR/unsigned.apk" "$WORK_DIR/aligned.apk"
"$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --ks-key-alias androiddebugkey \
  --out "$OUTPUT_DIR/$APK_NAME" \
  "$WORK_DIR/aligned.apk"

"$BUILD_TOOLS/apksigner" verify --print-certs "$OUTPUT_DIR/$APK_NAME"

echo
echo "APK built: $OUTPUT_DIR/$APK_NAME"
ls -lh "$OUTPUT_DIR/$APK_NAME"
