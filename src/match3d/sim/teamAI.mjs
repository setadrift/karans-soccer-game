// How a team moves without the ball: shape, support, runs in behind, pressing, covering and marking.
//
// Spots are worked out in "team space": u is how far up the pitch (0 own goal, 1 their goal) and
// w is across it (-1 the team's left touchline, +1 its right), then turned into metres.
import { PITCH } from "../config.mjs";
import { clamp, clamp01, headingOf, lerp, smoothstep } from "../math.mjs";
import { headerChance, startHeader, startSlide, startTackle } from "./actions.mjs";
import { aimAtGoal, carry, shotChance } from "./carrier.mjs";
import { firstTime } from "./human.mjs";
import { keeperThink } from "./keeper.mjs";
import { runSpeed, runTo, steer, timeToReach } from "./movement.mjs";

const LENGTH = PITCH.halfL * 2;
const PLAN_EVERY = 0.1;
const spot = { u: 0, w: 0 };

const toX = (dir, u) => dir * (u * LENGTH - PITCH.halfL);
const toZ = (dir, w) => dir * w * PITCH.halfW;
const progress = (dir, x) => (x * dir + PITCH.halfL) / LENGTH;

// ---------------------------------------------------------------- shape

/** `push` 0..1: how far a settled attack has committed. Full-backs overlap and midfielders join in. */
function attackSpot(slot, ball, across, push, out) {
  const s = slot === 1 || slot === 2 || slot === 8 ? -1 : 1;
  const near = clamp01(across * s * 1.3 + 0.35);
  switch (slot) {
    case 1:
    case 4:
      out.u = lerp(clamp(ball - 0.2 + push * 0.05, 0.15, 0.6), clamp(ball - 0.05 + push * 0.14, 0.18, 0.9), near);
      out.w = s * lerp(0.5, 0.8 + push * 0.08, near);
      break;
    case 2:
    case 3:
      out.u = clamp(ball - 0.25, 0.13, 0.52);
      out.w = s * 0.2 + across * 0.14;
      break;
    case 6:
      out.u = clamp(ball - 0.12, 0.2, 0.66);
      out.w = across * 0.36;
      break;
    case 5:
      out.u = clamp(ball + 0.02 + push * 0.07, 0.27, 0.86);
      out.w = -0.3 + across * 0.34;
      break;
    case 7:
      out.u = clamp(ball + 0.075 + push * 0.06, 0.32, 0.88);
      out.w = 0.24 + across * 0.32;
      break;
    case 9:
      out.u = clamp(ball + 0.2, 0.46, 0.93);
      out.w = across * 0.2;
      break;
    default:
      out.u = clamp(ball + 0.15, 0.42, 0.9);
      out.w = s * lerp(lerp(0.66, 0.3, clamp01((ball - 0.55) / 0.25)), 0.8 - push * 0.34, near);
  }
  // Ball out wide near their goal line: fill the box for the cross.
  if (ball > 0.74 && Math.abs(across) > 0.4) {
    const side = Math.sign(across);
    if (slot === 9) [out.u, out.w] = [0.935, side * 0.06];
    else if ((slot === 8 || slot === 10) && s !== side) [out.u, out.w] = [0.925, -side * 0.15];
    else if (slot === 7) [out.u, out.w] = [0.885, -side * 0.04];
    else if (slot === 5) [out.u, out.w] = [0.835, side * 0.18];
  }
}

function defendSpot(slot, ball, across, out) {
  const s = slot === 1 || slot === 2 || slot === 5 || slot === 8 ? -1 : 1;
  const line = clamp(ball * 0.62 - 0.02, 0.068, 0.42);
  switch (slot) {
    case 1:
    case 4:
      out.u = line + 0.012;
      out.w = s * 0.46 + across * 0.36;
      break;
    case 2:
    case 3:
      out.u = line;
      out.w = s * 0.155 + across * 0.33;
      break;
    case 6:
      out.u = line + 0.1;
      out.w = across * 0.42;
      break;
    case 5:
    case 7:
      out.u = line + 0.145;
      out.w = s * 0.27 + across * 0.4;
      break;
    case 9:
      out.u = clamp(line + 0.33, 0.3, 0.72);
      out.w = across * 0.28;
      break;
    default:
      out.u = line + 0.22;
      out.w = s * 0.52 + across * 0.32;
  }
}

