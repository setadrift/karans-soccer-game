// What a computer player does with the ball at their feet: shoot, pass, run with it or clear it.
// Every option is scored in the same currency, roughly "chance this leads to a goal".
import { MOVE, PITCH } from "../config.mjs";
import { clamp, clamp01, headingOf, lerp, segmentDistance } from "../math.mjs";
import { startKick } from "./actions.mjs";
import { rollSpeedFor, rollTime } from "./kicks.mjs";
import { runSpeed, sprintSpeed, timeToReach } from "./movement.mjs";

const logistic = (v) => 1 / (1 + Math.exp(-v));

/** How dangerous it is for a side attacking toward `dir` to have the ball at (x, z). */
export function placeValue(dir, x, z) {
  const d = Math.hypot(dir * PITCH.halfL - x, z);
  const u = clamp01((x * dir + PITCH.halfL) / (2 * PITCH.halfL));
  return 0.008 + 0.05 * u ** 1.6 + 0.2 * Math.exp(-d / 9);
}

/** Chance of scoring with a shot from (x, z), before the keeper's own ability comes into it. */
export function shotChance(sim, p, x, z) {
  const team = sim.teams[p.team];
  const gx = team.dir * PITCH.halfL;
  const dx = Math.max(0.3, Math.abs(gx - x));
  const angle = Math.abs(Math.atan2(z + PITCH.goalHalfW, dx) - Math.atan2(z - PITCH.goalHalfW, dx));
  const d = Math.hypot(dx, z);
  let chance = logistic(2.2 * angle - 0.1 * d - 1.35) * lerp(0.72, 1.32, p.rate.shot / 10);
  const seg = { t: 0 };
  for (const q of sim.teams[1 - p.team].players) {
    if (q.off || q.act?.type === "fall") continue;
    const off = segmentDistance(q.x, q.z, x, z, gx, 0, seg);
    const along = seg.t * d;
    if (q.role === "G") {
      // An empty or badly guarded goal.
      if (off > 2.5 + along * 0.02) chance = Math.max(chance, chance * 1.6);
      continue;
    }
    if (along > 0.4 && along < 14 && off < 0.45 + along * 0.06) chance *= lerp(0.45, 0.8, clamp01(along / 14));
  }
  return Math.min(0.92, chance);
}

/** Pick a corner of the goal the keeper is not covering. */
export function aimAtGoal(sim, p) {
  const team = sim.teams[p.team];
  const gx = team.dir * PITCH.halfL;
  const keeper = sim.teams[1 - p.team].keeper;
  const d = Math.hypot(gx - p.x, p.z);
  const reachZ = keeper.off ? 0 : p.z + (keeper.z - p.z) * clamp(Math.abs(gx - p.x) / Math.max(1, Math.abs(keeper.x - p.x)), 1, 3);
  const side = Math.abs(3 - reachZ) + sim.rng.gauss() * 0.7 > Math.abs(-3 - reachZ) ? 1 : -1;
  const aimZ = side * sim.rng.range(2.35, 3.2);
  const aimY = sim.rng.chance(0.62) ? sim.rng.range(0.2, 0.6) : sim.rng.range(1.1, 1.95);
  const n = Math.hypot(gx - p.x, aimZ - p.z) || 1;
  return { dx: (gx - p.x) / n, dz: (aimZ - p.z) / n, aimZ, aimY, power: clamp(0.36 + d * 0.021 + sim.rng.gauss() * 0.06, 0.3, 0.95) };
}

/** How many opponents are around a spot, fading out with distance. */
function crowd(sim, x, z, team) {
  let n = 0;
  for (const q of sim.teams[1 - team].players) if (!q.off) n += clamp01(1.4 - Math.hypot(q.x - x, q.z - z) / 13);
  return n;
}

const pick = { score: 0, kind: "", spec: null, dx: 0, dz: 0, dash: false };

function consider(score, kind, spec) {
  if (score <= pick.score) return;
  pick.score = score;
  pick.kind = kind;
  pick.spec = spec;
}

