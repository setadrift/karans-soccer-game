// Every sound in the match, made in the browser as it is needed: the crowd, the thump of the ball,
// the post, the net and the referee's whistle. Nothing is downloaded.

const MUTE_KEY = "bench-to-ballon-dor-sound";
const VOLUME = 0.5;

const readMuted = () => {
  try {
    return localStorage.getItem(MUTE_KEY) === "off";
  } catch {
    return false;
  }
};

export class Sound {
  /**
   * `silent` makes one that never plays anything, for a match shown behind the menus. `context` is an
   * AudioContext that is already open (see MatchGame); without one it opens its own.
   */
  constructor({ silent = false, context = null } = {}) {
    this.muted = readMuted();
    this.ctx = null;
    this.cheer = 0.08;
    this.swell = 0; // a short lift on top of the steady level: a roar for a goal, an "ooh" for a near miss
    this.swellFade = 1;
    this.nextChant = 14;
    this.lastHit = 0;
    if (silent) {
      if (context) context.close().catch(() => {});
      return;
    }
    const AC = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
    if (!context && !AC) return;
    try {
      this.ctx = context || new AC({ latencyHint: "interactive" });
    } catch {
      return;
    }
    const ctx = this.ctx;
    // Everything is mixed on `master`, squeezed by a limiter so a goal roar on top of a whistle on top
    // of a kick can never distort, and only then turned down to the level that reaches the speakers.
    this.master = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -14;
    this.limiter.knee.value = 8;
    this.limiter.ratio.value = 6;
    this.limiter.attack.value = 0.004;
    this.limiter.release.value = 0.22;
    this.out = ctx.createGain();
    this.out.gain.value = this.muted ? 0 : VOLUME;
    this.master.connect(this.limiter).connect(this.out).connect(ctx.destination);

    // Three seconds of hiss, the raw material for the crowd and for anything that thuds or swishes.
    const length = Math.floor(ctx.sampleRate * 3);
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    let seed = 22222;
    for (let i = 0; i < length; i += 1) {
      seed = (seed * 16807) % 2147483647;
      data[i] = (seed / 2147483647) * 2 - 1;
    }

    // The crowd: the same hiss through three filters. A low rumble, the murmur of thousands of
    // voices, and the brighter band that opens up when they shout.
    this.crowd = ctx.createGain();
    this.crowd.gain.value = 0;
    this.crowd.connect(this.master);
    const layer = (type, frequency, q, rate) => {
      const source = ctx.createBufferSource();
      source.buffer = this.noise;
      source.loop = true;
      source.playbackRate.value = rate;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(this.crowd);
      source.start(0, Math.random() * 2);
      return { source, filter, gain };
    };
    this.rumble = layer("lowpass", 230, 0.5, 0.71);
    this.murmur = layer("bandpass", 640, 0.7, 1);
    this.shout = layer("bandpass", 1750, 0.85, 0.87);
    this.crowd.gain.setTargetAtTime(1, ctx.currentTime, 0.8);
  }

  /** Browsers only let sound start once the person has pressed or clicked something. */
  resume() {
    if (this.ctx && this.ctx.state === "suspended" && !this.paused) this.ctx.resume().catch(() => {});
  }

