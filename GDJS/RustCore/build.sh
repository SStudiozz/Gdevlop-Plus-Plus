#!/usr/bin/env bash
# Build the Rust/WASM core and inline it into the GDJS runtime.
#
# The runtime files are transpiled one by one by esbuild (no bundling) and
# loaded as separate <script> tags, so the WASM module cannot live in its own
# file: it is embedded as base64 in `Runtime/polygon.ts`, which is already part
# of the HTML5/Android/Electron exports.
#
# Requires a rustup toolchain with the wasm32-unknown-unknown target:
#   rustup target add wasm32-unknown-unknown
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo not found. Install Rust first (https://rustup.rs)." >&2
  exit 1
fi

cargo build --release --target wasm32-unknown-unknown
node embed-core.js
