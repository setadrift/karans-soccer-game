// Everything a player does in one go: kicks, headers, tackles, slides and falls.
import { BALL, PITCH, TOUCH } from "../config.mjs";
import { angleDelta, clamp, clamp01, headingOf, lerp, TAU } from "../math.mjs";
import { rollSpeedFor, rollTime, solveLob, solveShot } from "./kicks.mjs";
import { claimTick, diveTick } from "./keeper.mjs";
import { sprintSpeed, timeToReach } from "./movement.mjs";
import { gatherForKick } from "./possession.mjs";

// Seconds from pressing the button to touching the ball, and to being free again.
const KICK_TIMES = {
  pass: [0.085, 0.32],
  through: [0.095, 0.34],
  lob: [0.125, 0.46],
  cross: [0.13, 0.5],
  clear: [0.12, 0.48],
  shot: [0.135, 0.56],
  punt: [0.3, 0.8],
};

export function startKick(sim, p, kind, spec) {
  const [at, end] = KICK_TIMES[kind];
  const heading = headingOf(spec.dx, spec.dz);
  // Turning to hit it the other way takes longer, but a pass is always away within 0.14 s of the button.
  const turn = Math.max(0, Math.abs(angleDelta(p.heading, heading)) - 1.1) * 0.055;
  const swing = kind === "pass" || kind === "through" ? Math.min(turn, 0.14 - at) : turn;
  const b = sim.ball;
  const side = -(b.x - p.x) * Math.cos(p.heading) + (b.z - p.z) * Math.sin(p.heading);
  p.act = {
    type: "kick", kind, t: 0, at: at + swing, end: end + swing, done: false,
    foot: side < -0.1 ? -1 : 1, heading, power: 0.5, to: -1, first: false, ...spec,
  };
  p.queue = null;
  return p.act;
}

// ---------------------------------------------------------------- choosing who to pass to

/** The team-mate a human most likely means, given the way they are pointing. */
export function pickReceiver(sim, p, dx, dz, kind) {
  let best = null;
  let bestScore = -Infinity;
  const dir = sim.teams[p.team].dir;
  const wide = kind === "through" ? 1.25 : 1.05;
  for (const m of sim.teams[p.team].players) {
    if (m === p || m.off || m.stun > 0.4) continue;
    const mx = m.x + m.vx * 0.55 - p.x + (kind === "through" ? dir * 5 : 0);
    const mz = m.z + m.vz * 0.55 - p.z;
    const d = Math.hypot(mx, mz);
    if (d < 2.5 || d > (kind === "pass" ? 44 : 58)) continue;
    const off = Math.acos(clamp((mx * dx + mz * dz) / d, -1, 1));
    if (off > wide) continue;
    const ideal = kind === "lob" ? 26 : kind === "through" ? 18 : 13;
    let score = 1 - (off / wide) ** 2 * 1.9;
    score -= Math.abs(d - ideal) / (d > ideal ? 48 : 30);
    score += Math.min(6, sim.nearestOpponent(m.x, m.z, p.team)) * 0.045;
    if (kind === "pass") score += clamp(sim.laneMargin(p.x, p.z, p.x + mx, p.z + mz, 14, 1 - p.team), -0.5, 0.4) * 0.7;
    if (kind === "through") score += clamp01((mx * dir) / 25) * 0.7 - (sim.offsideNow(m) ? 0.9 : 0);
    if (m.role === "G") score -= 0.75;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

// ---------------------------------------------------------------- striking the ball

function send(sim, p, v, pass) {
  const b = sim.ball;
  b.vx = v.vx;
  b.vy = v.vy;
  b.vz = v.vz;
  b.wx = v.wx || 0;
  b.wy = v.wy || 0;
  b.wz = v.wz || 0;
  b.decel = BALL.roll;
  if (b.y < BALL.r) b.y = BALL.r;
  sim.release();
  sim.touchedBy(p);
  p.cool = TOUCH.selfCooldown;
  sim.shot = null;
  sim.pass = null;
  if (pass) sim.passMade(p, pass);
  sim.pathDirty = true;
}

/** Aim spread, in radians, for a pass. Tight control, a clear body shape and time all help. */
function passError(sim, p, act) {
  const brain = sim.teams[p.team].brain;
  const pressure = clamp01(1.6 - sim.nearestOpponent(p.x, p.z, p.team)) * 0.6;
  const human = p.human >= 0 ? 0.7 : brain.aim;
  return 0.032 * (1.65 - p.rate.pass / 10) * (1 + pressure + (act.first ? 0.45 : 0)) * human;
}

const rotate = (x, z, a) => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - z * s, x * s + z * c];
};

