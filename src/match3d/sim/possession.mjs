// Who has the ball, and how it moves while someone is running with it.
//
// The ball is never glued to a player. Each touch knocks it to where the player's next stride will
// be, it slows on the grass, and the player catches it up. Turning brings the next touch forward.
import { BALL, TOUCH } from "../config.mjs";
import { clamp, clamp01, lerp } from "../math.mjs";
import { lookAhead, strideLength } from "./movement.mjs";

const DRIBBLE_DECEL = 8;
const TOUCH_PHASE = 0.37; // where in a half-stride the swinging foot comes through
const ahead = { x: 0, z: 0, vx: 0, vz: 0 };

export const createTouch = () => ({ since: 1, at: 0, wait: 0, dirX: 1, dirZ: 0, foot: 1, lead: 0.5 });

function leadFor(p) {
  const loose = 1 - p.rate.dribble / 10;
  const quick = clamp01((p.spd - 5.4) / 3);
  return 0.4 + p.spd * 0.03 + quick * (0.12 + loose * 0.38);
}

/** Speed needed to roll `dist` in `t` seconds while slowing at the dribbling rate. */
function pushSpeed(dist, t) {
  const v = dist / t + DRIBBLE_DECEL * t * 0.5;
  return v < DRIBBLE_DECEL * t ? Math.sqrt(2 * DRIBBLE_DECEL * dist) : v;
}

export function touchBall(sim, p, dirX, dirZ, soften = 0) {
  const b = sim.ball;
  const k = sim.touch;
  const spd = Math.max(p.spd, Math.min(p.pace, 2.6));
  const perSecond = spd / strideLength(spd);
  const gap = spd > 5.6 ? 0.72 : 0.3;
  const next = Math.ceil((p.gait + gap - TOUCH_PHASE) * 2) / 2 + TOUCH_PHASE;
  const t = clamp((next - p.gait) / perSecond, 0.17, 0.58);
  lookAhead(p, t, ahead);
  const lead = leadFor(p) + soften;
  const err = sim.rng.gauss() * 0.05 * (1 - p.rate.dribble / 12);
  const tx = ahead.x + (dirX - dirZ * err) * lead - b.x;
  const tz = ahead.z + (dirZ + dirX * err) * lead - b.z;
  const dist = Math.hypot(tx, tz);
  const v = dist > 0.02 ? pushSpeed(dist, t) : 0;
  b.vx = dist > 0.02 ? (tx / dist) * v : 0;
  b.vz = dist > 0.02 ? (tz / dist) * v : 0;
  if (b.y < 0.6) b.vy = Math.min(b.vy, 0) * 0.1;
  b.wy = 0;
  b.decel = DRIBBLE_DECEL;
  k.since = 0;
  k.at = next;
  k.wait = t;
  k.dirX = dirX;
  k.dirZ = dirZ;
  k.lead = lead;
  k.foot = Math.round((next - TOUCH_PHASE) * 2) % 2 === 0 ? -1 : 1;
}

/** One step of running with the ball. */
export function dribble(sim, p, dt) {
  const b = sim.ball;
  const k = sim.touch;
  const dist = Math.hypot(b.x - p.x, b.z - p.z);
  k.since += dt;
  k.wait -= dt;
  if (dist > TOUCH.loseAt) {
    sim.release();
    return;
  }
  const faceX = Math.sin(p.heading);
  const faceZ = Math.cos(p.heading);
  if (b.y > 0.45) {
    // Coming down off the chest or thigh: stay over it until it drops.
    const pull = 1 - Math.exp(-10 * dt);
    b.vx += ((p.x + faceX * 0.42 - b.x) * 6 + p.vx - b.vx) * pull;
    b.vz += ((p.z + faceZ * 0.42 - b.z) * 6 + p.vz - b.vz) * pull;
    k.wait = 0;
    return;
  }
  const wish = Math.hypot(p.wx, p.wz);
  const moving = wish > 0.15 && p.pace > 0.5;
  if (!moving && p.spd < 1.4) {
    const pull = 1 - Math.exp(-14 * dt);
    b.vx += ((p.x + faceX * 0.42 - b.x) * 7 + p.vx - b.vx) * pull;
    b.vz += ((p.z + faceZ * 0.42 - b.z) * 7 + p.vz - b.vz) * pull;
    b.decel = 1;
    k.at = p.gait;
    k.wait = 0;
    k.dirX = faceX;
    k.dirZ = faceZ;
    return;
  }
  const dirX = moving ? p.wx / wish : faceX;
  const dirZ = moving ? p.wz / wish : faceZ;
  const turned = dirX * k.dirX + dirZ * k.dirZ < 0.92;
  const due = p.gait >= k.at || k.wait <= -0.04;
  if (dist < TOUCH.reach + 0.25 && ((turned && k.since > 0.1) || (due && k.since > 0.13))) {
    touchBall(sim, p, dirX, dirZ);
    return;
  }
  // Between touches, bend the roll slightly so the ball still meets the next stride if the run curves.
  const tau = Math.max(0.05, k.wait);
  lookAhead(p, tau, ahead);
  const tx = ahead.x + dirX * k.lead - b.x;
  const tz = ahead.z + dirZ * k.lead - b.z;
  const d = Math.hypot(tx, tz);
  if (d < 0.02) return;
  const v = pushSpeed(d, tau);
  const dvx = (tx / d) * v - b.vx;
  const dvz = (tz / d) * v - b.vz;
  const dv = Math.hypot(dvx, dvz);
  const limit = (11 + p.rate.dribble * 1.6) * dt;
  const s = dv > limit ? limit / dv : 1;
  b.vx += dvx * s;
  b.vz += dvz * s;
}

