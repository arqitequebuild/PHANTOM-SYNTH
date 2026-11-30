/**
 * PHANTOM-SYNTH — Audio Engine
 * Dark-Trap & Sub-Bass Web Audio Engine (Clean File Bus + Tamed Synth Chain)
 */

const SCALE_FREQUENCIES = {
  phrygianDominant: [82.41, 87.31, 103.83, 110.00, 123.47, 130.81, 146.83, 164.81],
  minorPentatonic:  [82.41, 98.00, 110.00, 123.47, 146.83, 164.81, 196.00, 220.00],
};

export class AudioEngine {
  constructor() {
    this._ctx = null;
    this._initialized = false;

    this._fileBuffer = null;
    this._fileSource = null;
    this._filePauseOffset = 0;
    this._fileStartTime = 0;
    this._filePlaying = false;
    this._fileErrorCallback = null;

    this._cleanFileGain = null;
    this._voiceMixGain = null;
    this._lowpassFilter = null;
    this._waveshaper = null;
    this._delayNode = null;
    this._delayWetGain = null;
    this._delayDryGain = null;
    this._analyser = null;

    this._transientCallbacks = [];
    this._transientWindow = new Float32Array(30);
    this._transientWindowHead = 0;
    this._transientThreshold = 1.4;
    this._lastTransientFrame = -1;
    this._frameCount = 0;

    this._bpm = 120;
    this._stepInterval = 60 / 120 / 2;

    this._scale = 'phrygianDominant';
    this._scaleFrequencies = [...SCALE_FREQUENCIES.phrygianDominant];

    this._steps = new Array(8).fill(false);
    this._currentStep = 0;
    this._running = false;
    this._nextStepTime = 0;
    this._schedulerTimerId = null;
    this._stepCallbacks = [];

    this._droneVoices = [null, null];
  }

  async init() {
    if (typeof AudioContext === 'undefined') {
      this._showErrorBanner('Web Audio API is not supported in this browser.');
      return;
    }

    if (this._initialized) {
      if (this._ctx && this._ctx.state === 'suspended') {
        await this._ctx.resume();
      }
      return;
    }

    this._ctx = new AudioContext();
    this._buildSignalChain();
    this._initialized = true;

    if (this._ctx.state === 'suspended') {
      await this._ctx.resume();
    }
  }

  _buildSignalChain() {
    const ctx = this._ctx;

    this._analyser = ctx.createAnalyser();
    this._analyser.fftSize = 2048;

    this._cleanFileGain = ctx.createGain();
    this._cleanFileGain.gain.value = 0.85;
    this._cleanFileGain.connect(this._analyser);

    this._voiceMixGain = ctx.createGain();
    this._voiceMixGain.gain.value = 0.85;

    this._lowpassFilter = ctx.createBiquadFilter();
    this._lowpassFilter.type = 'lowpass';
    this._lowpassFilter.frequency.value = 2400;

    this._waveshaper = ctx.createWaveShaper();
    this._waveshaper.curve = this._makeTanhCurve(256, 3);
    this._waveshaper.oversample = '2x';

    this._delayNode = ctx.createDelay(1.0);
    this._delayNode.delayTime.value = 0.25;

    this._delayWetGain = ctx.createGain();
    this._delayWetGain.gain.value = 0.2;

    this._delayDryGain = ctx.createGain();
    this._delayDryGain.gain.value = 0.8;

    this._voiceMixGain.connect(this._lowpassFilter);
    this._lowpassFilter.connect(this._waveshaper);

    this._waveshaper.connect(this._delayDryGain);
    this._delayDryGain.connect(this._analyser);

    this._waveshaper.connect(this._delayNode);
    this._delayNode.connect(this._delayWetGain);
    this._delayWetGain.connect(this._analyser);

    this._analyser.connect(ctx.destination);
  }