function kickPass(sim, p, act) {
  const b = sim.ball;
  const m = act.to >= 0 ? sim.players[act.to] : null;
  let tx;
  let tz;
  let arrive = 8;
  if (m) {
    tx = m.x;
    tz = m.z;
    for (let i = 0; i < 4; i += 1) {
      const d = Math.hypot(tx - b.x, tz - b.z);
      arrive = clamp(6.6 + d * 0.11, 7, 10.5);
      const t = Math.min(1.35, rollTime(rollSpeedFor(d, arrive), d));
      tx = m.x + m.vx * t * 0.82;
      tz = m.z + m.vz * t * 0.82;
    }
  } else {
    const reach = 15;
    tx = b.x + act.dx * reach;
    tz = b.z + act.dz * reach;
    arrive = 4;
  }
  tx = clamp(tx, -PITCH.halfL + 0.8, PITCH.halfL - 0.8);
  tz = clamp(tz, -PITCH.halfW + 0.7, PITCH.halfW - 0.7);
  const d = Math.max(1, Math.hypot(tx - b.x, tz - b.z));
  const v0 = Math.min(26, rollSpeedFor(d, arrive) * (1 + sim.rng.gauss() * 0.025));
  const [ux, uz] = rotate((tx - b.x) / d, (tz - b.z) / d, sim.rng.gauss() * passError(sim, p, act));
  send(sim, p, { vx: ux * v0, vy: b.y > 0.3 ? 0.4 : 0, vz: uz * v0 }, { to: act.to, kind: "pass", x: tx, z: tz, free: act.free });
  sim.emit("kick", b.x, b.y, b.z, v0, p.id);
}

function kickThrough(sim, p, act) {
  const b = sim.ball;
  const m = act.to >= 0 ? sim.players[act.to] : null;
  const team = sim.teams[p.team];
  if (!m) {
    kickPass(sim, p, act);
    return;
  }
  let { tx, tz } = act;
  if (tx === undefined) {
    // Slide it into the space ahead of the runner: toward goal, pulled a little toward where the kicker aims.
    let gx = team.dir * PITCH.halfL - m.x;
    let gz = -m.z * 0.55;
    const g = Math.hypot(gx, gz) || 1;
    gx = gx / g + act.dx * 0.35;
    gz = gz / g + act.dz * 0.35;
    const n = Math.hypot(gx, gz) || 1;
    const lead = Math.min(Math.max(3, PITCH.halfL - 4 - m.x * team.dir), 7 + m.spd * 0.75);
    tx = clamp(m.x + (gx / n) * lead, -PITCH.halfL + 3, PITCH.halfL - 3);
    tz = clamp(m.z + (gz / n) * lead, -PITCH.halfW + 1.5, PITCH.halfW - 1.5);
  }
  const d = Math.max(2, Math.hypot(tx - b.x, tz - b.z));
  const meet = timeToReach(m, tx, tz, sprintSpeed(m)) * 0.98;
  let v0 = 9;
  while (v0 < 25 && rollTime(v0, d) > meet) v0 += 0.4;
  const blocked = sim.laneMargin(b.x, b.z, tx, tz, v0, 1 - p.team) < -0.05;
  const err = sim.rng.gauss() * passError(sim, p, act);
  if (blocked && d > 13) {
    const lob = solveLob(b.x, b.y, b.z, tx, BALL.r, tz, 0.52, 26);
    const [vx, vz] = rotate(lob.vx, lob.vz, err);
    send(sim, p, { ...lob, vx, vz }, { to: act.to, kind: "through", x: tx, z: tz });
    sim.emit("kick", b.x, b.y, b.z, lob.speed, p.id);
    return;
  }
  const [ux, uz] = rotate((tx - b.x) / d, (tz - b.z) / d, err);
  send(sim, p, { vx: ux * v0, vy: 0, vz: uz * v0 }, { to: act.to, kind: "through", x: tx, z: tz });
  sim.emit("kick", b.x, b.y, b.z, v0, p.id);
}

