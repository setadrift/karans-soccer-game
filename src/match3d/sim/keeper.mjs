// Goalkeepers: where to stand, when to come out, and whether they can physically get to a shot.
import { BALL, PITCH } from "../config.mjs";
import { clamp, clamp01, headingOf, lerp } from "../math.mjs";
import { pickReceiver, startKick, startThrow } from "./actions.mjs";
import { createBall, stepBall } from "./ball.mjs";
import { carry } from "./carrier.mjs";
import { sprintSpeed, steer, timeToReach } from "./movement.mjs";

const REACH = 0.74; // arm's length plus a lean, without leaving the ground
const ghost = createBall();

const tired = (sim) => 1 - sim.fatigue() * 0.42;
const diveSpeed = (sim, p) => lerp(4.0, 5.7, p.rate.keep / 10) * sim.teams[p.team].brain.keeper * tired(sim);

/** How high a keeper can reach when `gap` metres to the side. */
const handHeight = (gap) => 2.62 - Math.max(0, gap - 0.5) * 0.3;

/**
 * Follow the ball's real flight and find the moment this keeper is best placed to stop it.
 * `margin` is how much reach they have to spare: negative means it beats them.
 */
export function planSave(sim, p, spare = 0.06) {
  Object.assign(ghost, sim.ball);
  const h = 1 / 120;
  const v = diveSpeed(sim, p);
  const gx = PITCH.halfL + 0.1;
  let best = null;
  for (let t = 0; t < 2.6; t += h) {
    stepBall(ghost, h, null);
    if (Math.abs(ghost.x) > gx) {
      if (best) best.onTarget = Math.abs(ghost.z) < PITCH.goalHalfW + 0.15 && ghost.y < PITCH.goalH + 0.12;
      return best;
    }
    const gap = Math.hypot(ghost.x - p.x, ghost.z - p.z);
    const tall = ghost.y - handHeight(gap);
    const margin = REACH + v * Math.max(0, t - spare) - gap - Math.max(0, tall) * 3;
    if (!best || margin > best.margin) best = { t, x: ghost.x, y: ghost.y, z: ghost.z, gap, margin, onTarget: false, speed: Math.hypot(ghost.vx, ghost.vz) };
  }
  return best;
}

function commit(sim, p, plan) {
  const n = Math.max(0.01, plan.gap);
  const dx = (plan.x - p.x) / n;
  const dz = (plan.z - p.z) / n;
  const reached = plan.margin >= 0;
  const need = Math.max(0, plan.gap - REACH);
  const speed = Math.min(need / Math.max(0.1, plan.t), diveSpeed(sim, p) * 1.05);
  const short = reached ? 0 : Math.min(1.2, -plan.margin);
  const standing = plan.gap < 0.85;
  p.vx = dx * speed;
  p.vz = dz * speed;
  p.glide = 0.4;
  p.act = {
    type: "dive", t: 0, at: Math.max(0.05, plan.t), end: Math.max(0.05, plan.t) + (standing ? 0.35 : 1.05), done: false,
    dx, dz, gap: plan.gap, standing, reached, margin: plan.margin, speed: plan.speed,
    // Where the hands go. If they cannot get there they fall short of it.
    x: plan.x - dx * short, y: plan.y, z: plan.z - dz * short,
    side: Math.sign(dx * Math.cos(p.heading) - dz * Math.sin(p.heading)) || 1,
  };
  p.face = p.heading;
  sim.emit("dive", p.x, 0, p.z, 1, p.id);
}

/** Penalties: pick a side as the ball is struck and hope. */
export function guessDive(sim, p, side) {
  const v = diveSpeed(sim, p);
  p.vx = 0;
  p.vz = side * v * 0.92;
  p.glide = 0.4;
  p.face = p.heading;
  p.act = {
    type: "dive", t: 0, at: 0.5, end: 1.5, done: false, guess: side, dx: 0, dz: side, gap: 2.4, standing: false, reached: false, margin: 0, speed: 24,
    x: p.x, y: 0.8, z: p.z + side * 2.4, side: Math.sign(-side * Math.sin(p.heading)) || 1,
  };
  sim.emit("dive", p.x, 0, p.z, 1, p.id);
}