  setPaused(paused) {
    this.paused = paused;
    if (!this.ctx) return;
    if (paused) this.ctx.suspend().catch(() => {});
    else this.ctx.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? "off" : "on");
    } catch {
      // Private windows may refuse; the choice then lasts for this match only.
    }
    if (this.ctx) this.out.gain.setTargetAtTime(muted ? 0 : VOLUME, this.ctx.currentTime, 0.03);
  }

  toggleMuted() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  // ---------------------------------------------------------------- building blocks

  /** A pitched blip that slides from one note to another and dies away. */
  tone(from, to, seconds, level, { type = "sine", delay = 0, attack = 0.004 } = {}) {
    const ctx = this.ctx;
    const at = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + seconds + 0.02);
  }

  /** A burst of filtered hiss: a thud, a scuff or a swish depending on the filter. */
  burst(type, frequency, q, seconds, level, { delay = 0, attack = 0.003, to = null } = {}) {
    const ctx = this.ctx;
    const at = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, at);
    if (to) filter.frequency.exponentialRampToValueAtTime(to, at + seconds);
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(at, Math.random() * 2.5);
    source.stop(at + seconds + 0.02);
  }

  /** One blast on a referee's whistle: two notes a little apart, with the rattle of the pea. */
  blast(delay, seconds) {
    const ctx = this.ctx;
    const at = ctx.currentTime + delay;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, at);
    out.gain.exponentialRampToValueAtTime(0.075, at + 0.012);
    out.gain.setValueAtTime(0.075, at + seconds - 0.04);
    out.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    const rattle = ctx.createOscillator();
    rattle.frequency.value = 37;
    const depth = ctx.createGain();
    depth.gain.value = 0.03;
    rattle.connect(depth).connect(out.gain);
    for (const frequency of [2870, 3050]) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(frequency * 0.96, at);
      osc.frequency.exponentialRampToValueAtTime(frequency, at + 0.03);
      osc.connect(out);
      osc.start(at);
      osc.stop(at + seconds + 0.02);
    }
    out.connect(this.master);
    rattle.start(at);
    rattle.stop(at + seconds + 0.02);
  }

  /** The crowd lifts for a moment: `size` 1 is a goal, 0.4 a shot just wide. */
  lift(size, seconds) {
    this.swell = Math.max(this.swell, size);
    this.swellFade = seconds;
  }

  thump(level, pitch = 1) {
    this.tone(165 * pitch, 52 * pitch, 0.085, 0.5 * level);
    this.burst("bandpass", 1900, 0.8, 0.03, 0.22 * level);
  }

  // ---------------------------------------------------------------- the match

  /** React to something the engine reported. */
  onEvent(e) {
    if (!this.ctx || this.ctx.state !== "running") return;
    const s = e.s || 0;
    switch (e.type) {
      case "kick":
      case "shot":
        this.thump(Math.min(1, 0.3 + s / 34), e.type === "shot" ? 0.92 : 1);
        if (e.type === "shot") this.lift(0.3, 1.2);
        break;
      case "header":
        this.thump(Math.min(0.7, 0.25 + s / 40), 1.5);
        break;
      case "control":
        if (s > 0.25) this.thump(0.14 + s * 0.22, 1.25);
        break;
      case "throw":
        this.burst("bandpass", 700, 0.8, 0.07, 0.08);
        break;
      case "bounce": {
        // The ball can skip along the ground many times a second; one thud in every tenth is plenty.
        const now = this.ctx.currentTime;
        if (now - this.lastHit < 0.09) break;
        this.lastHit = now;
        this.tone(120, 60, 0.06, Math.min(0.3, 0.04 + s * 0.02));
        break;
      }
      case "post":
        this.tone(1840, 1810, 0.5, Math.min(0.3, 0.1 + s * 0.012));
        this.tone(2710, 2680, 0.32, 0.09);
        this.burst("highpass", 3000, 0.7, 0.02, 0.18);
        this.lift(0.55, 1.6);
        break;
      case "net":
        this.burst("bandpass", 3600, 0.6, 0.32, Math.min(0.2, 0.05 + s * 0.008), { to: 1500, attack: 0.02 });
        break;
      case "board":
        this.tone(130, 70, 0.1, Math.min(0.4, 0.1 + s * 0.02));
        this.burst("lowpass", 500, 0.7, 0.08, 0.2);
        break;
      case "tackle":
        this.burst("bandpass", 950, 0.9, 0.11, Math.min(0.3, 0.1 + s * 0.1));
        this.tone(140, 70, 0.06, 0.16);
        break;
      case "slide":
        this.burst("bandpass", 1300, 0.6, 0.5, 0.11, { to: 500, attack: 0.05 });
        break;
      case "block":
      case "steal":
        this.thump(0.3, 1.3);
        break;
      case "save":
        this.thump(0.55, 0.8);
        this.lift(0.6, 1.8);
        break;
      case "claim":
        this.thump(0.3, 0.9);
        break;
      case "whistle": {
        const count = Math.max(1, Math.round(s));
        for (let i = 0; i < count; i += 1) this.blast(i * 0.42, i === count - 1 && count > 1 ? 0.85 : 0.34);
        break;
      }
      case "foul":
        this.lift(0.4, 1.4);
        break;
      case "goal": {
        // The side that scored decides how big the roar is: the away end is only a corner of the ground.
        const home = e.extra && e.extra.team === 0;
        this.lift(home ? 1 : 0.5, home ? 6 : 4);
        break;
      }
      default:
        break;
    }
  }

  /** Call every frame with how lively each set of fans is (0 to 1). */
  update(dt, cheerHome, cheerAway) {
    if (!this.ctx || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    // The home fans are most of the ground, so they set most of the level.
    const steady = Math.min(1, cheerHome * 0.85 + cheerAway * 0.3);
    this.swell = Math.max(0, this.swell - dt / Math.max(0.3, this.swellFade));
    const level = Math.min(1, Math.max(steady, this.swell));
    this.cheer += (level - this.cheer) * Math.min(1, dt * (level > this.cheer ? 9 : 1.6));
    const c = this.cheer;
    // Slow drift, so the bed never sounds like a machine.
    const drift = 1 + 0.16 * Math.sin(now * 0.37) + 0.1 * Math.sin(now * 0.93 + 1.7);
    this.rumble.gain.gain.setTargetAtTime((0.2 + 0.5 * c) * drift, now, 0.2);
    this.murmur.gain.gain.setTargetAtTime((0.3 + 1.0 * c) * drift, now, 0.2);
    this.shout.gain.gain.setTargetAtTime(0.03 + 1.25 * c * c, now, 0.15);
    this.shout.filter.frequency.setTargetAtTime(1500 + 900 * c, now, 0.3);
    this.murmur.filter.frequency.setTargetAtTime(600 + 260 * c, now, 0.3);

    // Now and then, when nothing much is happening, a section starts clapping a rhythm.
    this.nextChant -= dt;
    if (this.nextChant <= 0) {
      this.nextChant = 22 + Math.random() * 20;
      if (c < 0.45) this.chant();
    }
  }

  chant() {
    const beat = 0.27;
    const pattern = [0, 2, 4, 5, 6, 8, 10, 12, 13, 14];
    for (const step of pattern) {
      for (let k = 0; k < 3; k += 1) {
        this.burst("bandpass", 1150 + Math.random() * 500, 1.4, 0.07, 0.035, { delay: 0.1 + step * beat + Math.random() * 0.035 });
      }
    }
  }

  destroy() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    this.ctx = null;
    try {
      this.out.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    } catch {
      // Already closed.
    }
    setTimeout(() => ctx.close().catch(() => {}), 200);
  }
}
