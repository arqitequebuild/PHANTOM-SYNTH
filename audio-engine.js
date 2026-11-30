/**
 * PHANTOM-SYNTH — Audio Engine
 * Dark-Trap & Sub-Bass Web Audio Engine
 */

// Scale frequency tables (root E2 = 82.41 Hz)
const SCALE_FREQUENCIES = {
  phrygianDominant: [82.41, 87.31, 103.83, 110.00, 123.47, 130.81, 146.83, 164.81],
  minorPentatonic:  [82.41, 98.00, 110.00, 123.47, 146.83, 164.81, 196.00, 220.00],
};

export class AudioEngine {
  constructor() {
    /** @type {AudioContext|null} */
    this._ctx = null;

    /** @type {boolean} */
    this._initialized = false;

    // File loader state (Requirement 8)
    /** @type {AudioBuffer|null} */
    this._fileBuffer = null;

    /** @type {AudioBufferSourceNode|null} */
    this._fileSource = null;

    /** @type {number} position in seconds for resume after pause */
    this._filePauseOffset = 0;

    /** @type {number} ctx.currentTime when playback started */
    this._fileStartTime = 0;

    /** @type {boolean} */
    this._filePlaying = false;

    /** @type {((message: string) => void)|null} */
    this._fileErrorCallback = null;

    // Signal chain nodes
    /** @type {GainNode|null} */
    this._voiceMixGain = null;

    /** @type {BiquadFilterNode|null} */
    this._lowpassFilter = null;

    /** @type {WaveShaperNode|null} */
    this._waveshaper = null;

    /** @type {DelayNode|null} */
    this._delayNode = null;

    /** @type {GainNode|null} */
    this._delayWetGain = null;

    /** @type {GainNode|null} */
    this._delayDryGain = null;

    /** @type {AnalyserNode|null} */
    this._analyser = null;

    /** @type {Array<(magnitude: number) => void>} */
    this._transientCallbacks = [];

    // Transient detection state (Requirements 11.1, 11.2, 11.3)
    /** @type {Float32Array} 30-frame circular buffer of bass energy values */
    this._transientWindow = new Float32Array(30);

    /** @type {number} write pointer into the circular buffer */
    this._transientWindowHead = 0;

    /** @type {number} threshold multiplier for transient detection (default 1.4×) */
    this._transientThreshold = 1.4;

    /** @type {number} frame counter at which the last transient was emitted (prevents double-fire) */
    this._lastTransientFrame = -1;

    /** @type {number} incremented on every _detectTransients() call */
    this._frameCount = 0;

    // BPM and sequencer defaults
    /** @type {number} */
    this._bpm = 120;

    /** @type {number} */
    this._stepInterval = 60 / 120 / 2; // 0.25 s

    // Scale defaults — Phrygian Dominant
    /** @type {string} */
    this._scale = 'phrygianDominant';

    /** @type {number[]} */
    this._scaleFrequencies = [...SCALE_FREQUENCIES.phrygianDominant];

    // Sequencer state
    /** @type {boolean[]} 8 step active states */
    this._steps = new Array(8).fill(false);

    /** @type {number} currently playing step index (0–7) */
    this._currentStep = 0;

    /** @type {boolean} */
    this._running = false;

    /** @type {number} AudioContext time of the next step */
    this._nextStepTime = 0;

    /** @type {ReturnType<typeof setTimeout>|null} */
    this._schedulerTimerId = null;

    /** @type {Array<(currentStep: number) => void>} */
    this._stepCallbacks = [];

    // Drone / pad voices — two independently controllable sustained voices
    /**
     * @type {Array<{oscillator: OscillatorNode, gainNode: GainNode}|null>}
     */
    this._droneVoices = [null, null];
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Creates and resumes the AudioContext, then builds the signal chain.
   * Safe to call multiple times — subsequent calls are no-ops.
   * @returns {Promise<void>}
   */
  async init() {
    // Guard: check for Web Audio API support
    if (typeof AudioContext === 'undefined') {
      this._showErrorBanner('Web Audio API is not supported in this browser.');
      return;
    }

    // Guard: prevent double-init
    if (this._initialized) {
      return;
    }

    this._ctx = new AudioContext();
    this._buildSignalChain();
    this._initialized = true;

    if (this._ctx.state === 'suspended') {
      await this._ctx.resume();
    }
  }

  // ---------------------------------------------------------------------------
  // Signal chain construction
  // ---------------------------------------------------------------------------

  /**
   * Builds the full synthesis signal chain:
   *   voiceMixGain → lowpassFilter → waveshaper → delay (wet/dry) → analyser → destination
   */
  _buildSignalChain() {
    const ctx = this._ctx;

    // Voice mix GainNode — all oscillators and buffer sources connect here
    this._voiceMixGain = ctx.createGain();
    this._voiceMixGain.gain.value = 1.0;

    // BiquadFilterNode — lowpass at 800 Hz
    this._lowpassFilter = ctx.createBiquadFilter();
    this._lowpassFilter.type = 'lowpass';
    this._lowpassFilter.frequency.value = 800;

    // WaveShaperNode — tanh distortion curve (256 samples)
    this._waveshaper = ctx.createWaveShaper();
    this._waveshaper.curve = this._makeTanhCurve(256);
    this._waveshaper.oversample = '4x';

    // DelayNode — 0.25 s
    this._delayNode = ctx.createDelay(1.0);
    this._delayNode.delayTime.value = 0.25;

    // Wet/dry GainNodes routing into AnalyserNode
    this._delayWetGain = ctx.createGain();
    this._delayWetGain.gain.value = 0.3;

    this._delayDryGain = ctx.createGain();
    this._delayDryGain.gain.value = 0.7;

    // AnalyserNode — fftSize 2048
    this._analyser = ctx.createAnalyser();
    this._analyser.fftSize = 2048;

    // Wire: voiceMixGain → lowpassFilter → waveshaper
    this._voiceMixGain.connect(this._lowpassFilter);
    this._lowpassFilter.connect(this._waveshaper);

    // Wire: waveshaper → dry path → analyser
    this._waveshaper.connect(this._delayDryGain);
    this._delayDryGain.connect(this._analyser);

    // Wire: waveshaper → delayNode → wet path → analyser
    this._waveshaper.connect(this._delayNode);
    this._delayNode.connect(this._delayWetGain);
    this._delayWetGain.connect(this._analyser);

    // Wire: analyser → destination
    this._analyser.connect(ctx.destination);
  }

  /**
   * Generates a tanh-shaped distortion curve.
   * @param {number} samples - Number of curve samples (must be even)
   * @returns {Float32Array}
   */
  _makeTanhCurve(samples) {
    const curve = new Float32Array(samples);
    const k = 400; // distortion amount; higher = more saturation
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1; // map [0, samples) → [-1, 1)
      curve[i] = Math.tanh(k * x);
    }
    return curve;
  }