/** Having guessed right, get the hands to where the ball is actually going. */
function adjustGuess(sim, p, a) {
  a.read = true;
  const plan = planSave(sim, p, 0);
  if (!plan) return;
  const right = Math.sign(plan.z - p.z) === a.guess || plan.gap < 0.7;
  const at = a.t + plan.t;
  a.at = at;
  a.end = at + 1.05;
  a.margin = plan.margin;
  a.gap = plan.gap;
  if (!right) return;
  a.reached = plan.margin >= -0.1;
  const short = a.reached ? 0 : Math.min(1.2, -plan.margin);
  a.x = plan.x;
  a.y = plan.y;
  a.z = plan.z - a.guess * short;
}

/** Called by the action clock while a dive is in progress. */
export function diveTick(sim, p, a) {
  if (a.guess && !a.read && sim.shot) adjustGuess(sim, p, a);
  if (a.t > a.at + 0.06) p.glide = 7;
  if (a.done || a.t < a.at - 0.03) return;
  const b = sim.ball;
  if (sim.held >= 0 || Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 0.62) {
    if (a.t > a.at + 0.12) a.done = true;
    return;
  }
  if (sim.owner >= 0) {
    // Smothering it at an attacker's feet.
    const c = sim.players[sim.owner];
    if (c.team === p.team) return;
    a.done = true;
    if (sim.rng.chance(clamp(0.4 + p.rate.keep * 0.045 - c.rate.dribble * 0.02, 0.2, 0.9))) {
      sim.release();
      c.cool = 0.5;
      sim.keeperCatch(p);
    }
    return;
  }
  a.done = true;
  if (!a.reached) return;
  const k = p.rate.keep;
  const pace = Math.hypot(b.vx, b.vz);
  const beaten = clamp(0.2 - a.margin * 0.34 - (k - 5) * 0.022 + (pace - 24) * 0.013, 0.015, 0.4);
  if (sim.rng.chance(beaten)) return;
  const hold = clamp(0.86 - (pace - 11) * 0.05 + a.margin * 0.16 + (k - 5) * 0.03 - (a.gap > 1.3 ? 0.22 : 0), 0.04, 0.96);
  if (sim.rng.chance(hold)) {
    sim.keeperCatch(p);
    return;
  }
  // Parried: pushed wide and away from goal.
  if (sim.shot && sim.shot.team !== p.team) sim.stats[p.team].saves += 1;
  const up = sim.teams[p.team].dir;
  const wide = Math.sign(b.z - p.z) || (sim.rng.chance(0.5) ? 1 : -1);
  const out = sim.rng.range(4, 8.5);
  const angle = sim.rng.range(0.1, 1.1);
  // At full stretch it goes round the post more often than not.
  b.vx = up * Math.sin(angle) * out * (a.gap > 1.2 && sim.rng.chance(0.62) ? -0.9 : 1);
  b.vz = wide * Math.cos(angle) * out;
  b.vy = sim.rng.range(0.6, 3.6);
  b.wx = b.wy = b.wz = 0;
  b.decel = BALL.roll;
  sim.touchedBy(p);
  sim.pass = null;
  sim.shot = null;
  sim.pathDirty = true;
  p.cool = 0.3;
  sim.emit("save", b.x, b.y, b.z, pace, p.id, { parry: true });
}

/** Coming for a high ball: jump and take it above everyone. */
export function claimTick(sim, p, a) {
  const air = clamp01(1 - Math.abs(a.t - a.at) / 0.3);
  a.y0 = a.jump * (1 - (1 - air) ** 2);
  if (a.done || a.t < a.at) return;
  a.done = true;
  const b = sim.ball;
  if (sim.owner >= 0 || sim.held >= 0 || Math.hypot(b.x - p.x, b.z - p.z) > 1.1 || b.y > 3) return;
  const crowd = clamp01(1.4 - sim.nearestOpponent(p.x, p.z, p.team));
  if (sim.rng.chance(0.72 + p.rate.keep * 0.028 - crowd * 0.14)) sim.keeperCatch(p);
  else {
    const up = sim.teams[p.team].dir;
    b.vx = up * sim.rng.range(5, 10);
    b.vz = Math.sign(b.z || 1) * sim.rng.range(2, 7);
    b.vy = sim.rng.range(2, 5);
    sim.touchedBy(p);
    sim.pass = null;
    sim.shot = null;
    sim.pathDirty = true;
    p.cool = 0.4;
    sim.emit("save", b.x, b.y, b.z, 10, p.id, { parry: true, punch: true });
  }
}

