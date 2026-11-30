/**
 * PHANTOM-SYNTH — App Orchestration
 * Top-level ES6 module that wires AudioEngine and CanvasStage together.
 *
 * Requirements: 18.1, 18.2, 18.3, 18.4
 */

import { AudioEngine } from './audio-engine.js';
import { CanvasStage } from './canvas-stage.js';

// ---------------------------------------------------------------------------
// Toast notification
// ---------------------------------------------------------------------------

/**
 * Displays a non-blocking toast notification for 4 seconds.
 * Requirement 18.4 — surfaces AudioEngine / Exporter failures as a toast.
 * @param {string} message
 */
function showToast(message) {
  const container = document.getElementById('toast-container') || (() => {
    const c = document.createElement('div');
    c.id = 'toast-container';
    document.body.appendChild(c);
    return c;
  })();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

// ---------------------------------------------------------------------------
// Bootstrap on DOMContentLoaded
// ---------------------------------------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
  // Requirement 18.1 — instantiate both subsystems
  const engine = new AudioEngine();
  const stage  = new CanvasStage();

  // -------------------------------------------------------------------------
  // Audio initialisation gate — resume AudioContext on first user gesture
  // (Requirement 3.1 — browsers block AudioContext until a user gesture)
  // -------------------------------------------------------------------------

  let audioInitialised = false;
  let initPromise = null;

  const ensureAudioReady = async () => {
    if (audioInitialised) return;
    if (!initPromise) {
      initPromise = (async () => {
        document.removeEventListener('click',   ensureAudioReady);
        document.removeEventListener('keydown', ensureAudioReady);

        await engine.init();

        // Requirement 18.2 — register CanvasStage as the transient subscriber
        stage.init(engine.getAnalyserNode(), (cb) => engine.onTransient(cb));

        // Requirement 18.3 — wire transient poll through the frame callback
        stage.setFrameCallback(() => engine._detectTransients());

        stage.startRenderLoop();

        audioInitialised = true;
        document.getElementById('audio-overlay')?.classList.add('hidden');
      })();
    }
    await initPromise;
  };

  document.addEventListener('click',   ensureAudioReady);
  document.addEventListener('keydown', ensureAudioReady);

  // -------------------------------------------------------------------------
  // Sequencer step highlight callback (Requirement 4.3)
  // -------------------------------------------------------------------------

  engine.onStepChange((stepIndex) => {
    document.querySelectorAll('.step-btn').forEach((btn, i) => {
      btn.classList.toggle('playing', i === stepIndex);
    });
  });

  // -------------------------------------------------------------------------
  // Sequencer step buttons (Requirements 4.1, 4.5)
  // -------------------------------------------------------------------------

  document.querySelectorAll('.step-btn').forEach((btn, i) => {
    btn.addEventListener('click', async () => {
      await ensureAudioReady();
      engine.toggleStep(i);
      btn.classList.toggle('active');
    });
  });

  // -------------------------------------------------------------------------
  // Play / Stop toggle (Requirement 4.5)
  // -------------------------------------------------------------------------

  const playStopBtn = document.getElementById('play-stop-btn');
  playStopBtn?.addEventListener('click', async () => {
    await ensureAudioReady();
    if (engine._running) {
      engine.stopSequencer();
      playStopBtn.textContent = 'Play';
    } else {
      engine.startSequencer();
      playStopBtn.textContent = 'Stop';
    }
  });

  // -------------------------------------------------------------------------
  // BPM slider (Requirements 5.1, 5.2, 5.3)
  // -------------------------------------------------------------------------

  const bpmSlider  = document.getElementById('bpm-slider');
  const bpmDisplay = document.getElementById('bpm-display');
  bpmSlider?.addEventListener('input', () => {
    engine.setBPM(parseInt(bpmSlider.value, 10));
    if (bpmDisplay) bpmDisplay.textContent = bpmSlider.value;
  });

  // -------------------------------------------------------------------------
  // Scale selector (Requirements 6.1, 6.2, 6.3)
  // Requirement 18.3 — routed through app.js; CanvasStage holds no reference
  // -------------------------------------------------------------------------

  document.getElementById('scale-selector')?.addEventListener('change', (e) => {
    engine.setScale(e.target.value);
  });

  // -------------------------------------------------------------------------
  // Drone / pad buttons (Requirements 7.1, 7.2)
  // -------------------------------------------------------------------------

  ['drone-btn-0', 'drone-btn-1'].forEach((id, i) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.addEventListener('mousedown',  async () => {
      await ensureAudioReady();
      btn.classList.add('held');
      engine.triggerDroneStart(i);
    });
    btn.addEventListener('touchstart', async () => {
      await ensureAudioReady();
      btn.classList.add('held');
      engine.triggerDroneStart(i);
    }, { passive: true });
    const releaseDrone = () => {
      btn.classList.remove('held');
      engine.triggerDroneStop(i);
    };
    btn.addEventListener('mouseup',    releaseDrone);
    btn.addEventListener('touchend',   releaseDrone, { passive: true });
    btn.addEventListener('mouseleave', releaseDrone);
  });

  // -------------------------------------------------------------------------
  // File loader (Requirements 8.1–8.5)
  // -------------------------------------------------------------------------

  engine.setFileErrorCallback((msg) => {
    const errEl = document.getElementById('file-error');
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.add('visible');
    }
  });

  document.getElementById('file-input')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    await ensureAudioReady();
    document.getElementById('file-error')?.classList.remove('visible');
    await engine.loadAudioFile(file);
    document.getElementById('file-playback-controls')?.classList.remove('hidden');
  });

  document.getElementById('file-play-btn')?.addEventListener('click',  async () => {
    await ensureAudioReady();
    engine.playFile();
  });
  document.getElementById('file-pause-btn')?.addEventListener('click', () => engine.pauseFile());
  document.getElementById('file-stop-btn')?.addEventListener('click',  () => engine.stopFile());

  // -------------------------------------------------------------------------
  // Lyric textarea (Requirements 13.1, 13.2)
  // -------------------------------------------------------------------------

  document.getElementById('lyric-input')?.addEventListener('input', (e) => {
    stage.setLyricText(e.target.value);
  });

  // -------------------------------------------------------------------------
  // Typography preset radio buttons (Requirements 13.3, 13.4)
  // -------------------------------------------------------------------------

  document.querySelectorAll('input[name="preset"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (radio.checked) stage.setTypographyPreset(radio.value);
    });
  });

  // -------------------------------------------------------------------------
  // Export buttons (Requirements 15.1, 15.2, 16.1–16.6)
  // -------------------------------------------------------------------------

  document.getElementById('png-export-btn')?.addEventListener('click', () => {
    stage.exportPNG();
  });

  document.getElementById('webm-export-btn')?.addEventListener('click', () => {
    const durationEl = document.getElementById('webm-duration');
    const duration = parseInt(durationEl?.value || '5', 10);
    stage.startWebMExport(duration);
  });

  // -------------------------------------------------------------------------
  // Export error event from CanvasStage (Requirement 16.5)
  // -------------------------------------------------------------------------

  window.addEventListener('exporterror', (e) => {
    showToast(e.detail?.message || 'Export error');
  });

  // -------------------------------------------------------------------------
  // Unhandled promise rejections (Requirement 18.4)
  // Shows a non-blocking toast for failures from AudioEngine or Exporter.
  // -------------------------------------------------------------------------

  window.addEventListener('unhandledrejection', (e) => {
    const msg = e.reason?.message || String(e.reason) || 'An unexpected error occurred';
    showToast(msg);
    e.preventDefault();
  });
});
