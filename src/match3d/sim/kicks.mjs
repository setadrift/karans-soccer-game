// Works out how hard and which way to kick so the ball ends up where the player meant.
import { BALL } from "../config.mjs";
import { clamp } from "../math.mjs";
import { flyStep } from "./ball.mjs";

const A = BALL.roll;
const K = BALL.drag;
const RATIO = A / K;
const ROOT = Math.sqrt(A * K);
const INV = Math.sqrt(K / A);

/** Kick speed for a rolling ball to cover `dist` and still be moving at `arrive`. */
export const rollSpeedFor = (dist, arrive) =>
  Math.sqrt(Math.max(0, (arrive * arrive + RATIO) * Math.exp(2 * K * dist) - RATIO));

/** Speed left after rolling `dist` from `v0`. Zero if it stops short. */
export const rollSpeedAt = (v0, dist) =>
  Math.sqrt(Math.max(0, (v0 * v0 + RATIO) * Math.exp(-2 * K * dist) - RATIO));

/** Time for a rolling ball to cover `dist` from `v0`. Infinity if it stops short. */
export function rollTime(v0, dist) {
  const v1 = rollSpeedAt(v0, dist);
  if (v1 <= 0.05) return Infinity;
  return (Math.atan(v0 * INV) - Math.atan(v1 * INV)) / ROOT;
}

const probe = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0 };

/** Fly a test ball along +x until it drops to `endY`. Reports how far it got and how long it took. */
function flightRange(speed, angle, spin, startY, endY, out) {
  probe.x = 0;
  probe.y = startY;
  probe.z = 0;
  probe.vx = Math.cos(angle) * speed;
  probe.vy = Math.sin(angle) * speed;
  probe.vz = 0;
  probe.wx = probe.wy = 0;
  probe.wz = spin;
  const h = 1 / 60;
  let t = 0;
  while (t < 5) {
    const y = probe.y;
    const x = probe.x;
    flyStep(probe, h);
    t += h;
    if (probe.vy < 0 && probe.y <= endY) {
      const f = y - probe.y > 1e-6 ? clamp((y - endY) / (y - probe.y), 0, 1) : 1;
      out.range = x + (probe.x - x) * f;
      out.time = t - h * (1 - f);
      return;
    }
  }
  out.range = probe.x;
  out.time = t;
}

const trial = { range: 0, time: 0 };

/**
 * Lofted kick from (ax, ay, az) that comes down through height `by` above (bx, bz).
 * Returns launch velocity, backspin and flight time.
 */
export function solveLob(ax, ay, az, bx, by, bz, angle, backspin = 18) {
  const dx = bx - ax;
  const dz = bz - az;
  const dist = Math.max(0.5, Math.hypot(dx, dz));
  let lo = 4;
  let hi = 42;
  for (let i = 0; i < 16; i += 1) {
    const mid = (lo + hi) / 2;
    flightRange(mid, angle, backspin, ay, by, trial);
    if (trial.range < dist) lo = mid;
    else hi = mid;
  }
  const speed = (lo + hi) / 2;
  flightRange(speed, angle, backspin, ay, by, trial);
  const ux = dx / dist;
  const uz = dz / dist;
  const flat = Math.cos(angle) * speed;
  return {
    vx: ux * flat,
    vy: Math.sin(angle) * speed,
    vz: uz * flat,
    // Backspin axis is sideways to the direction of travel.
    wx: -uz * backspin,
    wy: 0,
    wz: ux * backspin,
    time: trial.time,
    speed,
  };
}

/**
 * Driven shot from (ax, ay, az) that passes through (gx, ty, tz) at roughly `speed`.
 * `curl` is sidespin in rad/s: the aim is corrected so the bend ends on target.
 */
export function solveShot(ax, ay, az, gx, ty, tz, speed, curl = 0, topspin = 0) {
  let aimY = ty;
  let aimZ = tz;
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let wx = 0;
  let wz = 0;
  let time = 0;
  const dir = Math.sign(gx - ax) || 1;
  for (let iter = 0; iter < 6; iter += 1) {
    const dx = gx - ax;
    const dy = aimY - ay;
    const dz = aimZ - az;
    const len = Math.hypot(dx, dy, dz) || 1;
    vx = (dx / len) * speed;
    vy = (dy / len) * speed;
    vz = (dz / len) * speed;
    const flat = Math.hypot(vx, vz) || 1;
    wx = (vz / flat) * topspin;
    wz = -(vx / flat) * topspin;
    Object.assign(probe, { x: ax, y: ay, z: az, vx, vy, vz, wx, wy: curl, wz });
    const h = 1 / 90;
    time = 0;
    while ((gx - probe.x) * dir > 0 && time < 3) {
      flyStep(probe, h);
      if (probe.y < BALL.r) {
        probe.y = BALL.r;
        if (probe.vy < 0) probe.vy *= -0.55;
      }
      time += h;
    }
    const errY = ty - probe.y;
    const errZ = tz - probe.z;
    if (Math.abs(errY) < 0.03 && Math.abs(errZ) < 0.03) break;
    aimY += errY * 0.9;
    aimZ += errZ * 0.9;
  }
  return { vx, vy, vz, wx, wy: curl, wz, time };
}