/** Keep the ball in the hands of whoever is holding it: a keeper, or someone taking a throw-in. */
export function holdInHands(sim, p, dt) {
  const b = sim.ball;
  const fx = Math.sin(p.heading);
  const fz = Math.cos(p.heading);
  let x = p.x + fx * 0.36;
  let y = p.y + 1.12;
  let z = p.z + fz * 0.36;
  let rate = 16;
  const a = p.act;
  if (sim.set?.kind === "throw") {
    // Over the head, back behind the ears, then through.
    const wind = a?.type === "throw" ? Math.sin(clamp01(a.t / a.at) * Math.PI) : 0;
    x = p.x + fx * (0.1 - wind * 0.34);
    y = 2.08 - wind * 0.12;
    z = p.z + fz * (0.1 - wind * 0.34);
    rate = 40;
  } else if (a?.type === "dive" && !a.standing) {
    x = p.x + a.dx * 0.72;
    y = lerp(a.y, 0.24, clamp01((a.t - a.at) / 0.3));
    z = p.z + a.dz * 0.72;
    rate = 30;
  } else if (a?.type === "throw") {
    const f = clamp01(a.t / a.at);
    const back = Math.sin(f * Math.PI) * 0.45;
    x = p.x + fx * (0.2 - back) + fz * -0.3;
    y = a.kind === "roll" ? lerp(1.0, 0.3, f) : 1.75;
    z = p.z + fz * (0.2 - back) - fx * -0.3;
    rate = 26;
  } else if (a?.type === "kick") {
    const f = clamp01(a.t / a.at);
    x = p.x + fx * lerp(0.4, 0.62, f);
    y = lerp(1.12, 0.42, f * f);
    z = p.z + fz * lerp(0.4, 0.62, f);
    rate = 30;
  }
  const s = 1 - Math.exp(-rate * dt);
  const ox = b.x;
  const oy = b.y;
  const oz = b.z;
  b.x += p.x - p.px + (x - b.x) * s;
  b.y += (y - b.y) * s;
  b.z += p.z - p.pz + (z - b.z) * s;
  // A save stays a save: a keeper on his line does not swing the ball back over it winding up a throw.
  if (sim.phase === "play") b.x = clamp(b.x, -PITCH.halfL + BALL.r, PITCH.halfL - BALL.r);
  b.vx = (b.x - ox) / dt;
  b.vy = (b.y - oy) / dt;
  b.vz = (b.z - oz) / dt;
  b.wx = b.wy = b.wz = 0;
}

/**
 * A save can carry a keeper into his own net, where the ball in his hands is kept on the line (above).
 * He gets back onto the pitch before doing anything else with it. True while he is on his way.
 */
export function comeOut(sim, p) {
  if (sim.phase !== "play") return false;
  const dir = sim.teams[p.team].dir;
  const line = -dir * PITCH.halfL;
  if ((p.x - line) * dir >= 0) return false;
  steer(p, line + dir * 0.5, p.z, 0.5, 0.05);
  return true;
}

// ---------------------------------------------------------------- giving it back out

