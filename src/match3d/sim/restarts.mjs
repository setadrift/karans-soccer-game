// Kick-offs, throw-ins, goal kicks, corners, free kicks and penalties:
// where everyone stands, how a person aims, and what the computer does with them.
import { BALL, MATCH, PITCH } from "../config.mjs";
import { clamp, headingOf, lerp } from "../math.mjs";
import { pickReceiver, startKick, startThrow } from "./actions.mjs";
import { guessDive } from "./keeper.mjs";
import { formationSpot } from "./teamAI.mjs";

const TIMING = {
  kickoff: { hold: 0.9, limit: 4 },
  throw: { hold: 0.9, limit: 6.5 },
  goalkick: { hold: 1.1, limit: 8 },
  corner: { hold: 1.5, limit: MATCH.humanRestartLimit },
  freekick: { hold: 1.4, limit: MATCH.humanRestartLimit },
  penalty: { hold: 1.7, limit: MATCH.humanRestartLimit },
};
const LENGTH = PITCH.halfL * 2;
const spot = { u: 0, w: 0 };

function put(p, x, z) {
  p.x = p.px = p.tx = clamp(x, -PITCH.halfL - 1.2, PITCH.halfL + 1.2);
  p.z = p.pz = p.tz = clamp(z, -PITCH.halfW - 1.2, PITCH.halfW + 1.2);
}

/** Everyone in their normal shape for a ball at (x, z). */
function shapeUp(sim, set) {
  for (const team of sim.teams) {
    const ball = (set.x * team.dir + PITCH.halfL) / LENGTH;
    const across = clamp((set.z * team.dir) / PITCH.halfW, -1, 1);
    const attack = team.id === set.team;
    for (const p of team.players) {
      if (p.off) continue;
      if (p.role === "G") {
        const out = clamp(1 + ball * 11, 1, 12);
        put(p, -team.dir * (PITCH.halfL - out), clamp(across * team.dir * 3, -2.4, 2.4));
        continue;
      }
      formationSpot(p.slot, ball, across, attack, spot);
      let up = spot.u * LENGTH - PITCH.halfL;
      if (attack) up = Math.min(up, Math.max(sim.offsideLine(team.id) - 1.2, set.x * team.dir));
      put(p, team.dir * up, team.dir * spot.w * PITCH.halfW);
    }
  }
}

/** Push opponents back the distance the laws ask for. */
function giveRoom(sim, set, metres) {
  for (const p of sim.teams[1 - set.team].players) {
    if (p.off || set.wall.includes(p.id)) continue;
    let dx = p.x - set.x;
    let dz = p.z - set.z;
    let d = Math.hypot(dx, dz);
    if (d >= metres) continue;
    if (d < 0.5) {
      dx = -sim.teams[set.team].dir * -1;
      dz = -Math.sign(set.z || 1);
      d = Math.hypot(dx, dz);
    }
    put(p, set.x + (dx / d) * metres, set.z + (dz / d) * metres);
  }
}

const available = (team, slots) => slots.map((s) => team.players[s]).filter((p) => !p.off);
const best = (list, score) => list.reduce((a, p) => (a === null || score(p) > score(a) ? p : a), null);
const anyone = (team) => team.players.find((p) => !p.off && p.role !== "G") || team.keeper;

