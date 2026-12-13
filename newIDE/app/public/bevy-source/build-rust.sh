#!/bin/sh
# Builds the Rust engine (libgdevelop_bevy.so) and puts it in the Android app.
#
# Needs:
#   - Rust (https://rustup.rs) and the Android targets:
#       rustup target add aarch64-linux-android armv7-linux-androideabi
#   - cargo-ndk: cargo install cargo-ndk
#   - the Android NDK (ANDROID_NDK_HOME set)
set -e
cd "$(dirname "$0")"

if ! command -v cargo >/dev/null 2>&1; then
  echo "Rust is not installed. See https://rustup.rs" >&2
  exit 1
fi
if ! cargo ndk --version >/dev/null 2>&1; then
  echo "cargo-ndk is not installed. Run: cargo install cargo-ndk" >&2
  exit 1
fi
if [ -z "$ANDROID_NDK_HOME" ] && [ -z "$ANDROID_NDK_ROOT" ]; then
  echo "ANDROID_NDK_HOME is not set. Install the NDK with Android Studio." >&2
  exit 1
fi

# Android 5+ (API 21). Both CPU types are built: 64-bit phones use arm64-v8a.
cargo ndk -t arm64-v8a -t armeabi-v7a -P 21 \
  -o ../app/src/main/jniLibs build --release

echo
echo "Engine built:"
ls -l ../app/src/main/jniLibs/*/libgdevelop_bevy.so
echo "Now run ./build-apk.sh"