/** Throw, roll or kick it out. `h` is the person aiming, or null when the computer decides. */
export function keeperPass(sim, p, h, long) {
  const team = sim.teams[p.team];
  let to = null;
  if (h) {
    const dx = h.live ? h.dx : team.dir;
    const dz = h.live ? h.dz : 0;
    to = pickReceiver(sim, p, dx, dz, long ? "lob" : "pass");
    if (long && !to) {
      startKick(sim, p, "punt", { dx, dz, to: -1, tx: p.x + dx * 48, tz: p.z + dz * 48 });
      return;
    }
  } else {
    let best = -Infinity;
    for (const m of team.players) {
      if (m === p || m.off) continue;
      const d = Math.hypot(m.x - p.x, m.z - p.z);
      const open = Math.min(12, sim.nearestOpponent(m.x, m.z, p.team));
      if (d < 6 || d > 34 || open < 4.5) continue;
      const lane = sim.laneMargin(p.x, p.z, m.x, m.z, 15, 1 - p.team);
      const score = open * 0.12 + clamp(lane, -0.5, 0.6) * 1.6 + ((m.x - p.x) * team.dir) * 0.012 - d * 0.012 + sim.rng.gauss() * 0.2;
      if (score > best) {
        best = score;
        to = m;
      }
    }
    if (best < 0.55) long = true;
    if (long) {
      let pick = -Infinity;
      for (const m of team.players) {
        if (m.off || m.line === "gk" || m.line === "def") continue;
        const d = Math.hypot(m.x - p.x, m.z - p.z);
        if (d < 26 || d > 62) continue;
        const score = Math.min(8, sim.nearestOpponent(m.x, m.z, p.team)) * 0.2 - Math.abs(d - 46) * 0.02 + sim.rng.next();
        if (score > pick) {
          pick = score;
          to = m;
        }
      }
    }
  }
  const tx = to ? to.x : p.x + team.dir * 46;
  const tz = to ? to.z : p.z * 0.5;
  const d = Math.hypot(tx - p.x, tz - p.z) || 1;
  const dx = (tx - p.x) / d;
  const dz = (tz - p.z) / d;
  if (long || !to || d > 32) {
    startKick(sim, p, "punt", { dx, dz, to: to ? to.id : -1, tx: to ? undefined : tx, tz: to ? undefined : tz });
    return;
  }
  startThrow(p, d < 19 ? "roll" : "overarm", { dx, dz, to: to.id });
}

// ---------------------------------------------------------------- thinking

function answerShot(sim, p) {
  const shot = sim.shot;
  if (p.seen !== shot) {
    p.seen = shot;
    const brain = sim.teams[p.team].brain;
    const sight = clamp01(1 - sim.nearestOpponent(shot.x, shot.z, sim.players[shot.from].team) / 2) * 0.05;
    p.reactAt = shot.at + (lerp(0.27, 0.15, p.rate.keep / 10) + sight) / brain.keeper + sim.rng.range(-0.015, 0.035);
  }
  if (sim.now < p.reactAt) {
    p.pace *= 0.5;
    return true;
  }
  const plan = planSave(sim, p);
  if (!plan || (!plan.onTarget && plan.gap > 1.4)) return false;
  const lead = 0.17 + Math.max(0, plan.gap - 0.45) / 5.4;
  if (plan.t <= lead) {
    if (plan.margin > -1.9) commit(sim, p, plan);
    return true;
  }
  // Time to shuffle across first.
  steer(p, plan.x, plan.z, 0.5, 0.05);
  p.pace = Math.min(p.pace, 4.2);
  p.face = headingOf(sim.ball.x - p.x, sim.ball.z - p.z);
  p.faceRate = 10;
  return true;
}

function claimCross(sim, p) {
  const path = sim.path;
  const top = sprintSpeed(p) * 0.86;
  const goalX = -sim.teams[p.team].dir * PITCH.halfL;
  for (let i = 3; i < 34; i += 1) {
    const y = path.y[i];
    if (y < 1.5 || y > 2.75) continue;
    const x = path.x[i];
    const z = path.z[i];
    if (Math.abs(x - goalX) > 9.5 || Math.abs(z) > 9 || Math.abs(x) > PITCH.halfL - 0.4) continue;
    const t = i * path.dt;
    const need = timeToReach(p, x, z, top) - 0.05;
    if (need > t) continue;
    // Leave it if an attacker is going to be there well before.
    if (sim.nearestOpponent(x, z, p.team) < 0.8 && t > 0.9 && p.rate.keep < 7) continue;
    if (t < 0.42) {
      p.act = { type: "claim", t: 0, at: t, end: t + 0.5, done: false, x, y, z, jump: clamp(y - 2.1, 0, 0.6), y0: 0 };
      const d = Math.hypot(x - p.x, z - p.z);
      p.wx = d > 0.05 ? (x - p.x) / d : 0;
      p.wz = d > 0.05 ? (z - p.z) / d : 0;
      p.pace = Math.min(top, d / t);
      p.queue = null;
      return true;
    }
    steer(p, x, z, 1, 0.1);
    p.face = headingOf(sim.ball.x - p.x, sim.ball.z - p.z);
    p.faceRate = 9;
    return true;
  }
  return false;
}

