#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
echo "==> Building rart-showcase-dsp for wasm32-unknown-unknown (--release)..."
cargo build \
  --manifest-path "$ROOT/wasm-dsp/Cargo.toml" \
  --target wasm32-unknown-unknown \
  --release

cp "$ROOT/wasm-dsp/target/wasm32-unknown-unknown/release/rart_showcase_dsp.wasm" \
   "$ROOT/web/wasm/rart_showcase_dsp.wasm"

ls -lh "$ROOT/web/wasm/rart_showcase_dsp.wasm"
echo "==> Done! Serve $ROOT/web with: python3 -m http.server 8080 --directory \"$ROOT/web\""
