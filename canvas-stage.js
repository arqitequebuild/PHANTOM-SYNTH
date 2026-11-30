/**
 * PHANTOM-SYNTH — Canvas Stage
 * Cryptic Lyric / Manifesto & 9:16 Reel Studio
 */

// Design colours
const OBSIDIAN       = '#000000';
const METALLIC_GOLD  = '#D4AF37';
const TITANIUM_SILVER = '#D4D4D8';

export class CanvasStage {
  constructor() {
    // AnalyserNode provided by AudioEngine
    /** @type {AnalyserNode|null} */
    this._analyser = null;

    // Typed arrays for FFT and time-domain data
    /** @type {Uint8Array|null} */
    this._fftData = null;

    /** @type {Uint8Array|null} */
    this._timeDomainData = null;

    // FFT canvas (Requirements 9.x)
    /** @type {HTMLCanvasElement|null} */
    this._fftCanvas = null;

    /** @type {CanvasRenderingContext2D|null} */
    this._fftCtx = null;

    // Oscilloscope canvas (Requirements 10.x)
    /** @type {HTMLCanvasElement|null} */
    this._oscCanvas = null;

    /** @type {CanvasRenderingContext2D|null} */
    this._oscCtx = null;

    // Reel canvas (1080×1920, Requirements 12.x)
    /** @type {HTMLCanvasElement|null} */
    this._reelCanvas = null;

    /** @type {CanvasRenderingContext2D|null} */
    this._reelCtx = null;

    // Transient / glitch state (Requirements 14.x)
    /** @type {number} current transient magnitude; 0 when idle */
    this._transientMagnitude = 0;

    /** @type {number} number of remaining frames with active glitch effect (0–3) */
    this._transientFramesRemaining = 0;

    /** @type {number} horizontal pixel glitch shift (-12 to +12) */
    this._glitchOffsetPx = 0;

    // Lyric / typography state (Requirements 13.x, 14.x)
    /** @type {string} */
    this._lyricText = '';

    /** @type {'centredStack'|'leftManifest'|'fullBleed'} */
    this._typographyPreset = 'centredStack';

    // Render loop
    /** @type {boolean} */
    this._running = false;

    // Optional per-frame hook wired by app.js so the render loop can
    // trigger AudioEngine._detectTransients() without holding a direct
    // reference to AudioEngine (Requirement 18.3).
    /** @type {Function|null} */
    this._onFrameCallback = null;

    // Export state (Requirements 15.x, 16.x)
    /** @type {{ recording: boolean, startTime: number, durationMs: number, chunks: BlobPart[], recorder: MediaRecorder|null }} */
    this._exportState = {
      recording: false,
      startTime: 0,
      durationMs: 0,
      chunks: [],
      recorder: null,
    };

    /** @type {ReturnType<typeof setTimeout>|null} */
    this._exportTimerId = null;

    /** @type {ReturnType<typeof setInterval>|null} */
    this._recordingTimerId = null;
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Initialises CanvasStage with the shared AnalyserNode and registers a
   * transient callback on AudioEngine.
   *
   * Requirements: 9.1, 9.2, 10.1, 11.1
   *
   * @param {AnalyserNode} analyserNode — shared node from AudioEngine
   * @param {(cb: (magnitude: number) => void) => void} onTransientRegister
   *   — AudioEngine.onTransient, called here to subscribe to bass transients
   */
  init(analyserNode, onTransientRegister) {
    // Store the AnalyserNode reference
    this._analyser = analyserNode;

    // Allocate typed arrays sized to the analyser's output buffers
    // frequencyBinCount is fftSize/2, which will be ≥ 1024 when fftSize ≥ 2048
    this._fftData        = new Uint8Array(analyserNode.frequencyBinCount);
    this._timeDomainData = new Uint8Array(analyserNode.fftSize);

    // Acquire canvas elements and their 2D contexts
    this._fftCanvas = document.getElementById('fft-canvas');
    this._fftCtx    = this._fftCanvas.getContext('2d');

    this._oscCanvas = document.getElementById('osc-canvas');
    this._oscCtx    = this._oscCanvas.getContext('2d');

    // Requirements 12.1, 12.2 — fixed 1080×1920 logical resolution; CSS handles scaling
    this._reelCanvas = document.getElementById('reel-canvas');
    if (this._reelCanvas) {
      this._reelCtx = this._reelCanvas.getContext('2d');
      this._reelCanvas.width  = 1080;
      this._reelCanvas.height = 1920;
    }

    // Lyric / typography initial state (Requirements 13.x, 14.x)
    this._lyricText         = '';
    this._typographyPreset  = 'centredStack';

    // Initialise transient / glitch state
    this._transientMagnitude         = 0;
    this._transientFramesRemaining   = 0;
    this._glitchOffsetPx             = 0;

    // Subscribe to bass transient events from AudioEngine
    onTransientRegister((magnitude) => {
      this._transientMagnitude       = magnitude;
      // 1–3 frames of glitch effect (randomised per transient)
      this._transientFramesRemaining = Math.floor(Math.random() * 3) + 1;
      // Horizontal glitch shift: uniform random in [-12, +12] px, explicitly clamped
      // Requirement 14.2 — absolute value must not exceed 12 px
      this._glitchOffsetPx = Math.max(-12, Math.min(12, Math.random() * 24 - 12));
    });
  }

  // ---------------------------------------------------------------------------
  // Render loop
  // ---------------------------------------------------------------------------

  /**
   * Starts the requestAnimationFrame render loop.
   * Requirements: 9.1, 10.1
   */
  startRenderLoop() {
    this._running = true;

    const loop = () => {
      if (!this._running) return;
      this._renderVisualizers();
      requestAnimationFrame(loop);
    };

    requestAnimationFrame(loop);
  }

  /**
   * Stops the render loop.
   */
  stopRenderLoop() {
    this._running = false;
  }

  /**
   * Registers an optional per-frame hook (called once per rAF tick before
   * drawing). app.js wires AudioEngine._detectTransients here so that
   * CanvasStage drives the transient poll without holding a direct AudioEngine
   * reference.
   * @param {Function} fn
   */
  setFrameCallback(fn) {
    this._onFrameCallback = fn;
  }

  /**
   * Core per-frame work: read analyser data, advance transient state, draw.
   * Requirements: 9.1, 10.1, 11.1
   */
  _renderVisualizers() {
    // Let app.js run transient detection (AudioEngine._detectTransients) each frame
    if (this._onFrameCallback) {
      this._onFrameCallback();
    }

    // Read the latest audio analysis data from the AnalyserNode
    if (this._analyser) {
      this._analyser.getByteFrequencyData(this._fftData);
      this._analyser.getByteTimeDomainData(this._timeDomainData);
    }

    // Advance glitch/transient state
    if (this._transientFramesRemaining > 0) {
      this._transientFramesRemaining--;
      if (this._transientFramesRemaining === 0) {
        this._transientMagnitude = 0;
        this._glitchOffsetPx     = 0;
      }
    }

    // Render both visualiser canvases
    this._drawFFTBars();
    this._drawRadialOscilloscope();

    // Render the 9:16 Reel canvas (Requirements 12.1, 12.3, 17.2)
    const reelState = {
      fftData:                  this._fftData,
      timeDomainData:           this._timeDomainData,
      lyricText:                this._lyricText,
      typographyPreset:         this._typographyPreset,
      transientMagnitude:       this._transientMagnitude,
      transientFramesRemaining: this._transientFramesRemaining,
      glitchOffsetPx:           this._glitchOffsetPx,
    };
    this.renderFrame(reelState);
  }

  // ---------------------------------------------------------------------------
  // Drawing helpers
  // ---------------------------------------------------------------------------

  /**
   * Fills a canvas with the Obsidian background colour.
   * @param {CanvasRenderingContext2D} ctx
   * @param {HTMLCanvasElement} canvas
   */
  _drawBackground(ctx, canvas) {
    ctx.fillStyle = OBSIDIAN;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  /**
   * Renders the FFT frequency bar chart on the FFT canvas.
   * Requirements: 9.1, 9.2, 9.3, 9.4
   *
   * - Uses only the first half of _fftData (meaningful Nyquist range)
   * - Bars are Metallic Gold on Obsidian
   * - Each bar has a minimum height of 1 px so the canvas shows a flat line
   *   rather than nothing when audio is silent (Requirement 9.4)
   */
  _drawFFTBars() {
    if (!this._fftCtx || !this._fftCanvas) return;

    const ctx    = this._fftCtx;
    const canvas = this._fftCanvas;

    // Clear with Obsidian background
    this._drawBackground(ctx, canvas);

    if (!this._fftData) return;

    // Use only the first half — the second half mirrors the first due to FFT symmetry
    const binCount = Math.floor(this._fftData.length / 2);
    const barWidth = canvas.width / binCount;

    ctx.fillStyle = METALLIC_GOLD;

    for (let i = 0; i < binCount; i++) {
      // Map 0–255 amplitude to canvas height; guarantee ≥ 1 px (flat-line when silent)
      let barHeight = (this._fftData[i] / 255) * canvas.height;
      if (barHeight < 1) barHeight = 1;

      const x = i * barWidth;
      const y = canvas.height - barHeight;

      ctx.fillRect(x, y, barWidth, barHeight);
    }
  }

  /**
   * Renders the radial oscilloscope on the oscilloscope canvas.
   * Requirements: 10.1, 10.2, 10.3
   *
   * - Time-domain samples are mapped to polar coordinates
   * - Stroke and glow are Metallic Gold (shadowColor + shadowBlur)
   * - The circle is centred and scaled to be visible at all canvas sizes
   */
  _drawRadialOscilloscope() {
    if (!this._oscCtx || !this._oscCanvas) return;

    const ctx    = this._oscCtx;
    const canvas = this._oscCanvas;

    // Clear with Obsidian background
    this._drawBackground(ctx, canvas);

    if (!this._timeDomainData) return;

    const cx           = canvas.width  / 2;
    const cy           = canvas.height / 2;
    // Base radius: 35 % of the smaller dimension so the waveform fits at any size
    const baseRadius   = Math.min(canvas.width, canvas.height) * 0.35;
    const bufferLength = this._timeDomainData.length;

    // Set up Metallic Gold glow (Requirement 10.2)
    ctx.shadowColor = METALLIC_GOLD;
    ctx.shadowBlur  = 8;
    ctx.strokeStyle = METALLIC_GOLD;
    ctx.lineWidth   = 1.5;

    ctx.beginPath();

    for (let i = 0; i < bufferLength; i++) {
      // Map byte value [0, 255] → amplitude [-1, +1]
      const amplitude = (this._timeDomainData[i] / 128.0) - 1.0;
      // Modulate the base radius by ±30 %
      const radius    = baseRadius + amplitude * baseRadius * 0.3;
      // Distribute samples evenly around the full circle, offset by -π/2 so
      // the waveform starts at the top (12-o'clock position)
      const angle = (i / bufferLength) * Math.PI * 2 - Math.PI / 2;

      const x = cx + radius * Math.cos(angle);
      const y = cy + radius * Math.sin(angle);

      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }

    // Close the loop back to the first sample
    ctx.closePath();
    ctx.stroke();

    // Reset shadow to avoid bleeding into other draw calls
    ctx.shadowBlur = 0;
  }

  // ---------------------------------------------------------------------------
  // Lyric editor integration (Requirements 13.x, 14.x)
  // ---------------------------------------------------------------------------

  /**
   * Updates the lyric / manifesto text. Truncates to 500 characters.
   * Requirements: 13.1, 13.2
   * @param {string} text
   */
  setLyricText(text) {
    this._lyricText = String(text).slice(0, 500);
  }

  /**
   * Switches the typography layout preset used by the lyric overlay.
   * Requirements: 13.3, 13.4
   * @param {'centredStack'|'leftManifest'|'fullBleed'} preset
   */
  setTypographyPreset(preset) {
    this._typographyPreset = preset;
  }

  // ---------------------------------------------------------------------------
  // renderFrame — pure, deterministic (Requirements 17.2)
  // ---------------------------------------------------------------------------

  /**
   * Accepts a serialisable ReelState snapshot and composites three Reel
   * canvas layers in order:
   *   1. Obsidian background
   *   2. Waveform framing decoration (FFT-derived horizontal bars)
   *   3. Lyric typography overlay — includes bass-reactive glow (shadowBlur)
   *      and horizontal glitch shift + ghost pass during active transients
   *
   * This is a pure function: the same state always produces the same pixels.
   * Requirements: 12.1, 12.2, 12.3, 13.x, 14.x, 17.2
   *
   * @param {{
   *   fftData: Uint8Array,
   *   timeDomainData: Uint8Array,
   *   lyricText: string,
   *   typographyPreset: string,
   *   transientMagnitude: number,
   *   transientFramesRemaining: number,
   *   glitchOffsetPx: number
   * }} state
   */
  renderFrame(state) {
    if (!this._reelCtx || !this._reelCanvas) return;

    const ctx    = this._reelCtx;
    const canvas = this._reelCanvas;

    // Layer 1 — Obsidian background
    this._drawBackground(ctx, canvas);

    // Layer 2 — Waveform framing decoration (Requirement 14.4)
    this._drawWaveformDecoration(ctx, state.fftData);

    // Layer 3 — Lyric typography overlay + glow/glitch effects (Requirements 13.x, 14.x)
    this._drawLyricOverlay(ctx, state);
  }

  // ---------------------------------------------------------------------------
  // Reel render layers (internal)
  // ---------------------------------------------------------------------------

  /**
   * Draws FFT-derived horizontal bar decorations at the top and bottom thirds
   * of the Reel canvas.
   * Requirement: 14.4
   *
   * Uses only the first 64 bins.  Top band bars are anchored at y=0 and grow
   * downward; bottom band bars are anchored at y=1920 and grow upward.
   * Bar colour is Metallic Gold at alpha 0.4 to create a framing effect.
   *
   * @param {CanvasRenderingContext2D} ctx
   * @param {Uint8Array} fftData
   */
  _drawWaveformDecoration(ctx, fftData) {
    if (!fftData || fftData.length === 0) return;

    const BIN_COUNT = 64;
    const W         = 1080;
    const H         = 1920;
    const barW      = W / BIN_COUNT;              // 1080 / 64 = 16.875 px
    const MAX_BAR_H = 200;                         // maximum decoration bar height (px)

    ctx.fillStyle   = METALLIC_GOLD;
    ctx.globalAlpha = 0.4;

    for (let i = 0; i < BIN_COUNT; i++) {
      const energy = fftData[i] / 255;
      const barH   = energy * MAX_BAR_H;
      const x      = i * barW;

      // Top band — anchored at y=0, bars grow downward
      ctx.fillRect(x, 0, barW, Math.max(1, barH));

      // Bottom band — anchored at y=1920, bars grow upward
      ctx.fillRect(x, H - Math.max(1, barH), barW, Math.max(1, barH));
    }

    ctx.globalAlpha = 1.0;
  }

  /**
   * Renders the lyric / manifesto text overlay on the Reel canvas using one of
   * three typography presets.
   *
   * Common to all presets (Requirements 14.3):
   *   - fillStyle: Titanium Silver (#D4D4D8)
   *   - shadowColor: Metallic Gold (#D4AF37)
   *   - shadowBlur: 4 at rest; 4 + transientMagnitude * 0.3 during a transient
   *   - After drawing: reset shadowBlur = 0, shadowColor = 'transparent'
   *
   * Presets (Requirement 13.3):
   *   centredStack  — bold 72 px, centred, 90 px leading, vertically centred
   *   leftManifest  — bold 60 px, left-aligned at x=80, 100 px leading from y=400
   *   fullBleed     — font size auto-scaled so the longest line fills ≤ 90% of
   *                   reel width (1080 × 0.9 = 972 px), centred, 1.2× leading
   *
   * @param {CanvasRenderingContext2D} ctx
   * @param {{
   *   lyricText: string,
   *   typographyPreset: string,
   *   transientMagnitude: number,
   *   transientFramesRemaining: number,
   *   glitchOffsetPx: number
   * }} state
   * Requirements: 13.1, 13.2, 13.3, 13.4, 14.3
   */
  _drawLyricOverlay(ctx, state) {
    if (!state.lyricText) return;

    const lines = state.lyricText.split('\n');
    const isTransient = state.transientFramesRemaining > 0;

    // -------------------------------------------------------------------------
    // Helper: draws all lines for the current preset.
    // xBase is the preset's normal x origin; shift is added to it for glitch.
    // -------------------------------------------------------------------------
    const drawLines = (xBase, getY, shift = 0) => {
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], xBase + shift, getY(i));
      }
    };