function chooseTaker(sim, set) {
  const team = sim.teams[set.team];
  const nearest = (slots) => best(available(team, slots), (p) => -Math.hypot(p.x - set.x, p.z - set.z));
  switch (set.kind) {
    case "kickoff":
      return available(team, [9, 7, 5, 10, 8])[0] || anyone(team);
    case "goalkick":
      // With the keeper sent off, whoever is nearest takes it.
      return team.keeper.off ? nearest([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) || anyone(team) : team.keeper;
    case "corner":
      return best(available(team, [5, 7, 8, 10]), (p) => p.rate.pass) || anyone(team);
    case "penalty":
      return best(available(team, [5, 6, 7, 8, 9, 10]), (p) => p.rate.shot + (p.info.captain ? 0.6 : 0)) || anyone(team);
    case "freekick": {
      const d = Math.hypot(team.dir * PITCH.halfL - set.x, set.z);
      if (d < 34) return best(available(team, [5, 7, 8, 9, 10]), (p) => p.rate.shot + p.rate.pass * 0.3) || anyone(team);
      return nearest([1, 2, 3, 4, 5, 6, 7]) || anyone(team);
    }
    default:
      return nearest([1, 4, 5, 6, 7, 8, 10]) || anyone(team);
  }
}

// ---------------------------------------------------------------- where everyone stands

function placeKickoff(sim, set, taker) {
  for (const team of sim.teams) {
    for (const p of team.players) {
      if (p.off) continue;
      const base = sim.formation[p.slot];
      const up = Math.min(base.u * 0.74, 0.482) * LENGTH - PITCH.halfL;
      let x = team.dir * up;
      let z = team.dir * base.w * PITCH.halfW;
      if (p.role === "G") x = -team.dir * (PITCH.halfL - 4);
      if (team.id !== set.team && Math.hypot(x, z) < PITCH.circleR + 0.6) x = -team.dir * (PITCH.circleR + 0.9);
      put(p, x, z);
    }
  }
  const { dir } = sim.teams[set.team];
  put(taker, -dir * 0.55, 0);
  const partner = available(sim.teams[set.team], [6, 5, 7])[0];
  if (partner && partner !== taker) put(partner, -dir * 10, dir * 1.5);
}

function placeThrow(sim, set, taker) {
  shapeUp(sim, set);
  const team = sim.teams[set.team];
  const inside = -Math.sign(set.z);
  put(taker, set.x, set.z - inside * 0.42);
  const helpers = team.players
    .filter((p) => !p.off && p !== taker && p.role !== "G" && p.line !== "def")
    .sort((a, b) => Math.hypot(a.x - set.x, a.z - set.z) - Math.hypot(b.x - set.x, b.z - set.z));
  const offsets = [[9, 3], [1, 11], [-9, 6], [17, 7]];
  const limit = PITCH.halfL - 2;
  helpers.slice(0, 4).forEach((p, i) => {
    const x = set.x + team.dir * offsets[i][0];
    // Close to a corner flag there is no pitch left that way: that helper stays in the team's shape.
    if (Math.abs(x) > limit + 2.5) return;
    put(p, clamp(x, -limit, limit), set.z + inside * offsets[i][1]);
  });
  const foes = sim.teams[1 - set.team].players.filter((p) => !p.off && p.role !== "G" && p.line !== "fwd");
  for (const p of helpers.slice(0, 4)) {
    const q = best(foes, (f) => -Math.hypot(f.x - p.x, f.z - p.z));
    if (!q) break;
    foes.splice(foes.indexOf(q), 1);
    put(q, clamp(p.x + team.dir * 1.9, -PITCH.halfL + 0.5, PITCH.halfL - 0.5), p.z - inside * 0.9);
  }
  giveRoom(sim, set, 2.6);
}

function placeGoalKick(sim, set, taker) {
  const team = sim.teams[set.team];
  const rival = sim.teams[1 - set.team];
  const shape = [null, [0.2, -0.86], [0.085, -0.4], [0.085, 0.4], [0.2, 0.86], [0.38, -0.36], [0.235, 0.04], [0.41, 0.34], [0.57, -0.74], [0.6, 0], [0.57, 0.74]];
  for (const p of team.players) {
    if (p.off || p.role === "G") continue;
    const [u, w] = shape[p.slot];
    put(p, team.dir * (u * LENGTH - PITCH.halfL), team.dir * w * PITCH.halfW);
  }
  const press = [null, [0.4, -0.66], [0.36, -0.2], [0.36, 0.2], [0.4, 0.66], [0.6, -0.34], [0.5, 0], [0.62, 0.3], [0.72, -0.58], [0.765, 0], [0.72, 0.58]];
  for (const p of rival.players) {
    if (p.off) continue;
    if (p.role === "G") put(p, -rival.dir * (PITCH.halfL - 11), 0);
    else put(p, rival.dir * (press[p.slot][0] * LENGTH - PITCH.halfL), rival.dir * press[p.slot][1] * PITCH.halfW);
  }
  put(taker, set.x - team.dir * 2.6, set.z - Math.sign(set.z) * 1.1);
}

/** Stand each marker a step goal-side of the attacker they are looking after. */
function markUp(sim, markers, attackers, goalX) {
  for (const a of attackers) {
    const m = best(markers, (p) => p.rate.defense - Math.hypot(p.tx - a.x, p.tz - a.z) * 0.05);
    if (!m) return;
    markers.splice(markers.indexOf(m), 1);
    const dx = goalX - a.x;
    const dz = -a.z;
    const d = Math.hypot(dx, dz) || 1;
    put(m, a.x + (dx / d) * 1.15, a.z + (dz / d) * 1.15);
  }
}

function placeCorner(sim, set, taker) {
  const team = sim.teams[set.team];
  const rival = sim.teams[1 - set.team];
  const s = Math.sign(set.z);
  const gx = team.dir * PITCH.halfL;
  const at = (depth, z) => [gx - team.dir * depth, z];
  const jobs = {
    9: at(6.5, s * 2.4), 8: at(7.5, -s * 5.5), 10: at(7.5, -s * 5.5), 2: at(10.5, s * 0.6), 3: at(9.5, -s * 2.6),
    7: at(14.5, s * 3), 5: at(19, -s * 4), 6: at(28, 0), 1: at(46, -s * 9), 4: at(46, s * 9),
  };
  // The full back on this side offers it short; whichever winger is spare attacks the edge.
  const shortSlot = s * team.dir < 0 ? 1 : 4;
  jobs[shortSlot] = at(8, s * 25);
  const spare = [8, 10].find((slot) => slot !== taker.slot);
  const other = spare === 8 ? 10 : 8;
  if (taker.slot !== other) jobs[other] = at(12, s * 7);
  const inBox = [];
  for (const p of team.players) {
    if (p.off) continue;
    if (p.role === "G") {
      put(p, -team.dir * (PITCH.halfL - 14), 0);
      continue;
    }
    if (p === taker) continue;
    const [x, z] = jobs[p.slot];
    put(p, x + sim.rng.range(-0.8, 0.8), z + sim.rng.range(-0.8, 0.8));
    if (Math.abs(gx - x) < 16) inBox.push(p);
  }
  put(taker, set.x + team.dir * 0.7, set.z + s * 1.1);
  const keeper = rival.keeper;
  if (!keeper.off) put(keeper, gx - team.dir * 0.9, -s * 0.4);
  const men = rival.players.filter((p) => !p.off && p.role !== "G");
  const upfield = men.find((p) => p.slot === 9) || men[men.length - 1];
  if (upfield) {
    men.splice(men.indexOf(upfield), 1);
    put(upfield, gx - team.dir * 43, -s * 4);
  }
  const edge = men.find((p) => p.line === "fwd");
  if (edge) {
    men.splice(men.indexOf(edge), 1);
    put(edge, gx - team.dir * 17.5, s * 2);
  }
  markUp(sim, men, inBox.sort((a, b) => Math.abs(gx - a.x) - Math.abs(gx - b.x)), gx);
  const zones = [at(1.4, s * 3.3), at(5.2, s * 4.6), at(5, 0), at(10, s * 14)];
  men.forEach((p, i) => put(p, ...zones[i % zones.length]));
  giveRoom(sim, set, PITCH.circleR);
}

function placeFreeKick(sim, set, taker) {
  const team = sim.teams[set.team];
  const rival = sim.teams[1 - set.team];
  const gx = team.dir * PITCH.halfL;
  const d = Math.hypot(gx - set.x, set.z);
  shapeUp(sim, set);
  if (d < 38) {
    const s = Math.sign(set.z || 1);
    const line = Math.min(PITCH.halfL - 9, Math.max(PITCH.halfL - 19, set.x * team.dir + 9));
    const runners = team.players.filter((p) => !p.off && p !== taker && [2, 3, 7, 8, 9, 10].includes(p.slot)).slice(0, 5);
    runners.forEach((p, i) => put(p, team.dir * (line - 0.6 - (i % 2) * 1.6), -s * (i * 3.1 - 5) + set.z * 0.15));
    const men = rival.players.filter((p) => !p.off && p.role !== "G");
    if (d < 31) {
      const count = Math.abs(set.z) < 13 ? 4 : 2;
      // Covers the near side of the goal; the keeper takes the rest.
      const tz = s * 1.9;
      const dx = gx - set.x;
      const dz = tz - set.z;
      const n = Math.hypot(dx, dz);
      const cx = set.x + (dx / n) * PITCH.circleR;
      const cz = set.z + (dz / n) * PITCH.circleR;
      const wall = [7, 5, 9, 10, 8, 6].map((slot) => men.find((p) => p.slot === slot)).filter(Boolean).slice(0, count);
      wall.forEach((p, i) => {
        const k = (i - (wall.length - 1) / 2) * 0.62;
        men.splice(men.indexOf(p), 1);
        put(p, cx - (dz / n) * k, cz + (dx / n) * k);
        set.wall.push(p.id);
      });
      if (!rival.keeper.off) put(rival.keeper, gx - team.dir * 0.8, -s * 1);
    }
    markUp(sim, men, runners, gx);
    set.near = d < 32;
  }
  giveRoom(sim, set, PITCH.circleR);
  const n = Math.hypot(gx - set.x, set.z) || 1;
  const back = d < 38 ? 3 : 1.6;
  put(taker, set.x - ((gx - set.x) / n) * back, set.z + (set.z / n) * back + (d < 38 ? 1 : 0.3));
}

function placePenalty(sim, set, taker) {
  const team = sim.teams[set.team];
  const rival = sim.teams[1 - set.team];
  const gx = team.dir * PITCH.halfL;
  const others = [...team.players, ...rival.players].filter((p) => !p.off && p.role !== "G" && p !== taker);
  others.sort((a, b) => (a.slot * 7 + a.team * 3) % 11 - ((b.slot * 7 + b.team * 3) % 11));
  others.forEach((p, i) => {
    const row = i % 2;
    const z = ((i >> 1) - (others.length / 2 - 1) / 2) * 3.4;
    const arc = Math.abs(z) < 8 ? 2.8 : 0;
    put(p, gx - team.dir * (PITCH.penDepth + 1.3 + arc + row * 2.3), z + row * 1.2);
  });
  put(taker, set.x - team.dir * 3.4, 1.1);
  if (!team.keeper.off) put(team.keeper, -team.dir * (PITCH.halfL - 16), 0);
  if (!rival.keeper.off) put(rival.keeper, gx, 0);
  set.near = true;
}

const PLACE = {
  kickoff: placeKickoff, throw: placeThrow, goalkick: placeGoalKick, corner: placeCorner, freekick: placeFreeKick, penalty: placePenalty,
};

export function beginRestart(sim, spec) {
  const set = {
    kind: spec.kind, team: spec.team, x: spec.x, z: spec.z, t: 0, taker: -1, taken: false, face: 0,
    near: false, wall: [], aim: "none", aimX: 0, aimZ: 0, power: 0, charging: false, dive: 0, dived: false, human: null,
  };
  sim.phase = "setpiece";
  sim.t = 0;
  sim.next = null;
  sim.owner = -1;
  sim.held = -1;
  sim.pass = null;
  sim.shot = null;
  sim.lastShot = null;
  sim.set = set;
  sim.control = spec.team;
  sim.resetBall(set.x, set.z, BALL.r);
  for (const team of sim.teams) {
    team.shape = team.id === set.team ? 1 : 0;
    team.wonAt = sim.now;
    team.rush = false;
    team.presser = team.cover = -1;
    team.lineX = sim.offsideLine(team.id);
  }
  for (const p of sim.players) {
    p.act = null;
    p.queue = null;
    p.run = null;
    p.mark = -1;
    p.stun = p.cool = 0;
    p.vx = p.vz = p.wx = p.wz = p.pace = p.spd = p.y = p.py = 0;
    p.glide = 0;
    p.offX = p.offZ = 0;
    p.planned = null;
    p.auto = true;
  }
  const taker = chooseTaker(sim, set);
  set.taker = taker.id;
  PLACE[set.kind](sim, set, taker);
  for (const team of sim.teams) team.lineX = sim.offsideLine(team.id);
  const { dir } = sim.teams[set.team];
  const gx = dir * PITCH.halfL;
  if (set.kind === "throw") {
    set.face = headingOf(dir * 0.35, -Math.sign(set.z));
    sim.held = taker.id;
    sim.resetBall(taker.x, taker.z, 2.08);
  } else if (set.kind === "kickoff") set.face = headingOf(dir, 0);
  else if (set.kind === "corner") {
    set.face = headingOf(-dir * 0.12, -Math.sign(set.z));
    set.aim = "ground";
    set.aimX = gx - dir * 8.5;
    set.aimZ = Math.sign(set.z) * 1.2;
  } else {
    set.face = headingOf(set.x - taker.x, set.z - taker.z);
    if (set.near) {
      set.aim = "goal";
      set.aimX = gx;
      set.aimZ = set.kind === "penalty" ? 0 : -Math.sign(set.z || 1) * 2.4;
    }
  }
  for (const p of sim.players) {
    const heading = p === taker ? set.face : headingOf(set.x - p.x, set.z - p.z);
    p.heading = p.ph = heading;
    p.pg = p.gait;
    p.face = null;
  }
  for (const h of sim.humans) {
    h.charging = false;
    if (h.team === set.team) {
      sim.takeControl(h, taker.id);
      set.human = h.index;
    } else if (set.kind === "penalty" && !sim.teams[h.team].keeper.off) sim.takeControl(h, sim.teams[h.team].keeper.id);
    else {
      const near = best(sim.teams[h.team].players.filter((p) => !p.off && p.role !== "G" && !set.wall.includes(p.id)), (p) => -Math.hypot(p.x - set.x, p.z - set.z));
      if (near) sim.takeControl(h, near.id);
    }
    sim.players[h.id].auto = true;
  }
  sim.pathDirty = true;
  sim.emit("cut", set.x, 0, set.z, 1, taker.id, { kind: set.kind, team: set.team });
}

// ---------------------------------------------------------------- taking it

function take(sim, kind, spec) {
  const { set } = sim;
  if (set.taken) return;
  const p = sim.players[set.taker];
  set.taken = true;
  const free = set.kind === "throw" || set.kind === "goalkick" || set.kind === "corner";
  if (set.kind === "throw") {
    startThrow(p, "throwin", { ...spec, free });
    return;
  }
  const full = { ...spec, free };
  const d = Math.hypot(set.x - p.x, set.z - p.z);
  if (d > 1) {
    p.act = {
      type: "runup", t: 0, end: 3.2, done: false, heading: headingOf(spec.dx, spec.dz),
      x: set.x - spec.dx * 0.42, z: set.z - spec.dz * 0.42, kick: kind, spec: full,
    };
  } else startKick(sim, p, kind, full);
}

function toward(p, x, z) {
  const d = Math.hypot(x - p.x, z - p.z) || 1;
  return { dx: (x - p.x) / d, dz: (z - p.z) / d };
}

/** Best-placed team-mate for a simple restart pass. */
function openMate(sim, p, min, max, ahead) {
  const { dir } = sim.teams[p.team];
  let pick = null;
  let score = -Infinity;
  for (const m of sim.teams[p.team].players) {
    if (m === p || m.off || m.role === "G") continue;
    const d = Math.hypot(m.x - p.x, m.z - p.z);
    if (d < min || d > max) continue;
    const s = Math.min(9, sim.nearestOpponent(m.x, m.z, p.team)) * 0.14
      + clamp(sim.laneMargin(p.x, p.z, m.x, m.z, 14, 1 - p.team), -0.6, 0.5) * 1.2
      + (m.x - p.x) * dir * 0.01 * ahead + sim.rng.gauss() * 0.18;
    if (s > score) {
      score = s;
      pick = m;
    }
  }
  return pick;
}

/** The team-mate nearest to (x, z): an outfield player if there is one, else the keeper, else nobody. */
function nearestMate(sim, p, x, z) {
  const mates = sim.teams[p.team].players.filter((m) => m !== p && !m.off);
  const outfield = mates.filter((m) => m.role !== "G");
  return best(outfield.length ? outfield : mates, (m) => -Math.hypot(m.x - x, m.z - z));
}

/** A ball played to `m`, or straight up the pitch if there is nobody to give it to. */
const give = (sim, p, m) => (m ? { ...toward(p, m.x, m.z), to: m.id } : { dx: sim.teams[p.team].dir, dz: 0, to: -1 });

function directShot(sim, set, p, power, aimZ) {
  const over = set.kind === "freekick" && set.wall.length > 0;
  const aimY = over ? lerp(1.3, 2.35, power) : lerp(0.35, 2.1, power);
  // Dead balls near goal are placed, not blasted: enough pace to beat the keeper, slow enough to dip.
  const strength = over ? lerp(0.32, 0.66, power) : lerp(0.35, 0.86, power);
  return { ...toward({ x: set.x, z: set.z }, set.aimX, aimZ), aimZ, aimY, power: strength, to: -1 };
}

function computerTakes(sim, set, p) {
  const team = sim.teams[set.team];
  const { dir } = team;
  const { rng } = sim;
  switch (set.kind) {
    case "kickoff": {
      take(sim, "pass", give(sim, p, openMate(sim, p, 5, 24, 0) || nearestMate(sim, p, p.x, p.z)));
      return;
    }
    case "throw": {
      take(sim, "throw", give(sim, p, openMate(sim, p, 4, 20, 0.6) || nearestMate(sim, p, p.x, p.z)));
      return;
    }
    case "goalkick": {
      const m = rng.chance(0.62) ? openMate(sim, p, 8, 34, 0) : null;
      if (m && sim.nearestOpponent(m.x, m.z, p.team) > 6) {
        take(sim, "pass", { ...toward(p, m.x, m.z), to: m.id });
        return;
      }
      const far = rng.pick(available(team, [8, 9, 10, 7]).filter((q) => q !== p)) || nearestMate(sim, p, p.x, p.z);
      take(sim, "lob", give(sim, p, far));
      return;
    }
    case "corner": {
      const short = rng.chance(0.14) ? openMate(sim, p, 5, 15, 0) : null;
      if (short) {
        take(sim, "pass", { ...toward(p, short.x, short.z), to: short.id });
        return;
      }
      const gx = dir * PITCH.halfL;
      const s = Math.sign(set.z);
      const [depth, z] = rng.pick([[5.5, s * 3.2], [8.5, 0], [8, -s * 4.8], [10, s * 1.5]]);
      const tx = gx - dir * (depth + rng.gauss() * 0.7);
      const tz = z + rng.gauss() * 0.9;
      const m = nearestMate(sim, p, tx, tz);
      take(sim, "cross", { ...toward(p, tx, tz), to: m ? m.id : -1, tx, tz });
      return;
    }
    case "penalty": {
      const side = rng.chance(0.5) ? 1 : -1;
      take(sim, "shot", directShot(sim, set, p, clamp(0.45 + rng.gauss() * 0.16, 0.15, 0.85), side * rng.range(1.9, 3.15)));
      return;
    }
    default: {
      const d = Math.hypot(dir * PITCH.halfL - set.x, set.z);
      if (set.near && Math.abs(set.z) < 16 && rng.chance(d < 27 ? 0.8 : 0.45)) {
        const spec = directShot(sim, set, p, clamp(0.55 + rng.gauss() * 0.15, 0.25, 0.9), Math.sign(set.aimZ) * rng.range(1.9, 3.1) * (rng.chance(0.78) ? 1 : -1));
        take(sim, "shot", spec);
        return;
      }
      if (d < 44) {
        const gx = dir * PITCH.halfL;
        const tx = gx - dir * rng.range(7, 11);
        const tz = rng.range(-5, 5);
        const m = nearestMate(sim, p, tx, tz);
        take(sim, "cross", { ...toward(p, tx, tz), to: m ? m.id : -1, tx, tz });
        return;
      }
      take(sim, "pass", give(sim, p, openMate(sim, p, 6, 30, 1) || nearestMate(sim, p, p.x, p.z)));
    }
  }
}

export function stepRestart(sim, dt) {
  const { set } = sim;
  if (!set) return;
  set.t += dt;
  const p = sim.players[set.taker];
  const a = p.act;
  if (a?.type === "runup") {
    if (Math.hypot(a.x - p.x, a.z - p.z) < 0.34 || a.t > 2.4) startKick(sim, p, a.kick, a.spec);
    return;
  }
  if (set.taken) {
    if (set.kind === "penalty" && !set.dived && a?.type === "kick" && a.t > a.at - 0.06) {
      set.dived = true;
      const keeper = sim.teams[1 - set.team].keeper;
      const h = sim.humanFor(1 - set.team);
      const { brain } = sim.teams[1 - set.team];
      let side = 0;
      if (h) side = set.dive;
      else if (sim.rng.chance(0.68)) side = sim.rng.chance(0.13 * brain.keeper) ? Math.sign(a.aimZ) : sim.rng.chance(0.5) ? 1 : -1;
      if (side && !keeper.off) guessDive(sim, keeper, side);
    }
    // Something went wrong with the kick (a mistimed run-up): let them try again.
    if (!a && set.t > 0.5) set.taken = false;
    return;
  }
  const person = set.human !== null;
  const { hold, limit } = TIMING[set.kind];
  if (set.t > (person ? limit : hold)) computerTakes(sim, set, p);
}

// ---------------------------------------------------------------- a person taking (or facing) it

export function humanRestart(sim, h, pad, dt) {
  const { set } = sim;
  if (!set) return;
  if (h.id >= 0) sim.players[h.id].auto = true;
  if (h.team !== set.team) {
    if (set.kind === "penalty") set.dive = h.live && Math.abs(h.dz) > 0.3 ? Math.sign(h.dz) : 0;
    return;
  }
  if (set.taken || set.t < 0.25) return;
  const p = sim.players[set.taker];
  const { dir } = sim.teams[set.team];
  const pressed = pad.passDown || pad.shootDown || pad.lobDown || pad.throughDown;

  if (set.aim === "ground" && h.live) {
    set.aimX = clamp(set.aimX + h.dx * h.mag * 13 * dt, dir > 0 ? 28 : -PITCH.halfL + 1.5, dir > 0 ? PITCH.halfL - 1.5 : -28);
    set.aimZ = clamp(set.aimZ + h.dz * h.mag * 13 * dt, -20, 20);
  } else if (set.aim === "goal" && h.live) set.aimZ = clamp(set.aimZ + h.dz * h.mag * 5.2 * dt, -4.4, 4.4);

  const dx = h.live ? h.dx : Math.sin(set.face);
  const dz = h.live ? h.dz : Math.cos(set.face);
  const passTo = (kind) => {
    const m = pickReceiver(sim, p, dx, dz, kind) || (kind === "pass" ? openMate(sim, p, 3, 34, 0.3) : null);
    return m ? { ...toward(p, m.x, m.z), to: m.id } : { dx, dz, to: -1 };
  };

  if (set.aim === "goal") {
    // Hold the shot button for height and power, let go to strike.
    if (set.charging) {
      set.power = Math.min(1, set.power + dt / 0.95);
      if (!pad.shoot || pad.shootUp) {
        set.charging = false;
        take(sim, "shot", directShot(sim, set, p, set.power, set.aimZ));
      }
      return;
    }
    if (pad.shootDown) {
      set.charging = true;
      set.power = 0.08;
      return;
    }
    if (set.kind === "penalty") {
      if (pressed) take(sim, "shot", directShot(sim, set, p, 0.4, set.aimZ));
      return;
    }
  }
  if (!pressed) return;
  switch (set.kind) {
    case "kickoff": {
      const m = h.live ? pickReceiver(sim, p, dx, dz, "pass") : null;
      const to = m || available(sim.teams[set.team], [6, 5, 7]).find((q) => q !== p) || nearestMate(sim, p, p.x, p.z);
      take(sim, "pass", give(sim, p, to));
      return;
    }
    case "throw": {
      if (pad.passDown || pad.throughDown) take(sim, "throw", passTo("pass"));
      else {
        const m = pickReceiver(sim, p, dx, dz, "lob");
        take(sim, "throw", m ? { ...toward(p, m.x, m.z), to: m.id, long: true } : { dx, dz, to: -1, long: true });
      }
      return;
    }
    case "corner": {
      if (pad.passDown) {
        take(sim, "pass", give(sim, p, openMate(sim, p, 4, 16, 0) || nearestMate(sim, p, p.x, p.z)));
        return;
      }
      const m = nearestMate(sim, p, set.aimX, set.aimZ);
      take(sim, "cross", { ...toward(p, set.aimX, set.aimZ), to: m ? m.id : -1, tx: set.aimX, tz: set.aimZ });
      return;
    }
    default:
      if (pad.passDown) take(sim, "pass", passTo("pass"));
      else if (pad.throughDown) {
        const m = pickReceiver(sim, p, dx, dz, "through");
        take(sim, m ? "through" : "lob", m ? { dx, dz, to: m.id } : { dx, dz, to: -1 });
      } else {
        const m = pickReceiver(sim, p, dx, dz, "lob");
        take(sim, "lob", m ? { ...toward(p, m.x, m.z), to: m.id } : { dx, dz, to: -1, tx: p.x + dx * 44, tz: p.z + dz * 44 });
      }
  }
}