function weighPasses(sim, p, team, brain, noise, hurry) {
  const { dir } = team;
  const foe = 1 - p.team;
  const b = sim.ball;
  const calm = 0.9 + p.rate.pass * 0.009;
  const packed = crowd(sim, p.x, p.z, p.team);
  const spaceBehind = PITCH.halfL - team.lineX;
  const { keeper } = sim.teams[foe];
  const wide = Math.abs(p.z) > 11 && p.x * dir > PITCH.halfL - lerp(15, 24, hurry);
  for (const m of team.players) {
    if (m === p || m.off || m.stun > 0.3) continue;
    const d0 = Math.hypot(m.x - b.x, m.z - b.z);
    if (d0 < 3.5 || d0 > 60) continue;
    const off = sim.offsideNow(m);
    const lead = Math.min(1.35, d0 / 13) * 0.82;
    const tx = clamp(m.x + m.vx * lead, -PITCH.halfL + 1, PITCH.halfL - 1);
    const tz = clamp(m.z + m.vz * lead, -PITCH.halfW + 1, PITCH.halfW - 1);
    const d = Math.hypot(tx - b.x, tz - b.z);
    const room = sim.nearestOpponent(tx, tz, p.team);
    const open = Math.min(8, room);
    const lose = placeValue(-dir, tx, tz) * 0.9;
    const n = d || 1;
    const dx = (tx - b.x) / n;
    const dz = (tz - b.z) / n;
    // Turning right round to pass is slower and easier to read.
    const turn = 0.5 + 0.5 * clamp01((Math.sin(p.heading) * dx + Math.cos(p.heading) * dz + 1) / 1.2);
    if (!off) {
      const v0 = rollSpeedFor(d, clamp(6.6 + d * 0.11, 7, 10.5));
      // Weaker sides misread how open a lane is.
      const margin = sim.laneMargin(b.x, b.z, tx, tz, v0, foe) + sim.rng.gauss() * brain.noise * 0.22;
      const ok = d > 40 ? 0 : logistic((margin + 0.04) / 0.085) * calm * lerp(0.92, 1, turn);
      let worth = placeValue(dir, tx, tz) * (0.7 + open * 0.07);
      worth *= 1 + clamp(((tx - b.x) * dir) / 26, -0.55, 0.7) * (0.45 + hurry * 0.85);
      // Moving it out of a crowd opens the game up, most of all from one side to the other.
      worth += 0.0045 * clamp(packed - crowd(sim, tx, tz, p.team), -1, 3) * (0.5 + hurry * 0.5);
      if (m.role === "G") worth *= 0.4;
      if (m.id === p.passedBy) worth *= 0.8;
      const near = shotChance(sim, m, tx, tz);
      if (near > 0.1 && open > 1.5) worth = Math.max(worth, near * 0.95);
      consider(noise(ok * worth - (1 - ok) * lose), "pass", { dx, dz, to: m.id, odds: ok });
      if (d > 20 && ok < 0.6 && room > 6) {
        // It hangs for the best part of two seconds, so the nearest defender covers a lot of ground.
        const air = logistic((room - 4.8 - (d / 17 - 0.1) * 5.8) / 1.2) * calm * 0.76;
        consider(noise(air * worth * 0.92 - (1 - air) * lose), "lob", { dx, dz, to: m.id, odds: air });
      }
    }
    if (off || m.line === "gk" || m.line === "def") continue;
    // Slide it in behind for someone to run onto, trying a few different balls into the space.
    const ahead = (m.x - b.x) * dir;
    if (spaceBehind > 9 && ahead > -4 && m.x * dir > team.lineX - 9) {
      const goalward = Math.atan2(-m.z * 0.55, dir * PITCH.halfL - m.x);
      let bestScore = -Infinity;
      let ball = null;
      for (let k = 0; k < 9; k += 1) {
        const run = 5.5 + (k % 3) * 4 + m.spd * 0.7;
        const a = goalward + (((k / 3) | 0) - 1) * 0.55;
        const sx = m.x + Math.cos(a) * run;
        const sz = m.z + Math.sin(a) * run;
        if (sx * dir > PITCH.halfL - 5 || Math.abs(sz) > PITCH.halfW - 2) continue;
        const sd = Math.hypot(sx - b.x, sz - b.z);
        if (sd > 36 || sd < 6) continue;
        const mine = timeToReach(m, sx, sz, sprintSpeed(m));
        let theirs = 9;
        for (const q of sim.teams[foe].players) {
          if (q.off) continue;
          theirs = Math.min(theirs, timeToReach(q, sx, sz, sprintSpeed(q)) + (q.role === "G" ? 0 : 0.12));
        }
        if (theirs - mine < -0.1) continue;
        let v0 = 10;
        while (v0 < 25 && rollTime(v0, sd) > mine) v0 += 1;
        const lane = sim.laneMargin(b.x, b.z, sx, sz, v0, foe);
        // Chipped over the top it hangs, which gives the defence time to recover.
        const late = lane > 0.02 ? 0 : sd > 13 ? sd / 15 : 9;
        const ok = logistic((theirs - Math.max(mine, late) - 0.02) / 0.16) * (late ? 0.44 : 0.88) * calm;
        const score = ok * placeValue(dir, sx, sz) * (late ? 1.3 : 2) - (1 - ok) * placeValue(-dir, sx, sz) * 0.9;
        if (score > bestScore) {
          bestScore = score;
          ball = { dx: (sx - b.x) / sd, dz: (sz - b.z) / sd, to: m.id, tx: sx, tz: sz, odds: ok };
        }
      }
      if (ball) consider(noise(bestScore), "through", ball);
    }
    // Cross it for someone in the box.
    if (wide && PITCH.halfL - m.x * dir < 15 && Math.abs(m.z) < 11 && d > 13) {
      // Away from the keeper and with half a yard: worth a try. Straight at the keeper: not.
      const claim = clamp01((Math.hypot(tx - keeper.x, tz - keeper.z) - 2.5) / 5);
      const ok = clamp(0.1 + open * 0.13, 0.1, 0.55) * clamp(1.5 - d / 32, 0.35, 1) * lerp(0.25, 1, claim);
      consider(noise(ok * 0.23), "cross", { dx, dz, to: m.id, odds: ok });
    }
  }
}