/** Where a slot stands for a ball `ball` of the way up the pitch and `across` it. */
export function formationSpot(slot, ball, across, attack, out) {
  if (attack) attackSpot(slot, ball, across, 0, out);
  else defendSpot(slot, ball, across, out);
}

/** One-two: having passed it forward, keep going past the player who came out to press. */
export function followPass(sim, p) {
  const team = sim.teams[p.team];
  const up = p.x * team.dir;
  if (p.run || p.line === "def" || up < -6 || up > PITCH.halfL - 14 || p.stamina < 0.2 || !sim.rng.chance(0.42)) return;
  p.run = { until: sim.now + sim.rng.range(1.5, 2.2), up: Math.min(PITCH.halfL - 9, up + 17), z: p.z * 0.7 };
}

/** Look around the ideal spot for somewhere an easy pass could actually find this player. */
function findSpace(sim, team, p, x, z) {
  if (sim.now < p.offAt) return;
  p.offAt = sim.now + 0.35 + (p.seed % 1) * 0.12;
  const b = sim.ball;
  const reach = p.line === "def" ? 3.2 : 5.5;
  let best = -Infinity;
  let bx = 0;
  let bz = 0;
  for (let i = 0; i < 8; i += 1) {
    const ox = i === 7 ? 0 : i === 6 ? p.offX : Math.cos((i * Math.PI) / 3 + p.seed) * reach;
    const oz = i === 7 ? 0 : i === 6 ? p.offZ : Math.sin((i * Math.PI) / 3 + p.seed) * reach;
    const sx = x + ox;
    const sz = z + oz;
    if (Math.abs(sz) > PITCH.halfW - 1.5 || Math.abs(sx) > PITCH.halfL - 3) continue;
    const open = Math.min(9, sim.nearestOpponent(sx, sz, team.id));
    const lane = clamp(sim.laneMargin(b.x, b.z, sx, sz, 13.5, 1 - team.id), -0.5, 0.5);
    let crowd = 0;
    for (const m of team.players) {
      if (m === p || m.off) continue;
      const d = Math.hypot(m.x - sx, m.z - sz);
      if (d < 7) crowd += (7 - d) * 0.06;
    }
    const score = open * 0.1 + lane * 1.1 - crowd - Math.hypot(sx - p.x, sz - p.z) * 0.02 + (i === 6 ? 0.1 : 0);
    if (score > best) {
      best = score;
      bx = ox;
      bz = oz;
    }
  }
  p.offX = bx;
  p.offZ = bz;
}

// ---------------------------------------------------------------- with the ball

function planRuns(sim, team, ball) {
  if (sim.owner < 0 || sim.players[sim.owner].team !== team.id || sim.now < team.nextRun) return;
  if (ball < 0.3 || ball > 0.9) return;
  const carrier = sim.players[sim.owner];
  let best = null;
  let score = -Infinity;
  for (const slot of [8, 9, 10, 7, 5]) {
    const p = team.players[slot];
    if (p.off || p.id === sim.owner || p.run || p.act || p.human >= 0 || p.stamina < 0.2) continue;
    const up = p.x * team.dir;
    const gap = team.lineX - up;
    if (gap < 0.3 || gap > 18) continue;
    const d = Math.hypot(p.x - carrier.x, p.z - carrier.z);
    if (d < 8 || d > 38) continue;
    const s = sim.rng.next() * 0.8 + (slot === 9 ? 0.25 : slot > 7 ? 0.3 : 0) - Math.abs(gap - 4) * 0.04 - d * 0.008;
    if (s > score) {
      score = s;
      best = p;
    }
  }
  team.nextRun = sim.now + sim.rng.range(0.4, 1.2);
  if (!best) return;
  const inward = clamp(best.z * 0.55 + sim.rng.range(-4, 4), -16, 16);
  best.run = { until: sim.now + sim.rng.range(1.7, 2.6), up: Math.min(PITCH.halfL - 7, team.lineX + 15), z: inward };
}

