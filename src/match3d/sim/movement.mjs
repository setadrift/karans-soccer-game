// How a player's body moves: acceleration, turning, stamina and stride.
import { MOVE } from "../config.mjs";
import { angleDelta, clamp, clamp01, headingOf, lerp, smooth01, turnToward } from "../math.mjs";

/** Flat-out speed right now, after tiredness. */
export const sprintSpeed = (p) =>
  lerp(MOVE.sprintMin, MOVE.sprintMax, p.rate.speed / 10) * p.speedScale * (0.84 + 0.16 * smooth01(p.stamina / 0.3));

/** Comfortable running speed, what you get without holding sprint. */
export const runSpeed = (p) => lerp(MOVE.jog + 0.75, MOVE.run + 0.1, p.rate.speed / 10) * p.speedScale;

const STRIDES = [
  [0, 0.75],
  [1.4, 1.45],
  [3.8, 2.5],
  [6, 3.45],
  [9.4, 4.35],
];

/** Metres covered by one full stride cycle (two steps) at a given speed. */
export function strideLength(speed) {
  for (let i = 1; i < STRIDES.length; i += 1) {
    const [v1, l1] = STRIDES[i];
    if (speed <= v1) {
      const [v0, l0] = STRIDES[i - 1];
      return lerp(l0, l1, (speed - v0) / (v1 - v0));
    }
  }
  return STRIDES[STRIDES.length - 1][1];
}

/** Velocity change for one step toward the wished velocity. Shared with the look-ahead used for touches. */
function accelerate(p, vx, vz, wx, wz, pace, dt, out) {
  const wl = Math.hypot(wx, wz);
  const want = pace * Math.min(1, wl);
  const tx = wl > 1e-4 ? (wx / wl) * want : 0;
  const tz = wl > 1e-4 ? (wz / wl) * want : 0;
  const dx = tx - vx;
  const dz = tz - vz;
  const gap = Math.hypot(dx, dz);
  if (gap < 1e-5) {
    out.vx = tx;
    out.vz = tz;
    return;
  }
  const sp = Math.hypot(vx, vz);
  let a;
  if (want < 0.1) a = MOVE.brake;
  else if (dx * vx + dz * vz > 0) a = lerp(MOVE.accelLow, MOVE.accelHigh, clamp01(sp / 9));
  else a = MOVE.brake * 0.92;
  a *= p.grip;
  const step = Math.min(gap, a * dt);
  out.vx = vx + (dx / gap) * step;
  out.vz = vz + (dz / gap) * step;
}

const next = { vx: 0, vz: 0 };

/** Where the player will be after `t` seconds if they keep asking for the same thing. */
export function lookAhead(p, t, out) {
  let x = p.x;
  let z = p.z;
  let vx = p.vx;
  let vz = p.vz;
  const steps = 5;
  const h = t / steps;
  for (let i = 0; i < steps; i += 1) {
    accelerate(p, vx, vz, p.wx, p.wz, p.pace, h, next);
    x += (vx + next.vx) * 0.5 * h;
    z += (vz + next.vz) * 0.5 * h;
    vx = next.vx;
    vz = next.vz;
  }
  out.x = x;
  out.z = z;
  out.vx = vx;
  out.vz = vz;
}

export function movePlayer(p, dt) {
  const vx0 = p.vx;
  const vz0 = p.vz;
  if (p.glide) {
    // Sliding along the ground or being knocked over: legs have no say.
    const sp = Math.hypot(p.vx, p.vz);
    const s = sp > 1e-4 ? Math.max(0, sp - p.glide * dt) / sp : 0;
    p.vx *= s;
    p.vz *= s;
  } else {
    accelerate(p, p.vx, p.vz, p.wx, p.wz, p.pace, dt, next);
    p.vx = next.vx;
    p.vz = next.vz;
  }
  p.x += (vx0 + p.vx) * 0.5 * dt;
  p.z += (vz0 + p.vz) * 0.5 * dt;
  p.spd = Math.hypot(p.vx, p.vz);

  let want = p.heading;
  let rate = lerp(15, 9, clamp01(p.spd / 9));
  if (p.face !== null) {
    want = p.face;
    rate = p.faceRate;
  } else if (p.spd > 0.5) want = headingOf(p.vx, p.vz);
  else if (Math.hypot(p.wx, p.wz) > 0.2) want = headingOf(p.wx, p.wz);
  const before = p.heading;
  p.heading = turnToward(p.heading, want, rate * Math.min(1, 0.25 + Math.abs(angleDelta(p.heading, want)) * 1.4) * dt);
  p.turn = angleDelta(before, p.heading) / dt;

  if (p.spd > 0.15) p.gait += (p.spd * dt) / strideLength(p.spd);

  const effort = p.spd / 7;
  if (p.spd > MOVE.run + 0.5) p.stamina = Math.max(0, p.stamina - 0.043 * effort * effort * dt);
  else p.stamina = Math.min(1, p.stamina + (0.052 - 0.03 * clamp01(p.spd / MOVE.run)) * dt);
}

/** Rough time for a player to get to a point, allowing for which way they are already moving. */
export function timeToReach(p, x, z, top) {
  const dx = x - p.x;
  const dz = z - p.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.05) return 0;
  const along = (p.vx * dx + p.vz * dz) / d;
  const lost = 1 - Math.max(-0.6, Math.min(1, along / top));
  return d / top + 0.28 * lost * Math.min(1, d / 1.6);
}

/** Head for a point. `urge` runs from 0 (stroll) through 0.5 (run) to 1 (flat out). Eases off on arrival. */
export function steer(p, x, z, urge, near = 0.25) {
  const dx = x - p.x;
  const dz = z - p.z;
  const d = Math.hypot(dx, dz);
  if (d < near) {
    p.wx = p.wz = 0;
    p.pace = 0;
    return d;
  }
  let top;
  if (urge > 0.85) top = sprintSpeed(p);
  else if (urge > 0.5) top = lerp(runSpeed(p), sprintSpeed(p), (urge - 0.5) * 0.9);
  else top = lerp(MOVE.walk, runSpeed(p), urge * 2);
  p.wx = dx / d;
  p.wz = dz / d;
  p.pace = Math.min(top, 0.35 + Math.sqrt(14 * d));
  return d;
}

/** Be at a point in `seconds`, no sooner than needed. */
export function runTo(p, x, z, seconds) {
  const dx = x - p.x;
  const dz = z - p.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.12) {
    p.wx = p.wz = 0;
    p.pace = 0;
    return;
  }
  p.wx = dx / d;
  p.wz = dz / d;
  p.pace = clamp((d / Math.max(0.12, seconds - 0.12)) * 1.05, Math.min(3.2, d * 5), sprintSpeed(p));
}