function weighRuns(sim, p, team, noise, hurry) {
  const { dir } = team;
  const foes = sim.teams[1 - p.team].players;
  const pace = runSpeed(p) * MOVE.carryRunScale;
  const goalward = Math.atan2(-p.z, dir * PITCH.halfL - p.x);
  const stale = 1 - 0.45 * clamp01((sim.now - p.gotAt - 1.2) / 4) * (p.x * dir > 22 ? 0.4 : 1);
  const daring = p.x * dir > 8 ? 0.05 + hurry * 0.05 : 0;
  let best = -Infinity;
  for (let i = 0; i < 12; i += 1) {
    const a = goalward + (i * Math.PI) / 6;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    if (Math.abs(p.x + dx * 5) > PITCH.halfL - 1.2 || Math.abs(p.z + dz * 5) > PITCH.halfW - 1.2) continue;
    const x = clamp(p.x + dx * 9, -PITCH.halfL + 2, PITCH.halfL - 2);
    const z = clamp(p.z + dz * 9, -PITCH.halfW + 2, PITCH.halfW - 2);
    let gap = 3;
    let clear = 14;
    for (const q of foes) {
      if (q.off || q.act?.type === "fall") continue;
      for (let s = 1; s <= 3; s += 1) {
        const r = s * 1.9;
        const t = r / pace;
        const d = Math.hypot(q.x + q.vx * t * 0.6 - p.x - dx * r, q.z + q.vz * t * 0.6 - p.z - dz * r);
        const m = (d - 1.05) / 6 - t * 0.38;
        if (m < gap) gap = m;
      }
      const along = (q.x - p.x) * dx + (q.z - p.z) * dz;
      if (along > 0 && along < clear && Math.abs((q.x - p.x) * dz - (q.z - p.z) * dx) < 1.5 + along * 0.32) clear = along;
    }
    // Up the other end it is worth taking a defender on.
    const keep = logistic((gap + 0.12 + daring + p.rate.dribble * 0.012) / 0.12);
    const same = dx * p.dirX + dz * p.dirZ;
    const turn = dx * Math.sin(p.heading) + dz * Math.cos(p.heading);
    const drive = dx * dir * (0.12 + hurry * 0.15);
    // The touchline is an extra defender, and nobody likes a team-mate who never passes.
    const pinned = clamp01((Math.abs(p.z + dz * 6) - 25) / 8) * (p.x * dir > 24 ? 0.05 : 0.3);
    const score = keep * placeValue(dir, x, z) * (0.98 + same * 0.06 + turn * 0.07 + drive - pinned) * stale - (1 - keep) * placeValue(-dir, x, z) * 0.9;
    if (score > best) {
      best = score;
      pick.dx = dx;
      pick.dz = dz;
      pick.dash = clear > 7.5 && same > 0.5;
    }
  }
  if (best > -Infinity) consider(noise(best), "run", null);
}

