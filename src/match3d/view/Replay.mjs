// Keeps the last few seconds of the match exactly as they were drawn, so a goal can be shown again
// from another angle. It stores where every body part and the ball were, sixty times a second.

const ramp = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Replay {
  /** `meshes` are the instanced body parts to remember; `ball` is the ball's mesh. */
  constructor(meshes, ball, { seconds = 6.5, rate = 60 } = {}) {
    this.meshes = meshes;
    this.ball = ball;
    this.offsets = [];
    let size = 0;
    for (const mesh of meshes) {
      this.offsets.push(size);
      size += mesh.instanceMatrix.array.length;
    }
    this.ballAt = size;
    this.size = size + 8; // ball position, turn and size
    this.capacity = Math.ceil(seconds * rate);
    this.every = 1 / rate;
    this.data = new Float32Array(this.capacity * this.size);
    this.times = new Float64Array(this.capacity);
    this.count = 0;
    this.next = 0;
    this.since = 0;
    this.held = false; // true once the moment worth showing has been caught, until it has been shown
    this.holdIn = -1;
    this.mark = 0;
    this.playing = null;
  }

  /** Call after everything has been posed for this frame. `time` is the view's own clock. */
  record(dt, time) {
    if (this.held || this.playing) return;
    if (this.holdIn >= 0) {
      this.holdIn -= dt;
      if (this.holdIn < 0) this.held = true;
    }
    this.since += dt;
    if (this.since < this.every) return;
    this.since = Math.min(this.since - this.every, this.every);
    const at = this.next * this.size;
    this.meshes.forEach((mesh, i) => this.data.set(mesh.instanceMatrix.array, at + this.offsets[i]));
    const b = this.ball;
    const o = at + this.ballAt;
    this.data[o] = b.position.x;
    this.data[o + 1] = b.position.y;
    this.data[o + 2] = b.position.z;
    this.data[o + 3] = b.quaternion.x;
    this.data[o + 4] = b.quaternion.y;
    this.data[o + 5] = b.quaternion.z;
    this.data[o + 6] = b.quaternion.w;
    this.data[o + 7] = b.scale.x;
    this.times[this.next] = time;
    this.next = (this.next + 1) % this.capacity;
    this.count = Math.min(this.count + 1, this.capacity);
  }

  /** Something worth showing again just happened: keep recording for `after` seconds, then hold. */
  catch(time, after = 1.1) {
    if (this.held || this.playing) return;
    this.mark = time;
    this.holdIn = after;
  }

  /** Throw away a held moment without showing it. */
  release() {
    this.held = false;
    this.holdIn = -1;
    this.playing = null;
  }

  frame(k) {
    return (this.next - this.count + k + this.capacity * 2) % this.capacity;
  }

  /** Start showing the held moment from `before` seconds ahead of it. */
  start(before = 3.1) {
    if (!this.held || this.count < 8) return false;
    const first = this.times[this.frame(0)];
    const last = this.times[this.frame(this.count - 1)];
    const from = Math.max(first, this.mark - before);
    if (last - from < 0.8) return false;
    this.playing = { t: from, from, to: last, k: 0 };
    return true;
  }

  /** Where the ball was at the first moment that will be shown. */
  ballAtStart(out) {
    const p = this.playing;
    let k = 0;
    while (k < this.count - 1 && this.times[this.frame(k)] < p.from) k += 1;
    const o = this.frame(k) * this.size + this.ballAt;
    return out.set(this.data[o], this.data[o + 1], this.data[o + 2]);
  }

  /** Move the replay on by `dt` seconds of real time and pose everything. False once it has finished. */
  advance(dt) {
    const p = this.playing;
    if (!p) return false;
    // Close to full speed for the build-up, slow motion from the shot until the ball is in the net.
    const rel = p.t - this.mark;
    const slow = ramp(-1.5, -0.8, rel) * (1 - ramp(0.4, 0.9, rel));
    p.t += dt * (0.92 - 0.5 * slow);
    if (p.t >= p.to) {
      this.release();
      return false;
    }
    while (p.k < this.count - 2 && this.times[this.frame(p.k + 1)] <= p.t) p.k += 1;
    const a = this.frame(p.k);
    const b = this.frame(p.k + 1);
    const span = this.times[b] - this.times[a];
    const w = span > 1e-6 ? Math.min(1, Math.max(0, (p.t - this.times[a]) / span)) : 0;
    const A = a * this.size;
    const B = b * this.size;
    const data = this.data;
    this.meshes.forEach((mesh, i) => {
      const arr = mesh.instanceMatrix.array;
      const o = this.offsets[i];
      for (let j = 0; j < arr.length; j += 1) arr[j] = data[A + o + j] + (data[B + o + j] - data[A + o + j]) * w;
      mesh.instanceMatrix.needsUpdate = true;
    });
    const oa = A + this.ballAt;
    const ob = B + this.ballAt;
    const ball = this.ball;
    ball.position.set(
      data[oa] + (data[ob] - data[oa]) * w,
      data[oa + 1] + (data[ob + 1] - data[oa + 1]) * w,
      data[oa + 2] + (data[ob + 2] - data[oa + 2]) * w,
    );
    // The two turns are a sixtieth of a second apart, so a straight blend is as good as the long way round.
    let dot = 0;
    for (let j = 3; j < 7; j += 1) dot += data[oa + j] * data[ob + j];
    const flip = dot < 0 ? -1 : 1;
    ball.quaternion.set(
      data[oa + 3] + (data[ob + 3] * flip - data[oa + 3]) * w,
      data[oa + 4] + (data[ob + 4] * flip - data[oa + 4]) * w,
      data[oa + 5] + (data[ob + 5] * flip - data[oa + 5]) * w,
      data[oa + 6] + (data[ob + 6] * flip - data[oa + 6]) * w,
    ).normalize();
    ball.scale.setScalar(data[oa + 7]);
    return true;
  }

  /** How far through the replay we are, 0 to 1. */
  progress() {
    const p = this.playing;
    return p ? (p.t - p.from) / Math.max(1e-6, p.to - p.from) : 1;
  }
}