/** Draw the ball to the kicking foot during a wind-up so contact happens where the leg swings. */
export function gatherForKick(sim, p, act, dt) {
  const b = sim.ball;
  const left = Math.max(0.03, act.at - act.t);
  const tx = p.x + p.vx * left + act.dx * 0.5 - b.x;
  const tz = p.z + p.vz * left + act.dz * 0.5 - b.z;
  const pull = 1 - Math.exp(-22 * dt);
  b.vx += (tx / left - b.vx) * pull;
  b.vz += (tz / left - b.vz) * pull;
  if (b.y > 0.4 && b.vy < 0) b.vy *= 1 - 4 * dt;
  b.decel = 1;
}

/** An opponent who gets a foot to the ball before its carrier simply takes it. */
export function contest(sim) {
  const owner = sim.players[sim.owner];
  const b = sim.ball;
  if (b.y > 1.1) return;
  const own = Math.hypot(b.x - owner.x, b.z - owner.z);
  let best = null;
  let bestGap = Infinity;
  for (const q of sim.teams[1 - owner.team].players) {
    if (q.off || q.stun > 0 || q.cool > 0 || q.role === "G" || (q.act && q.act.type !== "tackle")) continue;
    const d = Math.hypot(b.x - q.x, b.z - q.z);
    const brain = sim.teams[q.team].brain;
    const reach = q.human >= 0 ? 0.62 + q.rate.defense * 0.022 : (0.3 + q.rate.defense * 0.03) * (0.55 + brain.tackle * 0.5);
    if (d < reach && d < own * 0.95 + 0.04 && d < bestGap) {
      best = q;
      bestGap = d;
    }
  }
  if (!best) return;
  owner.cool = 0.4;
  owner.stun = Math.max(owner.stun, 0.12);
  sim.stats[best.team].tacklesWon += 1;
  sim.emit("steal", b.x, b.y, b.z, 1, best.id);
  sim.gain(best);
}

/** A free ball goes to whoever reaches it first. Nobody is ever locked out except the last kicker, briefly. */
export function collect(sim) {
  const b = sim.ball;
  if (b.y > TOUCH.chestHeight) return;
  const pass = sim.pass;
  const shot = sim.shot;
  let best = null;
  let bestScore = Infinity;
  let bestDist = 0;
  let bestSpeed = 0;
  for (const p of sim.players) {
    if (p.off || p.stun > 0 || p.cool > 0) continue;
    if (p.act && (p.act.type === "fall" || p.act.type === "dive" || p.act.type === "slide" || p.act.type === "header")) continue;
    const dx = b.x - p.x;
    const dz = b.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > 1.7) continue;
    const mine = pass && pass.to === p.id;
    const favoured = mine || p.human >= 0;
    const rel = Math.hypot(b.vx - p.vx, b.vz - p.vz);
    let reach = favoured ? TOUCH.receiverControl : TOUCH.control;
    if (!mine && rel > 12) reach = lerp(reach, 0.52, clamp01((rel - 12) / 9));
    if (b.y > TOUCH.trapHeight) reach = Math.min(reach, 0.7);
    if (d > reach) continue;
    // Let a pass run through to the player it was meant for.
    if (pass && !mine && p.team === pass.team && sim.now - pass.at < 0.9 && p.id !== pass.from) {
      const target = sim.players[pass.to];
      if (target && Math.hypot(target.x - b.x, target.z - b.z) > 2.5) continue;
    }
    if (shot && p.team === shot.team && sim.now - shot.at < 0.7 && rel > 11) continue;
    const score = d - (mine ? 0.4 : 0) - (p.human >= 0 ? 0.12 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = p;
      bestDist = d;
      bestSpeed = rel;
    }
  }
  if (!best) return;
  const p = best;
  const mine = pass && pass.to === p.id;
  const fast = bestSpeed > 14.5 && !mine;
  const keeperHands = p.role === "G" && sim.inOwnBox(p) && !(pass && pass.team === p.team);
  if (keeperHands && b.y < 2) {
    if (bestSpeed < 20 || sim.rng.chance(0.35 + p.rate.keep * 0.05)) sim.keeperCatch(p);
    else deflect(sim, p, 0.4);
    return;
  }
  if (fast && sim.rng.next() > 0.12 + p.rate.defense * 0.035) {
    deflect(sim, p, 0.32);
    return;
  }
  sim.gain(p, bestDist, bestSpeed);
}

/** The ball cannons off someone who could not control it. */
export function deflect(sim, p, keep) {
  const b = sim.ball;
  const speed = Math.hypot(b.vx, b.vz);
  const nx = b.x - p.x;
  const nz = b.z - p.z;
  const n = Math.hypot(nx, nz) || 1;
  const angle = Math.atan2(nz, nx) + sim.rng.gauss() * 0.55;
  const out = speed * keep;
  b.vx = Math.cos(angle) * out + p.vx * 0.25;
  b.vz = Math.sin(angle) * out + p.vz * 0.25;
  b.vy = sim.rng.range(0.4, 2.8) * clamp01(speed / 22) * 1.6;
  b.wy = sim.rng.gauss() * 10;
  b.decel = BALL.roll;
  p.cool = 0.22;
  if (sim.shot && sim.shot.team !== p.team) sim.stats[p.team].blocks += 1;
  sim.touchedBy(p);
  sim.pass = null;
  sim.shot = null;
  sim.emit("block", b.x, b.y, b.z, speed, p.id);
}