    // -------------------------------------------------------------------------
    // Preset geometry — computed once, reused for both main and ghost pass.
    // -------------------------------------------------------------------------
    let xBase, getY, fontSize;

    if (state.typographyPreset === 'centredStack') {
      ctx.font      = 'bold 72px sans-serif';
      ctx.textAlign = 'center';
      const lineHeight = 90;
      const startY = 960 - (lines.length * lineHeight) / 2;
      xBase = 540;
      getY  = (i) => startY + i * lineHeight;

    } else if (state.typographyPreset === 'leftManifest') {
      ctx.font      = 'bold 60px sans-serif';
      ctx.textAlign = 'left';
      const lineHeight = 100;
      const startY = 400;
      xBase = 80;
      getY  = (i) => startY + i * lineHeight;

    } else {
      // fullBleed — font scaled so the longest line fills ≤ 90 % of reel width
      const MAX_WIDTH = 1080 * 0.9; // 972 px
      const longestLine = lines.reduce(
        (longest, line) => (line.length > longest.length ? line : longest),
        ''
      );
      fontSize = 120;
      ctx.font = `bold ${fontSize}px sans-serif`;
      while (fontSize > 10 && ctx.measureText(longestLine).width > MAX_WIDTH) {
        fontSize--;
        ctx.font = `bold ${fontSize}px sans-serif`;
      }
      ctx.textAlign = 'center';
      const lineHeight = fontSize * 1.2;
      const startY = 960 - (lines.length * lineHeight) / 2;
      xBase = 540;
      getY  = (i) => startY + i * lineHeight;
    }