  _makeTanhCurve(samples, drive = 3) {
    const curve = new Float32Array(samples);
    const norm = Math.tanh(drive);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(drive * x) / norm;
    }
    return curve;
  }

  getAnalyserNode() {
    return this._analyser;
  }

  onTransient(callback) {
    this._transientCallbacks.push(callback);
  }

  static get DRONE_FREQUENCIES() {
    return [82.41, 123.47];
  }

  triggerDroneStart(voiceIndex) {
    if (!this._initialized) return;
    if (voiceIndex !== 0 && voiceIndex !== 1) return;
    if (this._droneVoices[voiceIndex] !== null) return;

    const ctx = this._ctx;
    const freq = AudioEngine.DRONE_FREQUENCIES[voiceIndex];

    const oscillator = ctx.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(freq, ctx.currentTime);

    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0, ctx.currentTime);
    gainNode.gain.linearRampToValueAtTime(0.25, ctx.currentTime + 0.04);

    oscillator.connect(gainNode);
    gainNode.connect(this._voiceMixGain);

    oscillator.start();

    this._droneVoices[voiceIndex] = { oscillator, gainNode };
  }

  triggerDroneStop(voiceIndex) {
    if (voiceIndex !== 0 && voiceIndex !== 1) return;
    const voice = this._droneVoices[voiceIndex];
    if (voice === null) return;

    const { oscillator, gainNode } = voice;
    const ctx = this._ctx;

    gainNode.gain.cancelScheduledValues(ctx.currentTime);
    gainNode.gain.setValueAtTime(gainNode.gain.value, ctx.currentTime);
    gainNode.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.6);

    oscillator.stop(ctx.currentTime + 0.65);

    this._droneVoices[voiceIndex] = null;
  }

  setBPM(bpm) {
    this._bpm = Math.max(70, Math.min(150, bpm));
    this._stepInterval = 60 / this._bpm / 2;
  }

  setScale(scaleName) {
    this._scale = scaleName;
    this._scaleFrequencies = [...SCALE_FREQUENCIES[scaleName]];
  }

  toggleStep(index) {
    if (index < 0 || index > 7) return;
    this._steps[index] = !this._steps[index];
  }

  onStepChange(callback) {
    this._stepCallbacks.push(callback);
  }

  startSequencer() {
    if (this._running || !this._initialized) return;
    this._running = true;
    this._currentStep = 0;
    this._nextStepTime = this._ctx.currentTime;
    this._scheduleAhead();
  }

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

  _scheduleAhead() {
    const lookAhead = 0.1;
    while (this._nextStepTime < this._ctx.currentTime + lookAhead) {
      this._scheduleStep(this._currentStep, this._nextStepTime);

      const stepForUI = this._currentStep;
      for (const cb of this._stepCallbacks) {
        cb(stepForUI);
      }

      this._currentStep = (this._currentStep + 1) % 8;
      this._nextStepTime += this._stepInterval;
    }

    if (this._running) {
      this._schedulerTimerId = setTimeout(() => this._scheduleAhead(), 25);
    }
  }

  _scheduleStep(stepIndex, time) {
    if (!this._steps[stepIndex]) return;

    const ctx = this._ctx;

    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0, time);
    gainNode.gain.linearRampToValueAtTime(0.35, time + 0.01);
    gainNode.gain.exponentialRampToValueAtTime(0.001, time + this._stepInterval * 0.8);

    const oscillator = ctx.createOscillator();
    oscillator.type = 'sawtooth';
    oscillator.frequency.setValueAtTime(this._scaleFrequencies[stepIndex], time);

    oscillator.connect(gainNode);
    gainNode.connect(this._voiceMixGain);

    oscillator.start(time);
    oscillator.stop(time + this._stepInterval);
  }

  setFileErrorCallback(callback) {
    this._fileErrorCallback = callback;
  }

  async loadAudioArrayBuffer(arrayBuffer) {
    if (!this._initialized) {
      await this.init();
    }

    this.stopFile();

    const bufferCopy = arrayBuffer.slice(0);
    try {
      this._fileBuffer = await this._ctx.decodeAudioData(bufferCopy);
    } catch (err) {
      throw new Error(`Could not decode audio file: ${err.message}`);
    }

    this._filePauseOffset = 0;
  }

  async loadAudioFile(file) {
    const accepted = ['audio/mpeg', 'audio/wav'];
    const nameLower = (file.name || '').toLowerCase();
    const validType = accepted.includes(file.type) || nameLower.endsWith('.mp3') || nameLower.endsWith('.wav');

    if (!validType) {
      if (this._fileErrorCallback) {
        this._fileErrorCallback(`Unsupported file type: ${file.type || 'unknown'}`);
      }
      return null;
    }

    let arrayBuffer;
    if (typeof file.arrayBuffer === 'function') {
      arrayBuffer = await file.arrayBuffer();
    } else {
      arrayBuffer = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.onerror = () => reject(new Error('FileReader error'));
        reader.readAsArrayBuffer(file);
      });
    }

    await this.loadAudioArrayBuffer(arrayBuffer);

    return {
      name: file.name || 'Untitled Track',
      type: file.type || (nameLower.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg'),
      buffer: arrayBuffer,
    };
  }

  playFile() {
    if (!this._fileBuffer || this._filePlaying) return;

    const source = this._ctx.createBufferSource();
    source.buffer = this._fileBuffer;
    source.connect(this._cleanFileGain);

    source.start(0, this._filePauseOffset);
    this._fileStartTime = this._ctx.currentTime - this._filePauseOffset;
    this._filePlaying = true;
    this._fileSource = source;

    source.onended = () => {
      if (this._fileSource === source) {
        this._filePlaying = false;
        this._filePauseOffset = 0;
        this._fileSource = null;
      }
    };
  }

  pauseFile() {
    if (!this._filePlaying) return;

    this._filePauseOffset = this._ctx.currentTime - this._fileStartTime;
    if (this._filePauseOffset < 0) this._filePauseOffset = 0;
    if (this._fileBuffer && this._filePauseOffset > this._fileBuffer.duration) {
      this._filePauseOffset = 0;
    }

    try {
      this._fileSource.stop();
    } catch (_) {}
    this._fileSource = null;
    this._filePlaying = false;
  }

  stopFile() {
    if (this._fileSource) {
      try {
        this._fileSource.stop();
      } catch (_) {}
      this._fileSource = null;
    }
    this._filePauseOffset = 0;
    this._filePlaying = false;
  }

  _detectTransients() {
    if (!this._analyser) return;

    const freqData = new Uint8Array(this._analyser.frequencyBinCount);
    this._analyser.getByteFrequencyData(freqData);

    const nyquist = this._ctx.sampleRate / 2;
    const binCount = this._analyser.frequencyBinCount;
    const lowBin  = Math.floor(20  / nyquist * binCount);
    const highBin = Math.ceil(200 / nyquist * binCount);

    let sum = 0;
    const count = highBin - lowBin;
    for (let i = lowBin; i < highBin; i++) {
      sum += freqData[i];
    }
    const currentEnergy = count > 0 ? sum / count : 0;

    this._transientWindow[this._transientWindowHead] = currentEnergy;
    this._transientWindowHead = (this._transientWindowHead + 1) % 30;

    let windowSum = 0;
    for (let i = 0; i < 30; i++) {
      windowSum += this._transientWindow[i];
    }
    const rollingAverage = windowSum / 30;

    this._frameCount++;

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