export function keeperThink(sim, p, dt) {
  if (p.act) return;
  const team = sim.teams[p.team];
  const rival = sim.teams[1 - p.team];
  const b = sim.ball;
  const goalX = -team.dir * PITCH.halfL;
  p.face = null;

  if (sim.held === p.id) {
    const out = !comeOut(sim, p);
    if (out) {
      p.wx = p.wz = 0;
      p.pace = 0;
    }
    p.face = team.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    p.faceRate = 4;
    if (sim.phase !== "play" || p.human >= 0) return;
    p.think -= dt;
    // He waits until he is back out, but not for ever: whatever keeps him in there, the ball goes.
    if (p.think <= 0 && (out || sim.now - p.gotAt > 4)) keeperPass(sim, p, null, false);
    return;
  }
  if (sim.owner === p.id) {
    if (p.human < 0) carry(sim, p, dt);
    return;
  }

  const bx = b.x - goalX;
  const ballDist = Math.hypot(bx, b.z);
  const loose = sim.owner < 0 && sim.held < 0;

  if (sim.phase === "play") {
    if (sim.shot && sim.shot.team !== p.team && answerShot(sim, p)) return;
    if (loose) {
      if (ballDist < 45 && sim.pass?.team !== p.team && claimCross(sim, p)) return;
      const inBox = Math.abs(p.ex - goalX) < PITCH.penDepth - 0.5 && Math.abs(p.ez) < PITCH.penHalfW - 0.5;
      const sweep = Math.abs(p.ex - goalX) < PITCH.penDepth + 9 && Math.abs(p.ez) < 18;
      const lead = rival.chaseEta - p.eta;
      const backPass = sim.pass && sim.pass.team === p.team;
      if ((inBox && lead > -0.05) || (sweep && lead > 0.35) || (backPass && sim.pass.to === p.id)) {
        if (!backPass || sim.pass.to === p.id) {
          steer(p, p.ex, p.ez, 1, 0.05);
          return;
        }
      }
    } else if (sim.owner >= 0 && sim.players[sim.owner].team !== p.team) {
      const c = sim.players[sim.owner];
      const near = Math.hypot(b.x - p.x, b.z - p.z);
      if (near < 1.75 && sim.inOwnBox(p, -0.3) && b.y < 0.9 && p.stun <= 0) {
        p.think -= dt;
        // Go down at the attacker's feet, ideally as they knock it ahead of themselves.
        const showing = Math.hypot(b.x - c.x, b.z - c.z) > 0.75;
        if (p.think <= 0 || (showing && sim.rng.chance(6 * dt))) {
          const t = 0.14;
          const x = b.x + b.vx * t;
          const z = b.z + b.vz * t;
          const gap = Math.hypot(x - p.x, z - p.z);
          commit(sim, p, { t, x, y: 0.15, z, gap, margin: 0.4, speed: 5 });
          p.think = 1.2;
          return;
        }
      } else p.think = Math.max(p.think, 0.25);
      // One on one: come out and make the goal look small.
      let covered = false;
      for (const q of team.players) {
        if (q === p || q.off || q.act?.type === "fall") continue;
        const ahead = (q.x - goalX) * team.dir;
        if (ahead < bx * team.dir + 0.5 && Math.hypot(q.x - b.x, q.z - b.z) < 6) covered = true;
      }
      if (team.rush || (!covered && ballDist < 21 && c.role !== "G")) {
        const close = clamp(ballDist * 0.62, 1.5, 11);
        const x = goalX + (bx / ballDist) * close;
        const z = (b.z / ballDist) * close;
        steer(p, team.rush ? b.x : x, team.rush ? b.z : z, 1, 0.1);
        if (!team.rush) p.pace = Math.min(p.pace, 5.6);
        p.face = headingOf(b.x - p.x, b.z - p.z);
        p.faceRate = 9;
        return;
      }
    }
  }

  // Default: on the line from the middle of the goal to the ball, further out when it is further away.
  const out = Math.min(ballDist * 0.38, 1.1 + ballDist * 0.092);
  const x = goalX + (bx / Math.max(1, ballDist)) * out;
  const z = clamp((b.z / Math.max(1, ballDist)) * out, -3.3, 3.3);
  const d = Math.hypot(x - p.x, z - p.z);
  steer(p, x, z, d > 4 ? 0.7 : 0.45, 0.12);
  if (d < 4) {
    p.pace = Math.min(p.pace, 3.6);
    p.face = headingOf(b.x - p.x, b.z - p.z);
    p.faceRate = 8;
  }
}