function planAttack(sim, team, p, x, z) {
  const limit = sim.offsideOn ? team.lineX - 0.7 : PITCH.halfL - 4;
  p.job = "shape";
  if (p.run) {
    if (sim.now > p.run.until || sim.control !== team.id) p.run = null;
    else {
      const up = p.x * team.dir;
      // Stay level with the last defender until the ball is played, bending the run along the line.
      const held = sim.offsideOn && sim.owner >= 0 && p.run.up > team.lineX;
      p.tx = team.dir * (held ? Math.min(p.run.up, Math.max(team.lineX - 0.35, up - 2)) : p.run.up);
      p.tz = held && team.lineX - up < 1.2 ? p.z + Math.sign(p.run.z - p.z || 1) * 3 : p.run.z;
      p.urge = 1;
      p.job = "run";
      return;
    }
  }
  findSpace(sim, team, p, x, z);
  let up = (x + p.offX) * team.dir;
  if (up > limit) up = limit;
  p.tx = team.dir * up;
  p.tz = clamp(z + p.offZ, -PITCH.halfW + 1.5, PITCH.halfW - 1.5);
  const late = p.x * team.dir > limit + 0.6;
  // Near their goal nobody stands still: quick, sharp moves to lose a marker.
  const lively = p.line !== "def" && team.lineX > 14 ? 0.35 : 0;
  p.urge = late ? 0.75 : (p.line === "fwd" ? 0.5 : 0.42) + lively;
}

// ---------------------------------------------------------------- without the ball

function pickPressers(sim, team) {
  team.presser = -1;
  team.cover = -1;
  if (sim.owner < 0) return;
  const c = sim.players[sim.owner];
  if (c.team === team.id) return;
  const human = sim.humanFor(team.id);
  const x = c.x + c.vx * 0.35;
  const z = c.z + c.vz * 0.35;
  let first = Infinity;
  let second = Infinity;
  for (const p of team.players) {
    if (p.off || p.role === "G" || p.act?.type === "fall" || p.stun > 0.5) continue;
    if (human && human.id === p.id) continue;
    const beaten = (p.x - x) * team.dir > 1 ? 0.6 : 0;
    const t = timeToReach(p, x, z, runSpeed(p) * 1.15) + beaten - (p.wasPressing > sim.now ? 0.35 : 0);
    if (t < first) {
      second = first;
      team.cover = team.presser;
      first = t;
      team.presser = p.id;
    } else if (t < second) {
      second = t;
      team.cover = p.id;
    }
  }
  if (team.presser >= 0) sim.players[team.presser].wasPressing = sim.now + 0.6;
}

function assignMarks(sim, team) {
  const rival = sim.teams[1 - team.id];
  const goalX = -team.dir * PITCH.halfL;
  for (const p of team.players) p.mark = -1;
  const threats = [];
  for (const q of rival.players) {
    if (q.off || q.role === "G" || q.id === sim.owner) continue;
    const up = -q.x * team.dir;
    if (up < -6) continue;
    threats.push({ q, d: Math.hypot(q.x - goalX, q.z) });
  }
  threats.sort((a, b) => a.d - b.d);
  for (const { q, d } of threats.slice(0, 8)) {
    let best = null;
    let cost = 17;
    for (const p of team.players) {
      if (p.off || p.mark >= 0 || p.role === "G" || p.slot === 9 || p.id === team.presser || p.id === team.cover) continue;
      if (p.line === "fwd" && d < 24) continue;
      const own = Math.hypot(p.tx - q.x, p.tz - q.z) * 0.65 + Math.hypot(p.x - q.x, p.z - q.z) * 0.5;
      const late = (p.x - q.x) * team.dir > 0.5 ? 3 : 0;
      const c = own + late + (p.line === "def" ? 0 : 1.5);
      if (c < cost) {
        cost = c;
        best = p;
      }
    }
    if (best) best.mark = q.id;
  }
}