function kickLob(sim, p, act) {
  const b = sim.ball;
  const cross = act.kind === "cross";
  const m = act.to >= 0 ? sim.players[act.to] : null;
  let tx = act.tx;
  let tz = act.tz;
  let endY = cross ? 1.75 : 0.9;
  let angle = act.angle || (cross ? 0.38 : 0.6);
  if (tx === undefined) {
    if (m) {
      tx = m.x;
      tz = m.z;
      for (let i = 0; i < 3; i += 1) {
        const lob = solveLob(b.x, b.y, b.z, tx, endY, tz, angle);
        const t = Math.min(1.9, lob.time);
        tx = m.x + m.vx * t * 0.7;
        tz = m.z + m.vz * t * 0.7;
      }
    } else {
      tx = b.x + act.dx * 32;
      tz = b.z + act.dz * 32;
      endY = BALL.r;
    }
  }
  tx = clamp(tx, -PITCH.halfL + 1.5, PITCH.halfL - 1.5);
  tz = clamp(tz, -PITCH.halfW + 1, PITCH.halfW - 1);
  const d = Math.hypot(tx - b.x, tz - b.z);
  if (!act.angle && d < 14) angle = 0.72;
  const lob = solveLob(b.x, b.y, b.z, tx, endY, tz, angle, cross ? 10 : 20);
  const err = sim.rng.gauss() * passError(sim, p, act) * 1.25;
  const pace = 1 + sim.rng.gauss() * 0.022;
  const [vx, vz] = rotate(lob.vx * pace, lob.vz * pace, err);
  // Crosses whip in toward the goal.
  const curl = cross ? Math.sign(tz - b.z || 1) * sim.teams[p.team].dir * 12 : 0;
  send(sim, p, { ...lob, vx, vy: lob.vy * pace, vz, wy: curl }, { to: act.to, kind: act.kind, x: tx, z: tz, free: act.free });
  sim.emit("kick", b.x, b.y, b.z, lob.speed, p.id);
}

function kickClear(sim, p, act) {
  const b = sim.ball;
  const team = sim.teams[p.team];
  const side = Math.sign(p.z || sim.rng.next() - 0.5);
  const tx = clamp(p.x + team.dir * sim.rng.range(36, 50), -PITCH.halfL + 4, PITCH.halfL - 4);
  const tz = clamp(p.z + side * sim.rng.range(4, 14), -PITCH.halfW + 3, PITCH.halfW - 3);
  const lob = solveLob(b.x, b.y, b.z, tx, BALL.r, tz, 0.72, 12);
  send(sim, p, lob, null);
  sim.emit("kick", b.x, b.y, b.z, lob.speed * 1.1, p.id);
  act.dx = Math.sign(tx - p.x);
}

