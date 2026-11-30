/**
 * PHANTOM-SYNTH — App Orchestration
 * Wires AudioEngine, CanvasStage, and persistent TrackLibrary together.
 */

import { AudioEngine } from './audio-engine.js';
import { CanvasStage } from './canvas-stage.js';
import { TrackLibrary } from './track-library.js';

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

document.addEventListener('DOMContentLoaded', () => {
  const engine = new AudioEngine();
  const stage  = new CanvasStage();
  const library = new TrackLibrary();

  let activeTrackId = null;
  let audioInitialised = false;
  let initPromise = null;

  const setActiveTrackLabel = (text) => {
    const el = document.getElementById('active-track-label');
    if (el) el.textContent = text;
  };

  const renderLibrary = async () => {
    const listEl = document.getElementById('tracks-list');
    if (!listEl) return;

    let tracks = [];
    try {
      tracks = await library.listTracks();
    } catch (_) {
      listEl.innerHTML = '<li class="library-empty">Library unavailable in this browser</li>';
      return;
    }

    listEl.innerHTML = '';

    if (!tracks.length) {
      const empty = document.createElement('li');
      empty.className = 'library-empty';
      empty.textContent = 'No saved tracks yet. Choose an MP3 or WAV file to save it here.';
      listEl.appendChild(empty);
      return;
    }

    for (const track of tracks) {
      const item = document.createElement('li');
      item.className = 'track-item' + (track.id === activeTrackId ? ' active' : '');

      const title = document.createElement('span');
      title.className = 'track-title';
      title.textContent = track.name;
      title.title = track.name;

      const actions = document.createElement('div');
      actions.className = 'track-actions';

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'btn track-btn';
      playBtn.textContent = 'Play';
      playBtn.addEventListener('click', async () => {
        await ensureAudioReady();
        const fullTrack = await library.getTrack(track.id);
        if (!fullTrack || !fullTrack.buffer) {
          showToast('Saved track data could not be loaded.');
          return;
        }
        await engine.loadAudioArrayBuffer(fullTrack.buffer);
        activeTrackId = track.id;
        setActiveTrackLabel(`Loaded: ${fullTrack.name}`);
        document.getElementById('file-playback-controls')?.classList.remove('hidden');
        engine.playFile();
        await renderLibrary();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn track-btn danger';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        if (track.id === activeTrackId) {
          engine.stopFile();
          activeTrackId = null;
          setActiveTrackLabel('No track loaded');
        }
        await library.removeTrack(track.id);
        await renderLibrary();
      });

      actions.appendChild(playBtn);
      actions.appendChild(delBtn);
      item.appendChild(title);
      item.appendChild(actions);
      listEl.appendChild(item);
    }
  };

  const ensureAudioReady = async () => {
    if (audioInitialised) return;
    if (!initPromise) {
      initPromise = (async () => {
        document.removeEventListener('click',   ensureAudioReady);
        document.removeEventListener('keydown', ensureAudioReady);

        await engine.init();

        stage.init(engine.getAnalyserNode(), (cb) => engine.onTransient(cb));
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

  engine.onStepChange((stepIndex) => {
    document.querySelectorAll('.step-btn').forEach((btn, i) => {
      btn.classList.toggle('playing', i === stepIndex);
    });
  });

  document.querySelectorAll('.step-btn').forEach((btn, i) => {
    btn.addEventListener('click', async () => {
      await ensureAudioReady();
      engine.toggleStep(i);
      btn.classList.toggle('active');
    });
  });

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

  const bpmSlider  = document.getElementById('bpm-slider');
  const bpmDisplay = document.getElementById('bpm-display');
  bpmSlider?.addEventListener('input', () => {
    engine.setBPM(parseInt(bpmSlider.value, 10));
    if (bpmDisplay) bpmDisplay.textContent = bpmSlider.value;
  });

  document.getElementById('scale-selector')?.addEventListener('change', (e) => {
    engine.setScale(e.target.value);
  });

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

  engine.setFileErrorCallback((msg) => {
    const errEl = document.getElementById('file-error');
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.add('visible');
    }
  });

  document.getElementById('file-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await ensureAudioReady();
    document.getElementById('file-error')?.classList.remove('visible');

    const loaded = await engine.loadAudioFile(file);
    if (!loaded) return;

    document.getElementById('file-playback-controls')?.classList.remove('hidden');
    setActiveTrackLabel(`Loaded: ${loaded.name}`);

    try {
      const saved = await library.addTrack(loaded);
      activeTrackId = saved.id;
      await renderLibrary();
      showToast(`Saved "${loaded.name}" to Tracks Library`);
    } catch (_) {
      showToast(`Loaded "${loaded.name}" (session only)`);
    }

    e.target.value = '';
  });

  document.getElementById('file-play-btn')?.addEventListener('click',  async () => {
    await ensureAudioReady();
    engine.playFile();
  });
  document.getElementById('file-pause-btn')?.addEventListener('click', () => engine.pauseFile());
  document.getElementById('file-stop-btn')?.addEventListener('click',  () => engine.stopFile());

  document.getElementById('lyric-input')?.addEventListener('input', (e) => {
    stage.setLyricText(e.target.value);
  });

  document.querySelectorAll('input[name="preset"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (radio.checked) stage.setTypographyPreset(radio.value);
    });
  });

  document.getElementById('png-export-btn')?.addEventListener('click', () => {
    stage.exportPNG();
  });

  document.getElementById('webm-export-btn')?.addEventListener('click', () => {
    const durationEl = document.getElementById('webm-duration');
    const duration = parseInt(durationEl?.value || '5', 10);
    stage.startWebMExport(duration);
  });

  window.addEventListener('exporterror', (e) => {
    showToast(e.detail?.message || 'Export error');
  });

  window.addEventListener('unhandledrejection', (e) => {
    const msg = e.reason?.message || String(e.reason) || 'An unexpected error occurred';
    showToast(msg);
    e.preventDefault();
  });

  renderLibrary();
});