function applyMark(sim, team, p) {
  if (p.mark < 0) return;
  const q = sim.players[p.mark];
  const goalX = -team.dir * PITCH.halfL;
  const gx = goalX - q.x;
  const gz = -q.z * 0.9;
  const d = Math.hypot(gx, gz) || 1;
  const danger = clamp01(1 - (d - 12) / 34);
  const loose = 1 - team.brain.mark * (1 - sim.fatigue() * 0.55);
  const gap = lerp(3.6, 1.05, danger) * (1 + loose * 0.9);
  const b = sim.ball;
  const bd = Math.hypot(b.x - q.x, b.z - q.z) || 1;
  // Good markers read the run; poor ones are a step behind it.
  const read = 0.3 - loose * 0.9;
  const x = q.x + q.vx * read + (gx / d) * gap + ((b.x - q.x) / bd) * 0.7;
  const z = q.z + q.vz * read + (gz / d) * gap + ((b.z - q.z) / bd) * 0.7;
  const tight = lerp(0.35, 0.94, danger) * (p.line === "def" ? 1 : 0.85) * (1 - loose * 0.45);
  p.tx = lerp(p.tx, x, tight);
  p.tz = lerp(p.tz, z, tight);
  p.job = "mark";
  p.urge = lerp(0.6, 1, danger) * (1 - loose * 0.25);
}

// ---------------------------------------------------------------- the plan, ten times a second

function plan(sim, team) {
  const { dir } = team;
  const b = sim.ball;
  const mine = sim.control === team.id;
  if (team.shape === undefined) team.shape = mine ? 1 : 0;
  team.shape = clamp01(team.shape + (mine ? 1 : -1) * PLAN_EVERY * (mine ? 1.1 : 1.5));
  team.lineX = sim.offsideLine(team.id);
  const ball = clamp01(progress(dir, b.x + b.vx * 0.3));
  const across = clamp((b.z * dir) / PITCH.halfW, -1, 1);
  const push = clamp01((sim.now - team.wonAt - 2) / 6) * smoothstep(0.38, 0.6, ball);
  if (mine) planRuns(sim, team, ball);
  else pickPressers(sim, team);
  for (const p of team.players) {
    if (p.off || p.role === "G") continue;
    attackSpot(p.slot, ball, across, push, spot);
    const au = spot.u;
    const aw = spot.w;
    defendSpot(p.slot, ball, across, spot);
    const u = lerp(spot.u, au, team.shape);
    const w = lerp(spot.w, aw, team.shape);
    const x = toX(dir, u);
    const z = toZ(dir, w);
    if (mine) planAttack(sim, team, p, x, z);
    else {
      p.run = null;
      p.job = "shape";
      p.tx = x;
      p.tz = z;
      // Get back behind the ball quickly when caught upfield.
      const back = (p.x - x) * dir;
      p.urge = (back > 14 ? 0.95 : back > 6 ? 0.75 : 0.55) * (0.72 + team.brain.mark * 0.3 - sim.fatigue() * 0.35);
      if (p.line === "fwd") p.urge = Math.min(p.urge, 0.6);
    }
  }
  if (!mine) {
    assignMarks(sim, team);
    for (const p of team.players) if (!p.off && p.role !== "G") applyMark(sim, team, p);
  }
}

// ---------------------------------------------------------------- one player's legs

