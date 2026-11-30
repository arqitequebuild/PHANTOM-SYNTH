# PHANTOM-SYNTH

A single-page, zero-dependency dark-mode studio for the **Kiroween 2026** Frankenstein track. It fuses two engines into one unified browser application, deployable to GitHub Pages or Cloudflare Pages with no build step.

---

## Frankenstein Dual-Engine Architecture

PHANTOM-SYNTH is built around two engines that communicate through a single shared `AnalyserNode` reference and a lightweight transient-event callback system wired together by the top-level `app.js` module.

### Engine 1 — Dark-Trap Audio Engine (`audio-engine.js`)

A procedural synthesiser built exclusively on the native **Web Audio API**. Responsibilities:

- Constructs the signal chain: `OscillatorNode → GainNode (voice mix) → BiquadFilterNode (lowpass, 800 Hz) → WaveShaperNode (tanh distortion) → DelayNode (stereo delay) → AnalyserNode → AudioContext.destination`
- Runs an **8-step sequencer** on `AudioContext.currentTime` scheduling (sample-accurate, no `setInterval` drift) with configurable BPM (70–150) and two musical scales (Phrygian Dominant, Minor Pentatonic, root E2)
- Provides two **drone/pad voices** with ADSR envelopes routed through the same filter chain
- Accepts local `.mp3` / `.wav` files via `File_Loader`, decodes them with `decodeAudioData`, and mixes them through the same `AnalyserNode` so visuals react to both procedural and file audio simultaneously
- Runs a **Transient Detector** each animation frame: samples low-frequency energy bins (20–200 Hz), maintains a 30-frame rolling average, and fires `onTransient(magnitude)` callbacks when energy exceeds `rollingAverage × 1.4`

### Engine 2 — Cryptic Reel Studio (`canvas-stage.js`)

An HTML5 Canvas compositing pipeline. Responsibilities:

- Renders a **real-time FFT frequency bar chart** (Metallic Gold on Obsidian) on a dedicated canvas element, updated every `requestAnimationFrame`
- Renders a **real-time radial oscilloscope** (time-domain samples mapped to polar coordinates, Metallic Gold stroke with glow) on a second canvas element
- Maintains a **1080×1920 (9:16) Reel canvas** at full logical resolution with CSS scaling to fit the viewport, compositing four layers: Obsidian background → waveform framing decoration → lyric typography → bass-reactive glow/glitch overlay
- Accepts multi-line lyric or manifesto text (up to 500 characters) with three typography presets: **Centred Stack**, **Left Manifest**, **Full Bleed**
- On transient events: increases `shadowBlur` proportional to magnitude and applies a horizontal glitch shift (≤ ±12 px) for 1–3 frames
- Exports the Reel as a **PNG still** (`toDataURL`) or **WebM video clip** (`captureStream` + `MediaRecorder`, 5/10/15 s)

### Inter-Engine Communication

```
app.js
  ├── AudioEngine.getAnalyserNode()  ──►  CanvasStage.init(analyserNode, ...)
  └── AudioEngine.onTransient(cb)    ──►  CanvasStage._drawLyricOverlay()
```

`CanvasStage` holds no direct reference to `AudioEngine`. All wiring lives in `app.js`.

---

## File Structure

```
kiroween-build/
├── index.html          # Single HTML page — layout, control panels, canvas elements
├── styles.css          # Design system — Obsidian/Charcoal/Titanium Silver/Metallic Gold
├── audio-engine.js     # AudioEngine class — synthesis, sequencer, file loader, transient detector
├── canvas-stage.js     # CanvasStage class + Exporter — FFT, oscilloscope, reel, PNG/WebM export
├── app.js              # Orchestration — wires AudioEngine and CanvasStage on DOMContentLoaded
├── README.md           # This file
└── LICENSE             # MIT License
```

No bundler, no framework, no CDN script tags. The application runs directly from these static files.

The test harness (`vitest`, `fast-check`) is a dev-only concern and lives in `package.json` / `vitest.config.js`. It has no effect on the deployed application.

---

## Colour Palette

| Name | Hex | Usage |
|---|---|---|
| Obsidian | `#000000` | Full-page background |
| Charcoal | `#111111` | Panel and control surfaces |
| Titanium Silver | `#D4D4D8` | Default body text |
| Metallic Gold | `#D4AF37` | Accents, active states, visualiser bars |

---

## Deployment

### GitHub Pages

1. Push all files to the root of a GitHub repository (or a `/docs` folder if you prefer).
2. In the repository **Settings → Pages**, set the source to the branch and folder containing `index.html`.
3. GitHub Pages will serve the files at `https://<user>.github.io/<repo>/`.
4. No build command. No `package.json` scripts required for deployment.

### Cloudflare Pages

1. Connect your GitHub or GitLab repository to a new Cloudflare Pages project.
2. Set the **build command** to _(empty / none)_ and the **output directory** to `/` (or whichever folder contains `index.html`).
3. Deploy. Cloudflare Pages will serve the static files from its global CDN.

### Local Development

Open `index.html` directly in a browser or use any static file server:

```bash
# Node (no install required in Node 18+)
npx serve .

# Python
python -m http.server 8080
```

> **Note:** Some browsers restrict `AudioContext` and `MediaRecorder` on `file://` URLs. Use a local server for full functionality.

---

## Running Tests

The test harness requires Node.js (≥ 18) and uses **Vitest** + **fast-check**.

```bash
npm install          # install devDependencies (vitest, fast-check)
npm test             # run all tests once
npm run test:watch   # watch mode
```

Tests run in a `jsdom` environment. Browser-only APIs (`toDataURL`, `createImageBitmap`, `MediaRecorder`) are either mocked or tested separately in a Playwright harness.

---

## License

MIT © 2026 Kiroween — see [LICENSE](./LICENSE).