  // ---------------------------------------------------------------------------
  // Shared interfaces for CanvasStage
  // ---------------------------------------------------------------------------

  /**
   * Returns the AnalyserNode for use by CanvasStage.
   * Returns null before init() is called.
   * @returns {AnalyserNode|null}
   */
  getAnalyserNode() {
    return this._analyser;
  }

  /**
   * Registers a callback to be invoked when a bass transient is detected.
   * @param {(magnitude: number) => void} callback
   */
  onTransient(callback) {
    this._transientCallbacks.push(callback);
  }

  // ---------------------------------------------------------------------------
  // Drone / pad voices
  // ---------------------------------------------------------------------------

  // Fixed frequencies for each drone voice
  static get DRONE_FREQUENCIES() {
    return [82.41, 123.47]; // voice 0 = E2, voice 1 = B2
  }

  /**
   * Starts a sustained drone voice with an ADSR attack envelope.
   * Attack is 40 ms (≤ 50 ms per Requirement 7.2).
   * The voice is routed through the shared voiceMixGain → lowpass → distortion chain (Requirement 7.3).
   * @param {number} voiceIndex - 0 or 1
   */
  triggerDroneStart(voiceIndex) {
    if (!this._initialized) return;
    if (voiceIndex !== 0 && voiceIndex !== 1) return;
    // Ignore if voice is already active
    if (this._droneVoices[voiceIndex] !== null) return;

    const ctx = this._ctx;
    const freq = AudioEngine.DRONE_FREQUENCIES[voiceIndex];

    // Sine oscillator for a pad-like tone
    const oscillator = ctx.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(freq, ctx.currentTime);

    // GainNode for ADSR control — attack: 0 → 0.3 over 40 ms
    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0, ctx.currentTime);
    gainNode.gain.linearRampToValueAtTime(0.3, ctx.currentTime + 0.04);