/** Aim a shot. `act.aimZ`/`act.aimY` are goal-mouth targets; the shooter's rating decides how close it gets. */
function kickShot(sim, p, act) {
  const b = sim.ball;
  const team = sim.teams[p.team];
  const gx = team.dir * PITCH.halfL;
  const dist = Math.hypot(gx - b.x, b.z - (act.aimZ || 0));
  const skill = p.rate.shot / 10;
  const pressure = clamp01(1.5 - sim.nearestOpponent(p.x, p.z, p.team)) * 0.5;
  const power = act.power;
  const air = b.y > 0.45;
  const speed = lerp(18, 32.5, power) * (0.9 + skill * 0.14) * (air ? 0.9 : 1);
  const human = p.human >= 0 ? 1.1 : team.brain.aim * 1.7;
  const spread = (0.012 + 0.026 * (1 - skill)) * human * (1 + pressure + (act.first || air ? 0.4 : 0)) * (0.65 + power * 0.6);
  const run = 5 + dist * 0.9;
  const aimZ = (act.aimZ || 0) + sim.rng.gauss() * spread * run;
  const wild = Math.max(0, power - 0.86) * 5.5;
  const aimY = Math.max(0.12, act.aimY + wild + sim.rng.gauss() * spread * run * 0.55);
  // Wrap the foot round it: the ball bends back toward the target.
  const curl = act.curl !== undefined ? act.curl : -Math.sign(b.z - aimZ || 1) * team.dir * lerp(16, 34, skill) * (1 - power * 0.6) * clamp01(dist / 18);
  const shot = solveShot(b.x, Math.max(b.y, BALL.r), b.z, gx, aimY, aimZ, speed, curl, power > 0.6 ? 6 : 0);
  send(sim, p, shot, null);
  sim.recordShot(p, aimY, aimZ, speed);
  sim.emit("shot", b.x, b.y, b.z, speed, p.id);
}

/** Out of the keeper's hands: high and long. */
function kickPunt(sim, p, act) {
  const b = sim.ball;
  const m = act.to >= 0 ? sim.players[act.to] : null;
  const tx = clamp(m ? m.x + m.vx : act.tx, -PITCH.halfL + 6, PITCH.halfL - 6);
  const tz = clamp(m ? m.z + m.vz : act.tz, -PITCH.halfW + 3, PITCH.halfW - 3);
  const lob = solveLob(b.x, b.y, b.z, tx, 1.2, tz, 0.74, 10);
  const [vx, vz] = rotate(lob.vx, lob.vz, sim.rng.gauss() * 0.05);
  send(sim, p, { ...lob, vx, vz }, { to: act.to, kind: "lob", x: tx, z: tz });
  sim.emit("kick", b.x, b.y, b.z, lob.speed, p.id);
}

const STRIKES = {
  pass: kickPass, through: kickThrough, lob: kickLob, cross: kickLob, clear: kickClear, shot: kickShot, punt: kickPunt,
};

// ---------------------------------------------------------------- throws

/** Throw-ins ("throwin") and keepers rolling ("roll") or hurling ("overarm") it out. */
export function startThrow(p, kind, spec) {
  p.act = {
    type: "throw", kind, t: 0, at: kind === "throwin" ? 0.4 : 0.34, end: kind === "throwin" ? 0.85 : 0.75, done: false,
    heading: headingOf(spec.dx, spec.dz), to: -1, ...spec,
  };
  p.queue = null;
}

function release(sim, p, a) {
  const b = sim.ball;
  const m = a.to >= 0 ? sim.players[a.to] : null;
  a.done = true;
  if (sim.held !== p.id) return;
  const reach = a.kind === "throwin" ? (a.long ? 27 : 20) : 40;
  let tx = m ? m.x + m.vx * 0.6 : p.x + a.dx * (a.long ? 24 : 12);
  let tz = m ? m.z + m.vz * 0.6 : p.z + a.dz * (a.long ? 24 : 12);
  let d = Math.hypot(tx - b.x, tz - b.z) || 1;
  if (d > reach) {
    tx = b.x + ((tx - b.x) / d) * reach;
    tz = b.z + ((tz - b.z) / d) * reach;
    d = reach;
  }
  const err = sim.rng.gauss() * 0.02;
  let v;
  if (a.kind === "roll") {
    const s = rollSpeedFor(d, 6);
    const [ux, uz] = rotate((tx - b.x) / d, (tz - b.z) / d, err);
    v = { vx: ux * s, vy: 0, vz: uz * s };
  } else {
    // Short throws are aimed at the feet, long ones are hung up for a header.
    const lob = solveLob(b.x, b.y, b.z, tx, a.long ? 1.8 : 0.35, tz, a.kind === "overarm" ? 0.3 : a.long ? 0.52 : 0.2, 0);
    const [vx, vz] = rotate(lob.vx, lob.vz, err);
    v = { ...lob, vx, vz };
  }
  send(sim, p, v, { to: a.to, kind: "throw", x: tx, z: tz, free: a.free });
  if (a.kind === "throwin") p.cool = 1;
  sim.emit("throw", b.x, b.y, b.z, 8, p.id);
}