/** Stay between the ball and the goal, side-on, close enough to pounce. `heat` 0..1 is how tight. */
export function contain(sim, p, carrier, heat) {
  const goalX = -sim.teams[p.team].dir * PITCH.halfL;
  const cx = carrier.x + carrier.vx * 0.2;
  const cz = carrier.z + carrier.vz * 0.2;
  const dx = goalX - cx;
  const dz = -cz * 0.9;
  const n = Math.hypot(dx, dz) || 1;
  const gap = heat < 0 ? lerp(2.7, 5.4, clamp01(-heat / 0.7)) : lerp(2.7, 1.12, heat);
  let x = cx + (dx / n) * gap;
  let z = cz + (dz / n) * gap;
  const d = Math.hypot(x - p.x, z - p.z);
  const lead = clamp(d / 9, 0, 0.85);
  x += carrier.vx * lead;
  z += carrier.vz * lead;
  steer(p, x, z, d > 2.5 ? 1 : 0.8, 0.12);
  if (d < 2) p.pace = Math.max(p.pace, Math.min(carrier.spd * 1.04, 7));
  if (d < 4.5) {
    p.face = headingOf(sim.ball.x - p.x, sim.ball.z - p.z);
    p.faceRate = 9;
  }
}

function pressBall(sim, team, p, dt) {
  const c = sim.players[sim.owner];
  const b = sim.ball;
  const { brain } = team;
  const helping = sim.humanFor(team.id) !== null;
  const goal = Math.hypot(b.x + team.dir * PITCH.halfL, b.z);
  const danger = clamp01(1 - (goal - 14) / 30);
  // A human's team-mates hold the attacker up; they only dive in near their own goal.
  // High up the pitch most sides drop off and keep their shape; the best ones hunt the ball.
  const own = progress(team.dir, b.x);
  // Leave a side on the ball long enough without it going anywhere and even a cautious team steps up.
  const zone = Math.max(lerp(1, brain.high, smoothstep(0.42, 0.72, own)), smoothstep(6, 12, sim.stall));
  const heat = clamp01(brain.press * zone * (helping ? 0.45 + danger * 0.75 : 0.72 + danger * 0.4));
  if (sim.idle > 3) {
    // Someone standing over the ball, often with their back turned: step round to the side it is on
    // instead of kicking through the back of them.
    const ox = b.x - c.x;
    const oz = b.z - c.z;
    const on = Math.hypot(ox, oz) || 1;
    steer(p, b.x + (ox / on) * 0.8, b.z + (oz / on) * 0.8, 1, 0.05);
  } else contain(sim, p, c, heat - (1 - zone) * 0.8);
  const d = Math.hypot(b.x + b.vx * 0.1 - p.x, b.z + b.vz * 0.1 - p.z);
  if (d > 2.6) {
    p.tackleIn = Math.max(p.tackleIn, 0.12);
    return;
  }
  const loose = Math.hypot(b.x - c.x, b.z - c.z) > 0.95;
  p.tackleIn -= dt * (loose ? 1.9 : 1);
  if (p.tackleIn > 0) return;
  if (d < 1.35) {
    startTackle(sim, p);
    p.tackleIn = sim.rng.range(0.65, 1.5) / Math.max(0.25, brain.tackle);
    return;
  }
  const beaten = (p.x - c.x) * team.dir > 0.4;
  if (beaten && d < 2.3 && c.spd > 5 && danger < 0.75 && sim.rng.chance(0.3 * dt * brain.tackle)) {
    startSlide(sim, p, b.x + b.vx * 0.25 - p.x, b.z + b.vz * 0.25 - p.z);
    return;
  }
  steer(p, b.x + b.vx * 0.12, b.z + b.vz * 0.12, 1, 0.05);
}

