// Small maths helpers shared by the simulation and the view.

export const TAU = Math.PI * 2;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => clamp01((v - a) / (b - a));
export const smooth01 = (t) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};
export const smoothstep = (a, b, v) => smooth01((v - a) / (b - a));

/** Frame-rate independent approach: `rate` is how many times per second the gap shrinks by e. */
export const damp = (from, to, rate, dt) => to + (from - to) * Math.exp(-rate * dt);

export function wrapAngle(a) {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  else if (r < -Math.PI) r += TAU;
  return r;
}

export const angleDelta = (from, to) => wrapAngle(to - from);
export const dampAngle = (from, to, rate, dt) => from + angleDelta(from, to) * (1 - Math.exp(-rate * dt));

export function turnToward(from, to, maxStep) {
  const d = angleDelta(from, to);
  return Math.abs(d) <= maxStep ? to : from + Math.sign(d) * maxStep;
}

/** Heading convention used everywhere: 0 faces +z, positive turns toward +x (matches three.js rotation.y). */
export const headingOf = (x, z) => Math.atan2(x, z);

export const dist2d = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

/** Distance from point P to segment AB on the ground, plus how far along AB the closest point is (0..1). */
export function segmentDistance(px, pz, ax, az, bx, bz, out) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 1e-9 ? clamp01(((px - ax) * dx + (pz - az) * dz) / len2) : 0;
  if (out) out.t = t;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Seeded random numbers, so a simulated match can be replayed exactly. */
export function createRng(seed = 1) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    /** Roughly bell-shaped, mean 0, standard deviation about 1. */
    gauss: () => (next() + next() + next() + next() - 2) * 1.732,
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}