// ---------------------------------------------------------------- headers

/** Meet a ball in the air. Called at contact, after any challengers have been sorted out. */
export function strikeHeader(sim, p, act) {
  const b = sim.ball;
  const team = sim.teams[p.team];
  const gx = team.dir * PITCH.halfL;
  const toGoal = Math.hypot(gx - p.x, p.z);
  const skill = p.rate.shot / 10;
  act.done = true;
  sim.aerial += 1;
  if (act.kind === "shot" || (act.kind === "auto" && toGoal < 15)) {
    const keeper = sim.teams[1 - p.team].keeper;
    const side = act.aimZ !== undefined ? act.aimZ : -Math.sign(keeper.z - p.z * 0.2 || 1) * 2.5;
    const speed = lerp(13, 18.5, skill * 0.6 + sim.rng.next() * 0.4);
    const spread = 0.5 + (1 - skill) * 0.9;
    const shot = solveShot(b.x, b.y, b.z, gx, clamp(0.7 + sim.rng.gauss() * 0.75, 0.15, 3.4), side + sim.rng.gauss() * spread, speed);
    send(sim, p, shot, null);
    sim.recordShot(p, 1, side, speed);
    sim.emit("header", b.x, b.y, b.z, speed, p.id);
    return;
  }
  const ownGoal = Math.hypot(-gx - p.x, p.z);
  if (act.kind === "clear" || (act.kind === "auto" && ownGoal < 26)) {
    const a = Math.atan2(sim.rng.range(-0.8, 0.8) + Math.sign(p.z) * 0.4, team.dir);
    const s = sim.rng.range(10, 14);
    send(sim, p, { vx: Math.cos(a) * s, vy: sim.rng.range(4.5, 6.5), vz: Math.sin(a) * s }, null);
    sim.emit("header", b.x, b.y, b.z, s, p.id);
    return;
  }
  const dx = act.dx || team.dir;
  const dz = act.dz || 0;
  if (act.kind === "down") {
    // Cushion it down into their own stride.
    send(sim, p, { vx: p.vx + dx * 2.4, vy: -1.2, vz: p.vz + dz * 2.4 }, null);
    p.cool = 0.12;
    sim.emit("header", b.x, b.y, b.z, 4, p.id);
    return;
  }
  const m = pickReceiver(sim, p, dx, dz, "pass");
  if (m && Math.hypot(m.x - p.x, m.z - p.z) < 14) {
    const lob = solveLob(b.x, b.y, b.z, m.x + m.vx * 0.5, 0.3, m.z + m.vz * 0.5, 0.2, 0);
    send(sim, p, lob, { to: m.id, kind: "pass", x: m.x, z: m.z });
  } else {
    send(sim, p, { vx: dx * 10, vy: 2.5, vz: dz * 10 }, null);
  }
  sim.emit("header", b.x, b.y, b.z, 9, p.id);
}

/** Find a moment in the next half second when this player's head can meet the ball. */
export function headerChance(sim, p) {
  const path = sim.path;
  const jump = 2.3 + p.rate.defense * 0.022;
  for (let i = 2; i < 12; i += 1) {
    const y = path.y[i];
    if (y < 1.5 || y > jump) continue;
    const t = i * path.dt;
    const x = p.x + p.vx * t * 0.8;
    const z = p.z + p.vz * t * 0.8;
    if (Math.hypot(path.x[i] - x, path.z[i] - z) < 0.55 + t * 2.4) return { t, x: path.x[i], y, z: path.z[i] };
  }
  return null;
}