function decide(sim, p, team, brain) {
  const { rng } = sim;
  // Misjudging an option by a bit: weaker sides do it more.
  const noise = (score) => score + rng.gauss() * brain.noise * (Math.abs(score) * 0.5 + 0.0015);
  const u = (p.x * team.dir + PITCH.halfL) / (2 * PITCH.halfL);
  const close = sim.nearestOpponent(p.x, p.z, p.team);
  const settled = sim.now - p.gotAt > brain.hold * (close < 2.4 ? 0.4 : 1) + 0.08;
  // The longer a side has had it, the more it looks forward.
  const late = sim.fatigue();
  const hurry = Math.max(Math.min(1, late), clamp01((sim.now - team.wonAt - 2) / 7));
  pick.score = -Infinity;
  weighRuns(sim, p, team, noise, hurry);
  if (settled) {
    const d = Math.hypot(team.dir * PITCH.halfL - p.x, p.z);
    if (d < 33) {
      const chance = shotChance(sim, p, p.x, p.z);
      // Worth a hit from range now and then when nobody is closing.
      const range = d < 27 + late * 5 && close > 1.7 - late ? 0.036 + hurry * 0.012 + late * 0.05 : 0;
      if (chance > 0.02) consider(noise(chance * (1.7 + hurry * 0.5) + range), "shot", null);
    }
    weighPasses(sim, p, team, brain, noise, hurry);
    // Nothing on, someone closing in, own goal nearby: get rid of it.
    if (u < 0.24 && close < 2.6) consider(0.003, "clear", { dx: team.dir, dz: 0 });
  }
  if (pick.kind === "run") {
    p.dirX = pick.dx;
    p.dirZ = pick.dz;
    p.dash = pick.dash && p.stamina > 0.15;
    return;
  }
  const spec = pick.kind === "shot" ? aimAtGoal(sim, p) : pick.spec;
  startKick(sim, p, pick.kind, spec);
}

/** Run the computer player who has the ball. */
export function carry(sim, p, dt) {
  const team = sim.teams[p.team];
  const { brain } = team;
  p.think -= dt;
  p.face = null;
  if (p.think <= 0 && !p.act) {
    p.think = brain.think * sim.rng.range(0.75, 1.3);
    decide(sim, p, team, brain);
  }
  p.wx = p.dirX;
  p.wz = p.dirZ;
  p.pace = p.dash ? sprintSpeed(p) * MOVE.carrySprintScale : runSpeed(p) * MOVE.carryRunScale;
}

export const faceGoal = (dir, x, z) => headingOf(dir * PITCH.halfL - x, -z);
