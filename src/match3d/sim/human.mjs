// Turns a person's stick and buttons into what their player does, and picks who they control.
import { MOVE, PITCH } from "../config.mjs";
import { clamp, clamp01, headingOf, lerp } from "../math.mjs";
import { pickReceiver, startKick, startSlide, startTackle } from "./actions.mjs";
import { comeOut, keeperPass } from "./keeper.mjs";
import { runSpeed, runTo, sprintSpeed, timeToReach } from "./movement.mjs";
import { humanRestart } from "./restarts.mjs";
import { contain } from "./teamAI.mjs";

const DEADZONE = 0.24;
const CHARGE_TIME = 0.75;
const QUEUE_TIME = 0.65;

export const createHuman = (team, index) => ({
  index, team, id: -1, live: false, dx: 1, dz: 0, mag: 0, since: 0, hold: 0, idle: 0, lastSwitch: -9,
  charging: false, charge: 0, recent: -1, checkIn: 0,
});

export function readStick(h, pad) {
  const mag = Math.min(1, Math.hypot(pad.x, pad.z));
  h.live = mag > DEADZONE;
  h.mag = h.live ? mag : 0;
  if (h.live) {
    h.dx = pad.x / Math.hypot(pad.x, pad.z);
    h.dz = pad.z / Math.hypot(pad.x, pad.z);
  }
}

// ---------------------------------------------------------------- kicking

/** Turn "shoot that way, this hard" into a spot in the goal. */
function aimShot(sim, p, h, power) {
  const team = sim.teams[p.team];
  const gx = team.dir * PITCH.halfL;
  const keeper = sim.teams[1 - p.team].keeper;
  let aimZ;
  if (h.live && Math.abs(h.dz) > 0.3) aimZ = Math.sign(h.dz) * lerp(1.7, 3.15, clamp01((Math.abs(h.dz) - 0.3) / 0.5));
  else {
    // Straight ahead: go for whichever side the keeper has left open.
    const cover = keeper.z - p.z * clamp01(Math.abs(gx - keeper.x) / Math.max(4, Math.abs(gx - p.x)));
    aimZ = cover > 0 ? -2.75 : 2.75;
  }
  const n = Math.hypot(gx - p.x, aimZ - p.z) || 1;
  return { dx: (gx - p.x) / n, dz: (aimZ - p.z) / n, aimZ, aimY: lerp(0.3, 1.95, power ** 1.25), power: clamp(power, 0.12, 1) };
}

/** A crossing position: out wide and close to the goal line. */
const isWide = (sim, p) => p.x * sim.teams[p.team].dir > PITCH.halfL - 24 && Math.abs(p.z) > 12.5;