export function startHeader(p, chance, kind, extra) {
  p.act = {
    type: "header", kind, t: 0, at: chance.t, end: chance.t + 0.42, done: false,
    x: chance.x, y: chance.y, z: chance.z, jump: clamp(chance.y - 1.78, 0, 0.75), ...extra,
  };
  p.queue = null;
}

// ---------------------------------------------------------------- tackles

export function startTackle(sim, p) {
  if (p.act || p.stun > 0) return;
  const b = sim.ball;
  let dx = b.x + b.vx * 0.12 - p.x;
  let dz = b.z + b.vz * 0.12 - p.z;
  const d = Math.hypot(dx, dz) || 1;
  dx /= d;
  dz /= d;
  p.act = { type: "tackle", t: 0, at: 0.07, end: 0.42, done: false, dx, dz, foot: sim.rng.chance(0.7) ? 1 : -1 };
  p.heading = p.heading + angleDelta(p.heading, headingOf(dx, dz)) * 0.6;
  sim.stats[p.team].tackles += 1;
}

export function startSlide(sim, p, dx, dz) {
  if (p.act || p.stun > 0) return;
  const n = Math.hypot(dx, dz) || 1;
  dx /= n;
  dz /= n;
  const speed = Math.max(7.6, p.spd * 0.95 + 1.2);
  p.vx = dx * speed;
  p.vz = dz * speed;
  p.glide = 9.5;
  p.act = { type: "slide", t: 0, at: 0.05, end: 1.12, done: false, fouled: false, dx, dz, foot: 1 };
  p.heading = headingOf(dx, dz);
  sim.stats[p.team].tackles += 1;
  sim.emit("slide", p.x, 0, p.z, speed, p.id);
}

export function knockDown(sim, p, dx, dz, hard) {
  p.act = { type: "fall", t: 0, end: hard ? 1.5 : 1.15, dx, dz };
  p.glide = 7;
  p.vx = p.vx * 0.55 + dx * 1.6;
  p.vz = p.vz * 0.55 + dz * 1.6;
  if (sim.owner === p.id) sim.release();
}

function tackleTick(sim, p, a) {
  const b = sim.ball;
  if (a.done || a.t < a.at || a.t > 0.3) return;
  const owner = sim.owner >= 0 ? sim.players[sim.owner] : null;
  if (owner && owner.team === p.team) return;
  const dx = b.x - (p.x + a.dx * 0.45);
  const dz = b.z - (p.z + a.dz * 0.45);
  const human = p.human >= 0;
  const reach = 0.68 + p.rate.defense * 0.03 + (human ? 0.22 : 0);
  if (b.y > 0.9 || Math.hypot(dx, dz) > reach) return;
  a.done = true;
  if (!owner) {
    if (sim.held < 0) sim.gain(p);
    return;
  }
  // From behind you have to go through the man to get it.
  const behind = Math.sin(owner.heading) * a.dx + Math.cos(owner.heading) * a.dz;
  const exposed = clamp01((Math.hypot(b.x - owner.x, b.z - owner.z) - 0.5) / 0.8);
  let chance = 0.42 + (p.rate.defense - owner.rate.dribble) * 0.035 + exposed * 0.34 - Math.max(0, behind) * 0.24;
  if (human) chance += 0.34;
  else chance += (sim.teams[p.team].brain.tackle - 0.7) * 0.3;
  // Stand still on the ball and it gets easier to take.
  if (sim.idleId === owner.id) chance += Math.min(0.3, sim.idle * 0.06);
  if (sim.rng.chance(clamp(chance, 0.1, 0.95))) {
    owner.cool = 0.5;
    owner.stun = Math.max(owner.stun, 0.28);
    sim.stats[p.team].tacklesWon += 1;
    sim.emit("tackle", b.x, b.y, b.z, 1, p.id);
    sim.gain(p);
    return;
  }
  p.stun = human ? 0.4 : 0.6;
  if (sim.rng.chance(0.06 + Math.max(0, behind) * 0.3)) sim.foul(p, owner, 0.35);
  else sim.emit("tackle", b.x, b.y, b.z, 0.4, p.id);
}