function coverBall(sim, team, p) {
  const c = sim.players[sim.owner];
  const goalX = -team.dir * PITCH.halfL;
  const dx = goalX - c.x;
  const dz = -c.z * 0.9;
  const n = Math.hypot(dx, dz) || 1;
  const gap = Math.min(5.2, n * 0.4);
  const x = c.x + c.vx * 0.35 + (dx / n) * gap;
  const z = c.z + c.vz * 0.35 + (dz / n) * gap;
  const d = steer(p, x, z, 0.9, 0.4);
  if (d < 4) {
    p.face = headingOf(sim.ball.x - p.x, sim.ball.z - p.z);
    p.faceRate = 8;
  }
}

/** Go for a ball nobody has. */
function chase(sim, team, p) {
  const rival = sim.teams[1 - team.id];
  const contested = rival.chaseEta < p.eta + 0.7;
  if (contested) steer(p, p.ex, p.ez, 1, 0.08);
  else runTo(p, p.ex, p.ez, p.eta);
}

/** In the air: attack it, head it away or nod it to a team-mate. */
function challenge(sim, team, p) {
  const b = sim.ball;
  if (b.y < 1.2 && b.vy < 3) return false;
  if (Math.hypot(b.x - p.x, b.z - p.z) > 11) return false;
  const chance = headerChance(sim, p);
  if (!chance) return false;
  // Nobody challenging: let it drop and take it down.
  const free = Math.min(sim.nearestOpponent(p.x, p.z, p.team), sim.nearestOpponent(chance.x, chance.z, p.team)) > 2.6;
  const up = p.x * team.dir;
  const box = up > PITCH.halfL - 15 && Math.abs(p.z) < 12;
  if (free && !box) return false;
  const kind = box ? "shot" : up < -PITCH.halfL + 22 ? "clear" : sim.aerial > 0 ? "down" : "auto";
  startHeader(p, chance, kind, { dx: team.dir, dz: 0 });
  return true;
}

/** Decide early whether to hit a pass first time. */
function plannedFinish(sim, team, p) {
  const pass = sim.pass;
  if (!pass || pass.to !== p.id || p.eta > 0.6 || p.planned === pass) return;
  p.planned = pass;
  const up = p.ex * team.dir;
  if (up < PITCH.halfL - 24) return;
  const chance = shotChance(sim, p, p.ex, p.ez);
  if (chance > 0.09 && sim.rng.chance(0.35 + chance * 1.4)) p.queue = { kind: "shot", spec: aimAtGoal(sim, p), until: sim.now + p.eta + 0.35 };
}

function toSpot(sim, p) {
  const dx = p.tx - p.x;
  const dz = p.tz - p.z;
  const d = Math.hypot(dx, dz);
  // Settle once there instead of fidgeting over the last metre.
  const near = p.spd > 0.6 ? 0.35 : p.job === "mark" ? 0.6 : 1.5;
  const push = d > 12 ? 0.2 : d < 3.5 ? -0.22 : 0;
  steer(p, p.tx, p.tz, clamp(p.urge + push, 0.12, 1), near);
  if (p.pace < 3.6 || p.job === "mark") {
    p.face = d > 7 && p.job !== "mark" ? null : headingOf(sim.ball.x - p.x, sim.ball.z - p.z);
    p.faceRate = 5.5;
  }
}