function crossTarget(sim, p, h) {
  const team = sim.teams[p.team];
  let best = null;
  let bestScore = -Infinity;
  for (const m of team.players) {
    if (m === p || m.off || m.role === "G") continue;
    const depth = PITCH.halfL - m.x * team.dir;
    if (depth > 19 || Math.abs(m.z) > 14) continue;
    const d = Math.hypot(m.x - p.x, m.z - p.z) || 1;
    const toward = h.live ? ((m.x - p.x) * h.dx + (m.z - p.z) * h.dz) / d : 0;
    const score = toward * 1.3 - Math.abs(depth - 8) * 0.05 + Math.min(3, sim.nearestOpponent(m.x, m.z, p.team)) * 0.2;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

function kickFor(sim, p, h, kind, power, first) {
  const team = sim.teams[p.team];
  let dx = h.live ? h.dx : Math.sin(p.heading);
  let dz = h.live ? h.dz : Math.cos(p.heading);
  if (kind === "shot") {
    if (p.x * team.dir < -14) return startKick(sim, p, "clear", { dx: team.dir, dz: dz * 0.4, first });
    const aim = aimShot(sim, p, h, power);
    return startKick(sim, p, "shot", { ...aim, first });
  }
  if (kind === "lob" && isWide(sim, p)) {
    const m = crossTarget(sim, p, h);
    const depth = 8.5;
    const tx = m ? undefined : team.dir * (PITCH.halfL - depth);
    const tz = m ? undefined : -Math.sign(p.z) * 1.5;
    const ax = m ? m.x : tx;
    const az = m ? m.z : tz;
    const n = Math.hypot(ax - p.x, az - p.z) || 1;
    return startKick(sim, p, "cross", { dx: (ax - p.x) / n, dz: (az - p.z) / n, to: m ? m.id : -1, tx, tz, first });
  }
  const m = pickReceiver(sim, p, dx, dz, kind);
  if (m && kind !== "through") {
    const n = Math.hypot(m.x - p.x, m.z - p.z) || 1;
    dx = (m.x - p.x) / n;
    dz = (m.z - p.z) / n;
  }
  return startKick(sim, p, kind, { dx, dz, to: m ? m.id : -1, first });
}

/** A button pressed before the ball arrived: play it first time. */
export function playQueued(sim, p) {
  const q = p.queue;
  p.queue = null;
  if (!q || q.until < sim.now) return false;
  if (q.spec) {
    startKick(sim, p, q.kind, { ...q.spec, first: true });
    return true;
  }
  const h = sim.humanFor(p.team);
  if (!h) return false;
  kickFor(sim, p, h.live ? h : { ...h, live: q.live, dx: q.dx, dz: q.dz }, q.kind, q.power, true);
  return true;
}

function press(sim, p, h, kind, power) {
  if (sim.owner === p.id) {
    if (!p.act) kickFor(sim, p, h, kind, power, false);
    else if (p.act.type === "tackle") p.queue = { kind, power, until: sim.now + 0.3, live: h.live, dx: h.dx, dz: h.dz };
    return;
  }
  // The ball is on its way. In the air: meet it with the head. On the ground: hit it first time.
  if (sim.ball.y > 1.25 || sim.ball.vy > 2) {
    const goalward = p.x * sim.teams[p.team].dir > PITCH.halfL - 20;
    const extra = { dx: h.live ? h.dx : sim.teams[p.team].dir, dz: h.live ? h.dz : 0 };
    if (kind === "shot" && h.live && Math.abs(h.dz) > 0.3) extra.aimZ = Math.sign(h.dz) * 2.6;
    const what = kind === "shot" ? (goalward ? "shot" : "clear") : "pass";
    if (!p.act && sim.tryHeader(p, what, extra)) return;
  }
  p.queue = { kind, power, until: sim.now + QUEUE_TIME + Math.min(0.5, p.eta < 90 ? p.eta : 0), live: h.live, dx: h.dx, dz: h.dz };
}

/** Swing the leg early when a queued kick is about to be met, so it is struck cleanly. */
export function firstTime(sim, p) {
  const q = p.queue;
  if (!q || p.act || sim.owner >= 0 || sim.held >= 0 || q.until < sim.now) return;
  const path = sim.path;
  for (let i = 2; i < 7; i += 1) {
    const t = i * path.dt;
    if (path.y[i] > 1.15) continue;
    if (Math.hypot(path.x[i] - p.x - p.vx * t, path.z[i] - p.z - p.vz * t) > 0.62) continue;
    if (!playQueued(sim, p) || !p.act) return;
    if (p.act.at < t) {
      p.act.end += t - p.act.at;
      p.act.at = t;
    }
    return;
  }
}

// ---------------------------------------------------------------- choosing who to control

function defenceScore(sim, p, bx, bz) {
  const dir = sim.teams[p.team].dir;
  const t = timeToReach(p, bx, bz, sprintSpeed(p));
  // Players between the ball and their own goal are worth more than ones chasing back.
  const beaten = (p.x - bx) * dir > 1.5 ? 0.75 : 0;
  return t + beaten + (p.act && p.act.type === "fall" ? 3 : 0) + p.stun;
}

function bestDefender(sim, h, skip) {
  const b = sim.ball;
  let tx = b.x;
  let tz = b.z;
  if (sim.owner >= 0) {
    const c = sim.players[sim.owner];
    tx = c.x + c.vx * 0.4;
    tz = c.z + c.vz * 0.4;
  } else if (sim.pass) {
    tx = sim.pass.x;
    tz = sim.pass.z;
  }
  let best = -1;
  let score = Infinity;
  for (const p of sim.teams[h.team].players) {
    if (p.off || p.role === "G" || p.id === skip || p.id === h.recent) continue;
    const s = sim.owner < 0 && sim.held < 0 && !sim.pass ? p.eta : defenceScore(sim, p, tx, tz);
    if (s < score) {
      score = s;
      best = p.id;
    }
  }
  return { id: best, score, x: tx, z: tz };
}

function switchPlayer(sim, h) {
  h.recent = sim.now - h.lastSwitch < 1.6 ? h.recent : -1;
  const next = bestDefender(sim, h, h.id);
  if (next.id < 0) return;
  h.recent = h.id;
  h.lastSwitch = sim.now;
  sim.takeControl(h, next.id);
  sim.emit("switch", 0, 0, 0, 1, next.id);
}

function autoSwitch(sim, h, dt) {
  h.checkIn -= dt;
  if (h.checkIn > 0) return;
  h.checkIn = 0.08;
  const p = sim.players[h.id];
  if (h.hold > 0.15 || (p.act && p.act.type !== "fall") || sim.now - h.lastSwitch < 0.9) return;
  h.recent = -1;
  const best = bestDefender(sim, h, -1);
  if (best.id < 0 || best.id === h.id) return;
  const loose = sim.owner < 0 && sim.held < 0 && !sim.pass;
  const mine = loose ? p.eta : defenceScore(sim, p, best.x, best.z);
  // Only take over when it is clearly better, so control never flickers between two players.
  const margin = loose ? 0.45 : sim.now - h.since < 1 ? 1.1 : 0.7;
  if (mine - best.score > margin) sim.takeControl(h, best.id);
}

// ---------------------------------------------------------------- movement

function moveFree(p, h, pad) {
  p.wx = h.dx * h.mag;
  p.wz = h.dz * h.mag;
  p.pace = h.live ? (pad.sprint ? sprintSpeed(p) : runSpeed(p)) : 0;
}

function moveToLooseBall(sim, p, h, pad, meant) {
  const ax = p.ex - p.x;
  const az = p.ez - p.z;
  const d = Math.hypot(ax, az);
  const toward = h.live && d > 0.05 ? (ax * h.dx + az * h.dz) / d : 1;
  if (meant) {
    // Someone has passed it to you: run onto it unless the stick says to leave it.
    if (!h.live || toward > -0.3 || p.eta < 0.3) runTo(p, p.ex, p.ez, p.eta);
    else moveFree(p, h, pad);
    if (h.live && p.eta < 0.22) {
      p.wx = lerp(p.wx, h.dx, 0.5);
      p.wz = lerp(p.wz, h.dz, 0.5);
      p.pace = Math.max(p.pace, runSpeed(p) * 0.7);
    }
    return;
  }
  moveFree(p, h, pad);
  if (!h.live) {
    if (h.idle > 0.3 && sim.teams[p.team].chaser === p.id && p.eta < 3) runTo(p, p.ex, p.ez, Math.min(p.eta, 1.5));
    return;
  }
  // Pointing roughly at the ball is good enough: bend the run to actually meet it.
  const help = clamp01((toward - 0.45) / 0.3) * clamp01((3.2 - p.eta) / 1.2);
  if (help > 0 && d > 0.15) {
    const x = lerp(h.dx, ax / d, help * 0.95);
    const z = lerp(h.dz, az / d, help * 0.95);
    const n = Math.hypot(x, z) || 1;
    p.wx = (x / n) * h.mag;
    p.wz = (z / n) * h.mag;
  }
}

// ---------------------------------------------------------------- the main entry point

export function controlHuman(sim, h, pad, dt) {
  readStick(h, pad);
  const phase = sim.phase;
  if (phase === "setpiece") {
    humanRestart(sim, h, pad, dt);
    return;
  }
  if (h.id < 0 || sim.players[h.id].off) {
    const pick = bestDefender(sim, h, -1);
    if (pick.id >= 0) sim.takeControl(h, pick.id);
    if (h.id < 0 || sim.players[h.id].off) return; // nobody left on the pitch to play as
  }
  if (phase !== "play") {
    const p = sim.players[h.id];
    p.auto = !h.live || phase !== "dead";
    if (!p.auto) moveFree(p, h, pad);
    h.charging = false;
    return;
  }

  // Control follows the ball within your own side.
  if (sim.owner >= 0 && sim.players[sim.owner].team === h.team) sim.takeControl(h, sim.owner);
  else if (sim.held >= 0 && sim.players[sim.held].team === h.team) sim.takeControl(h, sim.held);

  let p = sim.players[h.id];
  p.auto = false;
  p.face = null;
  h.idle = h.live ? 0 : h.idle + dt;
  const team = sim.teams[h.team];
  const rival = sim.teams[1 - h.team];
  const loose = sim.owner < 0 && sim.held < 0;
  const mine = sim.owner === p.id;
  const inbound = loose && sim.pass !== null && sim.pass.team === h.team;
  const first = loose && !inbound && p.eta < rival.chaseEta + 0.12 && p.eta < 1.3;
  const attacking = mine || inbound || first;

  if (sim.held === p.id) {
    if (!comeOut(sim, p)) {
      p.wx = p.wz = 0;
      p.pace = 0;
    }
    if (h.live) {
      p.face = headingOf(h.dx, h.dz);
      p.faceRate = 7;
    }
    if (!p.act && sim.now - p.gotAt > 0.35) {
      if (pad.passDown || pad.throughDown) keeperPass(sim, p, h, false);
      else if (pad.lobDown || pad.shootDown) keeperPass(sim, p, h, true);
      else if (sim.now - p.gotAt > 6) keeperPass(sim, p, null, false);
    }
    return;
  }

  // ---- buttons
  if (h.charging) {
    h.charge = Math.min(1.2, h.charge + dt / CHARGE_TIME);
    if (!attacking) h.charging = false;
    else if (pad.shootUp || !pad.shoot || h.charge >= 1.2) {
      h.charging = false;
      press(sim, p, h, "shot", Math.min(1, h.charge));
    }
  }
  if (attacking) {
    h.hold = 0;
    if (pad.passDown) press(sim, p, h, "pass", 0.5);
    else if (pad.throughDown) press(sim, p, h, "through", 0.5);
    else if (pad.lobDown) press(sim, p, h, "lob", 0.5);
    else if (pad.shootDown && !h.charging) {
      h.charging = true;
      h.charge = 0.1;
    }
    team.rush = false;
  } else {
    if (pad.passDown) {
      switchPlayer(sim, h);
      p = sim.players[h.id];
      p.auto = false;
      h.hold = 0;
    }
    h.hold = pad.pass ? h.hold + dt : 0;
    if (pad.shootDown) {
      startTackle(sim, p);
    } else if (pad.lobDown) {
      const toBall = Math.hypot(sim.ball.x - p.x, sim.ball.z - p.z);
      const aimBall = toBall < 5;
      const lead = 0.22;
      startSlide(
        sim, p,
        aimBall ? sim.ball.x + sim.ball.vx * lead - p.x : h.live ? h.dx : Math.sin(p.heading),
        aimBall ? sim.ball.z + sim.ball.vz * lead - p.z : h.live ? h.dz : Math.cos(p.heading),
      );
    }
    team.rush = pad.through;
    autoSwitch(sim, h, dt);
    p = sim.players[h.id];
    p.auto = false;
  }
  if (p.queue) firstTime(sim, p);
  // No button pressed and it is dropping on their head: bring it down rather than watch it sail past.
  else if (loose && !p.act && sim.ball.y > 1.45 && sim.ball.vy < 3 && Math.hypot(sim.ball.x - p.x, sim.ball.z - p.z) < 3) {
    sim.tryHeader(p, "down", { dx: h.live ? h.dx : Math.sin(p.heading), dz: h.live ? h.dz : Math.cos(p.heading) });
  }

  // ---- legs
  if (mine) {
    const quick = pad.sprint && p.stamina > 0.01;
    p.wx = h.dx * h.mag;
    p.wz = h.dz * h.mag;
    p.pace = h.live ? (quick ? sprintSpeed(p) * MOVE.carrySprintScale : runSpeed(p) * MOVE.carryRunScale) : 0;
    if (h.charging) p.pace *= 0.93;
    return;
  }
  if (loose) {
    moveToLooseBall(sim, p, h, pad, inbound && (sim.pass.to === p.id || team.chaser === p.id));
    return;
  }
  const carrier = sim.owner >= 0 ? sim.players[sim.owner] : null;
  if (carrier && carrier.team !== h.team && (h.hold > 0.16 || (!h.live && h.idle > 0.45))) {
    // Holding the button (or doing nothing) shadows the player on the ball.
    contain(sim, p, carrier, h.hold > 0.16 ? 1 : 0.55);
    return;
  }
  moveFree(p, h, pad);
  if (carrier && carrier.team !== h.team && h.live) {
    const dx = sim.ball.x + sim.ball.vx * 0.12 - p.x;
    const dz = sim.ball.z + sim.ball.vz * 0.12 - p.z;
    const d = Math.hypot(dx, dz) || 1;
    const toward = (dx * h.dx + dz * h.dz) / d;
    // A little magnetism when closing someone down, so small aiming errors do not send you past them.
    const help = d < 4.5 ? clamp01((toward - 0.6) / 0.3) * 0.55 : 0;
    p.wx = lerp(p.wx, (dx / d) * h.mag, help);
    p.wz = lerp(p.wz, (dz / d) * h.mag, help);
    if (d < 4 && !pad.sprint) {
      p.face = headingOf(dx, dz);
      p.faceRate = 9;
    }
  }
}