function slideTick(sim, p, a) {
  if (a.t > 0.62) return;
  const b = sim.ball;
  const fx = p.x + a.dx * 0.85;
  const fz = p.z + a.dz * 0.85;
  const owner = sim.owner >= 0 ? sim.players[sim.owner] : null;
  if (!a.done && b.y < 0.6 && sim.held < 0 && Math.hypot(b.x - fx, b.z - fz) < 0.72 + p.rate.defense * 0.022) {
    if (!owner || owner.team !== p.team) {
      a.done = true;
      const speed = sim.rng.range(5.5, 9);
      const angle = Math.atan2(a.dz, a.dx) + sim.rng.gauss() * 0.4;
      if (owner) {
        owner.cool = 0.5;
        sim.stats[p.team].tacklesWon += 1;
        if (Math.hypot(owner.x - fx, owner.z - fz) < 0.85) knockDown(sim, owner, a.dx * 0.5, a.dz * 0.5, false);
      }
      sim.release();
      b.vx = Math.cos(angle) * speed;
      b.vz = Math.sin(angle) * speed;
      b.vy = sim.rng.range(0, 1.6);
      b.decel = BALL.roll;
      sim.pass = null;
      sim.shot = null;
      sim.touchedBy(p);
      sim.pathDirty = true;
      sim.emit("tackle", b.x, b.y, b.z, 1.4, p.id);
      return;
    }
  }
  if (a.done || a.fouled) return;
  for (const q of sim.teams[1 - p.team].players) {
    if (q.off || q.act?.type === "fall" || q.act?.type === "slide") continue;
    if (Math.hypot(q.x - fx, q.z - fz) < 0.55) {
      a.fouled = true;
      const behind = Math.max(0, Math.sin(q.heading) * a.dx + Math.cos(q.heading) * a.dz);
      knockDown(sim, q, a.dx, a.dz, true);
      if (sim.owner === q.id || Math.hypot(b.x - q.x, b.z - q.z) < 6 || sim.rng.chance(0.7)) sim.foul(p, q, 0.5 + behind * 0.45);
      return;
    }
  }
}

// ---------------------------------------------------------------- stepping whatever is in progress

export function tickAction(sim, p, dt) {
  const a = p.act;
  if (!a) return;
  a.t += dt;
  if (a.type === "kick") {
    if (!a.done) {
      const b = sim.ball;
      const near = Math.hypot(b.x - p.x, b.z - p.z);
      if (sim.owner === p.id) gatherForKick(sim, p, a, dt);
      if (a.t >= a.at) {
        // Out of a keeper's hands it cannot be missed, wherever the goal line is holding the ball.
        const atFeet = (sim.owner === p.id || (sim.owner < 0 && sim.held < 0)) && near < 1.55 && b.y < 1.35;
        if (sim.held === p.id || atFeet) {
          a.done = true;
          STRIKES[a.kind](sim, p, a);
        } else if (a.t > a.at + 0.28) p.act = null;
      }
    }
    if (a.t >= a.end) p.act = null;
    return;
  }
  if (a.type === "header") {
    if (!a.done && a.t >= a.at) {
      const b = sim.ball;
      const hx = b.x - p.x;
      const hz = b.z - p.z;
      if (sim.owner < 0 && sim.held < 0 && b.y > 1.2 && b.y < 2.95 && Math.hypot(hx, hz) < 0.95) sim.headerDuel(p);
      else a.done = true;
    }
    if (a.t >= a.end) p.act = null;
    return;
  }
  if (a.type === "tackle") tackleTick(sim, p, a);
  else if (a.type === "slide") slideTick(sim, p, a);
  else if (a.type === "dive") diveTick(sim, p, a);
  else if (a.type === "claim") claimTick(sim, p, a);
  else if (a.type === "throw" && !a.done && a.t >= a.at) release(sim, p, a);
  if (p.act === a && a.t >= a.end) {
    if (a.type === "slide" || a.type === "fall" || a.type === "dive") p.glide = 0;
    p.act = null;
  }
}

export const spinAngle = (t) => (t * TAU) % TAU;