    // Wire: oscillator → gainNode → shared voice mixer (before lowpass filter)
    oscillator.connect(gainNode);
    gainNode.connect(this._voiceMixGain);

    oscillator.start();

    this._droneVoices[voiceIndex] = { oscillator, gainNode };
  }

  /**
   * Stops a drone voice with a 600 ms release envelope (≤ 800 ms per Requirement 7.2).
   * @param {number} voiceIndex - 0 or 1
   */
  triggerDroneStop(voiceIndex) {
    if (voiceIndex !== 0 && voiceIndex !== 1) return;
    const voice = this._droneVoices[voiceIndex];
    if (voice === null) return;

    const { oscillator, gainNode } = voice;
    const ctx = this._ctx;

    // Cancel any pending ramps, then ramp down to 0 over 600 ms
    gainNode.gain.cancelScheduledValues(ctx.currentTime);
    gainNode.gain.setValueAtTime(gainNode.gain.value, ctx.currentTime);
    gainNode.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.6);

    // Schedule oscillator stop slightly after the release tail ends
    oscillator.stop(ctx.currentTime + 0.65);

    // Clear the voice slot immediately so a new trigger can start
    this._droneVoices[voiceIndex] = null;
  }

  // ---------------------------------------------------------------------------
  // BPM control and scale selector
  // ---------------------------------------------------------------------------

  /**
   * Sets the playback tempo, clamped to [70, 150].
   * Also updates the derived step interval (60 / BPM / 2).
   * @param {number} bpm
   */
  setBPM(bpm) {
    this._bpm = Math.max(70, Math.min(150, bpm));
    this._stepInterval = 60 / this._bpm / 2;
  }

  /**
   * Selects the musical scale used by the sequencer.
   * @param {'phrygianDominant'|'minorPentatonic'} scaleName
   */
  setScale(scaleName) {
    this._scale = scaleName;
    this._scaleFrequencies = [...SCALE_FREQUENCIES[scaleName]];
  }

  // ---------------------------------------------------------------------------
  // Sequencer — public controls
  // ---------------------------------------------------------------------------

  /**
   * Flips the active state of a sequencer step.
   * @param {number} index - Step index 0–7
   */
  toggleStep(index) {
    if (index < 0 || index > 7) return;
    this._steps[index] = !this._steps[index];
  }

  /**
   * Registers a callback that is invoked on every scheduled step with the
   * current step index. Pass -1 when the sequencer stops to clear highlights.
   * @param {(currentStep: number) => void} callback
   */
  onStepChange(callback) {
    this._stepCallbacks.push(callback);
  }

  /**
   * Starts the sequencer from step 0. No-op if already running or not init'd.
   */
  startSequencer() {
    if (this._running || !this._initialized) return;
    this._running = true;
    this._currentStep = 0;
    this._nextStepTime = this._ctx.currentTime;
    this._scheduleAhead();
  }

  /**
   * Stops the sequencer, clears the scheduler timer, and resets the current
   * step. Notifies step callbacks with -1 so the UI can clear the highlight.
   */
  stopSequencer() {
    this._running = false;
    if (this._schedulerTimerId !== null) {
      clearTimeout(this._schedulerTimerId);
      this._schedulerTimerId = null;
    }
    this._currentStep = 0;
    for (const cb of this._stepCallbacks) {
      cb(-1);
    }
  }

  // ---------------------------------------------------------------------------
  // Sequencer — internal scheduler
  // ---------------------------------------------------------------------------

  /**
   * Look-ahead scheduling loop. Runs every 25 ms via setTimeout.
   * Schedules all steps whose start time falls within the next 100 ms window
   * and re-queues itself while the sequencer is running.
   */
  _scheduleAhead() {
    const lookAhead = 0.1; // seconds
    while (this._nextStepTime < this._ctx.currentTime + lookAhead) {
      this._scheduleStep(this._currentStep, this._nextStepTime);

      // Notify UI callbacks for step highlighting
      const stepForUI = this._currentStep;
      for (const cb of this._stepCallbacks) {
        cb(stepForUI);
      }

      this._currentStep = (this._currentStep + 1) % 8;
      // Use _stepInterval at this moment so BPM changes apply immediately
      this._nextStepTime += this._stepInterval;
    }

    if (this._running) {
      this._schedulerTimerId = setTimeout(() => this._scheduleAhead(), 25);
    }
  }

  /**
   * Schedules a single oscillator note for a given step at the given time.
   * Does nothing if the step is inactive.
   * @param {number} stepIndex - 0–7
   * @param {number} time - AudioContext start time in seconds
   */
  _scheduleStep(stepIndex, time) {
    if (!this._steps[stepIndex]) return;

    const ctx = this._ctx;

    // Envelope GainNode
    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0, time);
    gainNode.gain.linearRampToValueAtTime(0.4, time + 0.01);            // 10 ms attack
    gainNode.gain.exponentialRampToValueAtTime(0.001, time + this._stepInterval * 0.8); // release

    // Sawtooth oscillator
    const oscillator = ctx.createOscillator();
    oscillator.type = 'sawtooth';
    oscillator.frequency.setValueAtTime(this._scaleFrequencies[stepIndex], time);

    // Wire: oscillator → gainNode → voiceMixGain
    oscillator.connect(gainNode);
    gainNode.connect(this._voiceMixGain);

    oscillator.start(time);
    oscillator.stop(time + this._stepInterval);
  }

  // ---------------------------------------------------------------------------
  // File loader (Requirements 8.1–8.5)
  // ---------------------------------------------------------------------------

  /**
   * Registers a callback for inline MIME-type error display.
   * @param {(message: string) => void} callback
   */
  setFileErrorCallback(callback) {
    this._fileErrorCallback = callback;
  }

  /**
   * Validates, reads, and decodes a local audio file.
   * Accepts only audio/mpeg and audio/wav. On MIME failure calls the
   * registered file error callback. On decodeAudioData failure throws so
   * app.js's unhandledrejection handler can show a toast.
   * @param {File} file
   * @returns {Promise<void>}
   */
  async loadAudioFile(file) {
    // Requirement 8.1 — MIME validation
    const accepted = ['audio/mpeg', 'audio/wav'];
    if (!accepted.includes(file.type)) {
      if (this._fileErrorCallback) {
        this._fileErrorCallback(`Unsupported file type: ${file.type || 'unknown'}`);
      }
      return;
    }

    // Stop any currently playing file first
    this.stopFile();

    // Read the file as an ArrayBuffer
    let arrayBuffer;
    if (typeof file.arrayBuffer === 'function') {
      arrayBuffer = await file.arrayBuffer();
    } else {
      // Fallback: FileReader for environments where File.arrayBuffer is absent
      arrayBuffer = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.onerror = () => reject(new Error('FileReader error'));
        reader.readAsArrayBuffer(file);
      });
    }

    // Requirement 8.2 — decode via decodeAudioData; let failures propagate
    try {
      this._fileBuffer = await this._ctx.decodeAudioData(arrayBuffer);
    } catch (err) {
      // Re-throw so the window unhandledrejection handler fires a toast
      throw new Error(`Could not decode audio file: ${err.message}`);
    }

    this._filePauseOffset = 0;
  }

  /**
   * Begins playback of the loaded audio file from the current pause offset.
   * Routes through the shared voiceMixGain so the same AnalyserNode sees it.
   * Requirements: 8.2, 8.3, 8.5
   */
  playFile() {
    if (!this._fileBuffer || this._filePlaying) return;

    const source = this._ctx.createBufferSource();
    source.buffer = this._fileBuffer;

    // Route through the same signal chain as the sequencer
    source.connect(this._voiceMixGain);

    source.start(0, this._filePauseOffset);
    this._fileStartTime = this._ctx.currentTime - this._filePauseOffset;
    this._filePlaying = true;
    this._fileSource = source;

    source.onended = () => {
      // Only reset if this source is still the active one (not replaced by stop/pause)
      if (this._fileSource === source) {
        this._filePlaying = false;
        this._filePauseOffset = 0;
        this._fileSource = null;
      }
    };
  }

  /**
   * Pauses playback of the loaded file, storing the current position.
   * Requirement: 8.3
   */
  pauseFile() {
    if (!this._filePlaying) return;

    this._filePauseOffset = this._ctx.currentTime - this._fileStartTime;
    // Clamp to valid range in case of timing edge cases
    if (this._filePauseOffset < 0) this._filePauseOffset = 0;
    if (this._fileBuffer && this._filePauseOffset > this._fileBuffer.duration) {
      this._filePauseOffset = 0;
    }

    try {
      this._fileSource.stop();
    } catch (_) {
      // Source may already be stopped; ignore
    }
    this._fileSource = null;
    this._filePlaying = false;
  }

  /**
   * Stops playback of the loaded file and resets the playback position.
   * Requirement: 8.3
   */
  stopFile() {
    if (this._fileSource) {
      try {
        this._fileSource.stop();
      } catch (_) {
        // Source may already be stopped; ignore
      }
      this._fileSource = null;
    }
    this._filePauseOffset = 0;
    this._filePlaying = false;
  }

  // ---------------------------------------------------------------------------
  // Transient detection (Requirements 11.1, 11.2, 11.3)
  // ---------------------------------------------------------------------------

  /**
   * Samples the low-frequency energy bins (20–200 Hz) from the AnalyserNode,
   * maintains a 30-frame rolling average in a circular Float32Array, and emits
   * a transient event to all registered callbacks when the current frame energy
   * exceeds rollingAverage × threshold (default 1.4×).
   *
   * Called each animation frame by CanvasStage's render loop.
   * Double-fire within the same frame is prevented by comparing against
   * this._lastTransientFrame.
   */
  _detectTransients() {
    if (!this._analyser) return;

    // Requirement 11.1 — sample frequency data from the AnalyserNode
    const freqData = new Uint8Array(this._analyser.frequencyBinCount);
    this._analyser.getByteFrequencyData(freqData);

    // Derive the bin range that covers 20–200 Hz
    const nyquist = this._ctx.sampleRate / 2;
    const binCount = this._analyser.frequencyBinCount;
    const lowBin  = Math.floor(20  / nyquist * binCount);
    const highBin = Math.ceil(200 / nyquist * binCount);

    // Compute the average energy across the bass bin range
    let sum = 0;
    const count = highBin - lowBin;
    for (let i = lowBin; i < highBin; i++) {
      sum += freqData[i];
    }
    const currentEnergy = count > 0 ? sum / count : 0;

    // Requirement 11.3 — write into the 30-frame circular buffer
    this._transientWindow[this._transientWindowHead] = currentEnergy;
    this._transientWindowHead = (this._transientWindowHead + 1) % 30;

    // Compute rolling average over all 30 buffer slots
    let windowSum = 0;
    for (let i = 0; i < 30; i++) {
      windowSum += this._transientWindow[i];
    }
    const rollingAverage = windowSum / 30;

    // Advance the frame counter
    this._frameCount++;

    // Requirement 11.2 — emit transient when energy exceeds threshold × average;
    // prevent double-fire within the same frame
    if (
      currentEnergy > rollingAverage * this._transientThreshold &&
      this._frameCount !== this._lastTransientFrame
    ) {
      this._lastTransientFrame = this._frameCount;
      for (const cb of this._transientCallbacks) {
        cb(currentEnergy);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Error presentation
  // ---------------------------------------------------------------------------

  /**
   * Creates or reveals the `.error-banner` element in the DOM with the given message.
   * @param {string} message
   */
  _showErrorBanner(message) {
    let banner = document.querySelector('.error-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'error-banner';
      document.body.prepend(banner);
    }
    banner.textContent = message;
    banner.classList.add('visible');
  }
}
