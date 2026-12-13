OGG encoder used by the Rust + Bevy export
==========================================

WasmMediaEncoder.min.js  (wasm-media-encoders 0.7.0, MIT, see LICENSE.txt)
ogg.wasm                 (libvorbis compiled to WebAssembly, from the same package)

The editor loads these two files from this folder when it exports a game and
"Convert the sounds to OGG" is checked. They run in the browser: no server, no
network, no ffmpeg install is needed.

The encoder takes the PCM samples decoded by the Web Audio API and writes an OGG
Vorbis file. `lewton` in the Rust player reads OGG Vorbis.
