const SOUND_FILES = Object.freeze({
  kick: "assets/audio/kick.wav",
  pass: "assets/audio/pass.wav",
  tackle: "assets/audio/tackle.wav",
  save: "assets/audio/save.wav",
  post: "assets/audio/post.wav",
  goal: "assets/audio/goal.wav",
  crowd: "assets/audio/crowd-loop.ogg",
});

const FALLBACK_TONES = Object.freeze({
  kick: [180, 520],
  pass: [420, 620],
  tackle: [130, 250],
  save: [260, 360],
  post: [760, 430],
  goal: [440, 880],
});

export class MatchAudio {
  constructor(target = typeof window !== "undefined" ? window : null) {
    this.target = target;
    this.AudioContext = target?.AudioContext || target?.webkitAudioContext || null;
    this.context = null;
    this.buffers = new Map();
    this.loading = new Map();
    this.unlocked = false;
    this.enabled = Boolean(this.AudioContext);
    this.ambienceRequested = false;
    this.ambienceVolume = 0.018;
    this.ambienceSource = null;
    this.ambienceGain = null;
    this.unlock = this.unlock.bind(this);
    if (target?.addEventListener) {
      target.addEventListener("pointerdown", this.unlock, { once: true });
      target.addEventListener("keydown", this.unlock, { once: true });
    }
  }

  async unlock() {
    if (!this.enabled || this.unlocked) return false;
    try {
      this.context = this.context || new this.AudioContext();
      await this.context.resume?.();
      this.unlocked = true;
      if (this.ambienceRequested) this.startAmbience(this.ambienceVolume);
      return true;
    } catch (error) {
      return false;
    }
  }

  async load(name) {
    if (!this.context || !SOUND_FILES[name]) return null;
    if (this.buffers.has(name)) return this.buffers.get(name);
    if (this.loading.has(name)) return this.loading.get(name);

    const pending = fetch(SOUND_FILES[name])
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .then((bytes) => (bytes ? this.context.decodeAudioData(bytes) : null))
      .then((buffer) => {
        if (buffer) this.buffers.set(name, buffer);
        return buffer;
      })
      .catch(() => null);
    this.loading.set(name, pending);
    return pending;
  }

  play(name, volume = 0.045) {
    if (!this.enabled) return false;
    try {
      if (!this.context) this.context = new this.AudioContext();
      this.context.resume?.();
      const buffer = this.buffers.get(name);
      if (buffer) this.playBuffer(buffer, volume);
      else {
        this.load(name);
        this.playTone(name, volume * 0.7);
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  async startAmbience(volume = 0.018) {
    this.ambienceRequested = true;
    this.ambienceVolume = volume;
    if (!this.enabled || this.ambienceSource) return false;
    try {
      if (!this.context) this.context = new this.AudioContext();
      await this.context.resume?.();
      const buffer = await this.load("crowd");
      this.playAmbienceBuffer(buffer || this.createSyntheticCrowdBuffer(), volume);
      return true;
    } catch (error) {
      return false;
    }
  }

  playAmbienceBuffer(buffer, volume) {
    if (!buffer || this.ambienceSource) return;
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    gain.gain.value = volume;
    source.buffer = buffer;
    source.loop = true;
    source.connect(gain);
    gain.connect(this.context.destination);
    source.start();
    this.ambienceSource = source;
    this.ambienceGain = gain;
  }

  createSyntheticCrowdBuffer() {
    if (!this.context?.createBuffer) return null;
    const duration = 2;
    const sampleRate = this.context.sampleRate || 44100;
    const buffer = this.context.createBuffer(1, sampleRate * duration, sampleRate);
    const channel = buffer.getChannelData(0);
    let slowWave = 0;
    for (let index = 0; index < channel.length; index += 1) {
      slowWave = slowWave * 0.985 + (Math.random() * 2 - 1) * 0.015;
      channel[index] = slowWave * 0.35 + (Math.random() * 2 - 1) * 0.035;
    }
    return buffer;
  }

  playBuffer(buffer, volume) {
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    gain.gain.value = volume;
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(this.context.destination);
    source.start();
  }

  playTone(name, volume) {
    const pair = FALLBACK_TONES[name] || FALLBACK_TONES.kick;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    const now = this.context.currentTime;
    oscillator.type = name === "post" || name === "tackle" ? "square" : "triangle";
    oscillator.frequency.setValueAtTime(pair[0], now);
    oscillator.frequency.exponentialRampToValueAtTime(pair[1], now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    oscillator.connect(gain);
    gain.connect(this.context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.24);
  }

  destroy() {
    if (this.target?.removeEventListener) {
      this.target.removeEventListener("pointerdown", this.unlock);
      this.target.removeEventListener("keydown", this.unlock);
    }
    this.ambienceSource?.stop?.();
    this.ambienceSource = null;
    this.ambienceGain = null;
    this.context?.close?.();
    this.context = null;
  }
}
