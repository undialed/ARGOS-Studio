#!/bin/bash
# Builds the installer without the builder's home folder in it. The compiler and the .dmg layout file both
# record full paths, so paths are remapped and the build runs in a neutral folder. Output: release/
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/private/tmp/argos-studio-build
export RUSTFLAGS="--remap-path-prefix=$HOME=/build"
npx tauri build
mkdir -p release
cp "$CARGO_TARGET_DIR"/release/bundle/dmg/*.dmg release/