function thinkInPlay(sim, team, p, dt) {
  if (p.act) return;
  p.face = null;
  if (sim.owner === p.id) {
    carry(sim, p, dt);
    return;
  }
  if (sim.owner < 0 && sim.held < 0) {
    const pass = sim.pass;
    const meant = pass && pass.to === p.id;
    const human = sim.humanFor(team.id);
    const near = p.id === team.chaser || meant || p.eta < team.chaseEta + 0.35;
    if (near && challenge(sim, team, p)) return;
    if (meant) {
      if (pass.offside & (1 << p.slot)) {
        // Knows they are off: leave it for someone else.
        p.pace = Math.min(p.pace, 2);
        return;
      }
      plannedFinish(sim, team, p);
      if (p.queue) firstTime(sim, p);
      if (!p.act) chase(sim, team, p);
      return;
    }
    if (p.id === team.chaser) {
      const friendly = pass && pass.team === team.id && pass.to >= 0 && !sim.players[pass.to].off;
      const mate = friendly ? sim.players[pass.to] : null;
      if (mate && mate.eta < p.eta + 0.7) {
        toSpot(sim, p);
        return;
      }
      // Leave it to the person when they are clearly going to get there.
      if (human && human.id >= 0 && human.live && sim.players[human.id].eta < p.eta + 0.25) {
        toSpot(sim, p);
        return;
      }
      chase(sim, team, p);
      return;
    }
  } else if (sim.owner >= 0 && sim.players[sim.owner].team !== p.team) {
    if (p.id === team.presser) {
      pressBall(sim, team, p, dt);
      return;
    }
    if (p.id === team.cover) {
      coverBall(sim, team, p);
      return;
    }
  }
  toSpot(sim, p);
}

/** Everyone in their restart positions, on their toes and watching the ball. */
function thinkSetPiece(sim, p) {
  if (p.act) return;
  if (sim.set && sim.set.taker === p.id) {
    p.pace = 0;
    p.wx = p.wz = 0;
    p.face = sim.set.face;
    p.faceRate = 5;
    return;
  }
  steer(p, p.tx, p.tz, 0.25, p.spd > 0.4 ? 0.2 : 0.8);
  p.face = headingOf(sim.ball.x - p.x, sim.ball.z - p.z);
  p.faceRate = 5;
}

function thinkGoal(sim, p) {
  if (p.act) return;
  const goal = sim.scorer;
  const scorer = sim.players[goal.id];
  const happy = p.team === goal.team;
  p.face = null;
  if (happy && p === scorer) {
    const side = Math.sign(p.z || 1);
    const x = sim.teams[p.team].dir * (PITCH.halfL - 5);
    if (sim.t < 2.1) steer(p, x, side * (PITCH.halfW - 3), 0.72, 1);
    else {
      p.pace = 0;
      p.face = 0;
      p.faceRate = 6;
    }
    return;
  }
  if (happy && !goal.own && p.role !== "G") {
    const d = Math.hypot(scorer.x - p.x, scorer.z - p.z);
    const ring = (p.seed % 1) * 6.28;
    if (sim.t > 0.35 && d < 55) steer(p, scorer.x + Math.cos(ring) * 1.5, scorer.z + Math.sin(ring) * 1.5, 0.75, 0.6);
    else p.pace = 0;
    return;
  }
  // The side that conceded trudges back.
  const x = -sim.teams[p.team].dir * PITCH.halfL * 0.45;
  if (p.role === "G" || sim.t < 1) p.pace = 0;
  else steer(p, x, p.z * 0.8, 0.08, 1);
}

function think(sim, team, p, dt) {
  const { phase } = sim;
  if (phase === "setpiece") {
    thinkSetPiece(sim, p);
    return;
  }
  if (phase === "goal") {
    thinkGoal(sim, p);
    return;
  }
  if (phase !== "play") {
    if (p.act) return;
    // After the whistle everyone eases down and turns to look.
    p.pace = Math.min(p.pace, phase === "dead" ? 2.2 : 1.4);
    if (p.spd < 2) {
      p.face = headingOf(sim.ball.x - p.x, sim.ball.z - p.z);
      p.faceRate = 3;
    }
    return;
  }
  if (p.role === "G") keeperThink(sim, p, dt);
  else thinkInPlay(sim, team, p, dt);
}

export function runTeams(sim, dt) {
  const live = sim.phase === "play";
  for (const team of sim.teams) {
    team.planIn -= dt;
    if (live && team.planIn <= 0) {
      team.planIn += PLAN_EVERY;
      plan(sim, team);
    }
    for (const p of team.players) if (!p.off && (p.human < 0 || p.auto)) think(sim, team, p, dt);
  }
}