    // -------------------------------------------------------------------------
    // Main pass — Titanium Silver with Metallic Gold glow.
    //
    // At rest  (Requirement 14.3): shadowBlur = 4
    // Transient (Requirements 14.1, 14.3): shadowBlur = 4 + magnitude * 0.3
    // -------------------------------------------------------------------------
    ctx.fillStyle   = TITANIUM_SILVER;
    ctx.shadowColor = METALLIC_GOLD;
    ctx.shadowBlur  = isTransient ? 4 + state.transientMagnitude * 0.3 : 4;

    drawLines(xBase, getY, state.glitchOffsetPx);

    // -------------------------------------------------------------------------
    // Ghost pass — only during active transient (Requirements 14.1, 14.2).
    // Draws the text a second time in Metallic Gold at 30 % opacity,
    // displaced in the opposing direction by half the glitch offset.
    // -------------------------------------------------------------------------
    if (isTransient) {
      ctx.globalAlpha = 0.3;
      ctx.fillStyle   = METALLIC_GOLD;
      // No additional shadow needed for the ghost layer
      ctx.shadowBlur  = 0;
      drawLines(xBase, getY, -state.glitchOffsetPx * 0.5);
      ctx.globalAlpha = 1.0;
    }

    // Reset shadow so it doesn't bleed into subsequent draw calls
    ctx.shadowBlur  = 0;
    ctx.shadowColor = 'transparent';
  }

  // ---------------------------------------------------------------------------
  // Export — PNG still (Requirements 15.x)
  // ---------------------------------------------------------------------------

  /**
   * Exports the current Reel canvas as a PNG and triggers a browser download.
   * Uses the Reel canvas at its full 1080×1920 logical resolution.
   * Requirements: 15.1, 15.2
   */
  exportPNG() {
    if (!this._reelCanvas) return;

    const dataURL  = this._reelCanvas.toDataURL('image/png');
    const filename = `phantom-synth-reel-${Date.now()}.png`;
    downloadBlob(dataURL, filename);
  }

  // ---------------------------------------------------------------------------
  // Export — WebM video clip (Requirements 16.x)
  // ---------------------------------------------------------------------------

  /**
   * Starts a WebM recording of the Reel canvas.
   * Requirements: 16.1, 16.2, 16.3, 16.5, 16.6
   * @param {5|10|15} durationSeconds
   */
  startWebMExport(durationSeconds) {
    if (!this._reelCanvas) return;

    // Requirement 16.5 — check MediaRecorder and video/webm support
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported('video/webm')) {
      // Dispatch a custom event so app.js can show a toast notification
      window.dispatchEvent(
        new CustomEvent('exporterror', {
          detail: { message: 'WebM export is not supported in this browser' },
        })
      );
      document.getElementById('webm-export-btn')?.setAttribute('disabled', 'true');
      return;
    }

    // Guard: do not start a second recording while one is already in progress
    if (this._exportState.recording) return;

    // Requirement 16.1 — capture the Reel canvas at ≥ 30 fps
    const stream   = this._reelCanvas.captureStream(30);
    // Requirement 16.2 — create MediaRecorder targeting video/webm
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });

    // Requirement 16.4 — accumulate data chunks as they arrive
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this._exportState.chunks.push(e.data);
      }
    };

    recorder.onstop = () => this._onRecordingStop();

    // Start collecting data in 100 ms segments
    recorder.start(100);

    // Store unified export state
    this._exportState = {
      recording: true,
      startTime: Date.now(),
      durationMs: durationSeconds * 1000,
      chunks: [],
      recorder,
    };

    // Requirement 16.6 — show the recording indicator
    document.getElementById('recording-indicator')?.classList.add('active');
    this._recordingTimerId = setInterval(() => this._updateRecordingIndicator(), 100);

    // Requirement 16.3 — auto-stop after the requested duration
    this._exportTimerId = setTimeout(() => this.stopWebMExport(), durationSeconds * 1000);
  }

  /**
   * Stops the active WebM recording.
   * Requirement: 16.3
   */
  stopWebMExport() {
    if (!this._exportState.recording) return;

    // Cancel the auto-stop timer (in case the user stopped manually) and
    // the elapsed-time update interval
    clearTimeout(this._exportTimerId);
    clearInterval(this._recordingTimerId);
    this._exportTimerId    = null;
    this._recordingTimerId = null;

    this._exportState.recorder.stop();
    this._exportState.recording = false;

    // Requirement 16.6 — hide the recording indicator
    document.getElementById('recording-indicator')?.classList.remove('active');
  }

  /**
   * Called by the MediaRecorder onstop handler once all chunks are available.
   * Assembles the Blob and triggers the browser download.
   * Requirement: 16.4
   */
  _onRecordingStop() {
    const blob     = new Blob(this._exportState.chunks, { type: 'video/webm' });
    const filename = `phantom-synth-reel-${Date.now()}.webm`;
    downloadBlob(blob, filename);
  }

  /**
   * Updates the elapsed / total time text inside the recording indicator.
   * Requirement: 16.6
   */
  _updateRecordingIndicator() {
    const elapsed = ((Date.now() - this._exportState.startTime) / 1000).toFixed(1);
    const total   = (this._exportState.durationMs / 1000).toFixed(0);
    const el      = document.getElementById('recording-indicator');
    if (el) {
      const timeEl = el.querySelector('.rec-time');
      if (timeEl) timeEl.textContent = `${elapsed}s / ${total}s`;
    }
  }
}

// ---------------------------------------------------------------------------
// Standalone export helpers
// ---------------------------------------------------------------------------

/**
 * Trigger a browser file download for the given Blob or data URL string.
 * Accepts either a `Blob` (creates an object URL) or a data URL string
 * (used directly as the href).
 * @param {Blob|string} blobOrDataURL
 * @param {string} filename
 */
export function downloadBlob(blobOrDataURL, filename) {
  const isDataURL = typeof blobOrDataURL === 'string';
  const url  = isDataURL ? blobOrDataURL : URL.createObjectURL(blobOrDataURL);
  const link = document.createElement('a');
  link.href  = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  // Clean up after the browser has had a tick to process the click
  setTimeout(() => {
    if (!isDataURL) URL.revokeObjectURL(url);
    link.remove();
  }, 100);
}


