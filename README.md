# RART Showcase (WebAssembly 3D Spatial Audio Walkthrough)

**Live Demo:** [https://tk166.github.io/rart-showcase/](https://tk166.github.io/rart-showcase/)

Browser-based real-time 3D spatial audio showcase of the **BRAS CR4 Concert Hall Auditorium** powered by our pure-Rust **`rart-core` + `rart-spatial`** DSP engine compiled to **`wasm32-unknown-unknown --release`** and running off the main thread in a WebAudio **`AudioWorkletProcessor`**.

## Key Features

- **Zero-Dependency Pure WASM Release DSP (`631 KB`, Simplified Version)**: Runs `RenderProfile::wasm_optimized()` with a **Sub-LF Woodworth ITD Fast Path**, a **First-Order Ambisonics (FOA) Shared Early Reflection Bus** (`1.91×` speedup over per-reflection HRIR, `ΔE = 0.36 dB`), and an **off-thread Web Worker** computing 1st-order geometric early reflections for glitch-free WASD walking (`< 20 µs` AudioWorklet hot-swap). Requires zero `SharedArrayBuffer` or custom HTTP headers (100% static GitHub Pages compatible).
- **Pre-Entry Loading & Readiness Gate**:
  - Detailed per-asset streaming download progress bar (WASM DSP, CR4 `.sabundle`, SADIE II HRTF, JBL measured directivity, CC0 PBR textures & wall murals, lossless FLAC audio tracks);
  - Visual `WASD` + `Arrow Keys` / Mouse-drag controls guide;
  - Live **single-core WASM DSP benchmark** running 80 continuous-rotation blocks of the 4-source CR4 VTX Line Array (`48 kHz / 128 samples`, `2,667 µs` budget) with clear CPU load & headroom report;
  - Automatic **Firefox `AudioWorklet` compatibility notice**;
  - Prominent bottom-right **START** button unlocking browser WebAudio and entering the 3D hall.
- **Interactive Concert Hall & Loudspeaker Comparison**:
  - Exact 5,136-triangle BRAS CR4 geometry with real 3D mesh capsule collision, wall sliding, and full 2nd-floor balcony stair climbing, rendered with CC0 Poly Haven PBR textures, seamless terrazzo floor, and architectural wall typography murals;
  - Live switching between **JBL VTX A8×6 + B18×2 Line Array** (LR4 crossover, Cardioid/Standard sub, live trim height, HF air PEQ), **JBL 4367**, **JBL L100 Classic MKII** (with Quadrex grilles), and **Omni Sphere** with real power/sensitivity preamp calibration;
  - Native WebAudio decoding of bundled royalty-free lossless FLAC tracks (*Beethoven Op.18 No.6 String Quartet* & *Protofunk*);
  - Bilingual **`EN | 中文`** UI (defaults to English).

## Quick Local Preview

```bash
# Serve the static web/ directory (required for WebAudio AudioWorklet & fetch)
python3 -m http.server 8080 --directory web
# Open http://localhost:8080 in Chrome, Edge, or Safari
```

## Rebuild WASM Release Binary

```bash
rustup target add wasm32-unknown-unknown
./build.sh
```

## Deploy to GitHub Pages

Includes [.github/workflows/pages.yml](.github/workflows/pages.yml) to publish the static `web/` directory automatically on every push to `main`. In repository **Settings → Pages**, set **Source** to **GitHub Actions**. Zero build step or server headers required.

## License

Code licensed under **GNU GPL-3.0-or-later**. See [LICENSE](LICENSE) and [web/assets/ATTRIBUTION.md](web/assets/ATTRIBUTION.md).
