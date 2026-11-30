# PHANTOM-SYNTH

A zero-build, dark-mode browser audio engine and `9:16` reel studio combining procedural Web Audio synthesis, live frequency/oscilloscope visualizers, manifesto typography overlays, and PNG/WebM export.

---

## Dual-Engine Architecture

PHANTOM-SYNTH pairs an audio engine with a canvas compositing stage through a shared `AnalyserNode` and transient event callbacks wired together in `app.js`.

### 1. Audio Engine (`audio-engine.js`)

Built on the native **Web Audio API** with zero external runtime dependencies:

- **Synth Chain:** Routes procedural voices through `voiceMixGain → lowpassFilter (2400 Hz) → waveshaper (soft tanh drive) → delay (dry/wet) → analyser → destination`
- **8-Step Sequencer:** Schedules steps using `AudioContext.currentTime` look-ahead timing with adjustable BPM (`70–150`) and scale selection (`Phrygian Dominant` and `Minor Pentatonic` rooted at `E2`)
- **Drone Pads:** Two sustained `E2` and `B2` voices with smooth attack and release envelopes
- **Clean File Playback Bus:** Decodes `.mp3` and `.wav` files via `decodeAudioData` and routes playback through `_cleanFileGain` directly into the shared `AnalyserNode` and speakers so loaded tracks play cleanly without synth filtering or saturation while still driving visuals and transient detection
- **Bass Transient Detector:** Samples low-frequency bins (`20–200 Hz`) each frame against a 30-frame rolling average and emits transient callbacks when energy exceeds the threshold (`1.4×`)

### 2. Reel & Visualizer Stage (`canvas-stage.js`)

Built on HTML5 `<canvas>` in a dark obsidian and metallic gold aesthetic:

- **FFT Frequency Bars:** Real-time spectrum bar visualizer driven by the shared `AnalyserNode`
- **Radial Oscilloscope:** Circular time-domain waveform display with metallic gold stroke and glow
- **1080×1920 (`9:16`) Reel Canvas:** Renders at full `1080×1920` resolution and scales cleanly in the preview panel, compositing an obsidian backdrop with radial vignette, top/bottom FFT framing bars, and reactive lyric/manifesto overlays
- **Manifesto Typography & Transient FX:** Supports up to 500 characters across three layout presets (**Centred Stack**, **Left Manifest**, **Full Bleed**), increasing glow and applying a brief horizontal glitch/ghost shift (`≤ ±12 px`) on bass transients
- **Exports:** Captures `1080×1920` **PNG** stills (`toDataURL`) and **WebM** clips (`captureStream(30)` + `MediaRecorder` for `5s`, `10s`, or `15s`)

---

## Project Structure

```text
.
├── index.html          # Main markup, typography links, controls, and canvas elements
├── styles.css          # Obsidian, charcoal, titanium silver, and metallic gold theme
├── audio-engine.js     # Web Audio synthesis, sequencer, clean file bus, transient detector
├── canvas-stage.js     # FFT, radial oscilloscope, 9:16 reel renderer, PNG/WebM export
├── app.js              # Application bootstrap and UI event wiring
├── package.json        # Dev test configuration (Vitest / fast-check)
├── vitest.config.js    # Vitest setup
├── README.md           # Project documentation
└── LICENSE             # MIT License
