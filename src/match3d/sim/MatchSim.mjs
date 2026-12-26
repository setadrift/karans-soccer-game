// The match itself: two elevens, one ball and the laws of the game.
// There are no graphics in here, so whole matches can be simulated quickly in tests.
import { BALL, DIFFICULTY, DT, MATCH, MOVE, PITCH, ROLES_433, TEAMMATE } from "../config.mjs";
import { clamp, clamp01, createRng, headingOf, lerp } from "../math.mjs";
import { headerChance, startHeader, strikeHeader, tickAction } from "./actions.mjs";
import { BallPath, createBall, placeBall, stepBall } from "./ball.mjs";
import { controlHuman, createHuman, playQueued } from "./human.mjs";
import { holdInHands } from "./keeper.mjs";
import { rollTime } from "./kicks.mjs";
import { movePlayer, sprintSpeed, steer, timeToReach } from "./movement.mjs";
import { collect, contest, createTouch, dribble, touchBall } from "./possession.mjs";
import { beginRestart, stepRestart } from "./restarts.mjs";
import { followPass, runTeams } from "./teamAI.mjs";

const NO_PAD = Object.freeze({
  x: 0, z: 0, rx: 0, ry: 0, sprint: false, pass: false, shoot: false, lob: false, through: false,
  passDown: false, shootDown: false, shootUp: false, lobDown: false, throughDown: false,
});

const newStats = () => ({
  shots: 0, onTarget: 0, passes: 0, passesCompleted: 0, tackles: 0, tacklesWon: 0, saves: 0, blocks: 0,
  fouls: 0, offsides: 0, corners: 0, yellows: 0, reds: 0, possession: 0,
});

function createPlayer(id, team, src, brain, rng) {
  const rate = {};
  for (const key of Object.keys(src.rate)) rate[key] = clamp(src.rate[key] + (key === "keep" && src.role !== "G" ? 0 : brain.rating), 1, 10.5);
  return {
    id, team, slot: src.slot, role: src.role, line: ROLES_433[src.slot].line, info: src, rate,
    x: 0, y: 0, z: 0, vx: 0, vz: 0, heading: 0,
    px: 0, py: 0, pz: 0, ph: 0, pg: 0,
    wx: 0, wz: 0, pace: 0, grip: 1, glide: 0, face: null, faceRate: 9, turn: 0, spd: 0,
    gait: rng.next(), stamina: 1, speedScale: brain.speed,
    act: null, queue: null, stun: 0, cool: 0,
    // What the computer wants this player to do.
    job: "shape", tx: 0, tz: 0, urge: 0.4, think: rng.next() * 0.3, dirX: 1, dirZ: 0, dash: false,
    mark: -1, run: null, offX: 0, offZ: 0, offAt: 0, tackleIn: 0.5, gotAt: 0, seed: rng.next() * 100,
    eta: 99, ex: 0, ey: 0, ez: 0, passedBy: -1, planned: null, wasPressing: 0,
    human: -1, auto: false, off: false, yellow: 0, goals: 0,
  };
}

export class MatchSim {
  constructor({
    home, away, humans = [{ team: 0 }], difficulty = "easy", seed = 1, halfSeconds = MATCH.halfSeconds,
    offside = true, homeBrain = TEAMMATE, awayBrain = null,
  }) {
    this.rng = createRng(seed);
    this.formation = ROLES_433;
    this.halfSeconds = halfSeconds;
    this.offsideOn = offside;
    this.events = [];
    this.emit = (type, x = 0, y = 0, z = 0, s = 1, id = -1, extra = null) => {
      if (this.events.length < 600) this.events.push({ type, x, y, z, s, id, extra });
    };
    const brains = [homeBrain, awayBrain || DIFFICULTY[difficulty]];
    this.players = [];
    this.teams = [home, away].map((side, t) => {
      const team = {
        id: t, name: side.name, short: side.short, kit: side.kit, dir: t === 0 ? 1 : -1, brain: brains[t],
        players: [], keeper: null, score: 0, planIn: t * 0.05, nextRun: 2, lineX: 0, presser: -1, cover: -1,
        rush: false, chaser: -1, chaseEta: 99, wonAt: 0,
      };
      for (const src of side.squad) {
        const p = createPlayer(this.players.length, t, src, brains[t], this.rng);
        this.players.push(p);
        team.players.push(p);
        if (p.role === "G") team.keeper = p;
      }
      return team;
    });
    this.stats = [newStats(), newStats()];
    this.ball = createBall();
    this.touch = createTouch();
    this.path = new BallPath();
    this.pathDirty = true;
    this.readIn = 0;
    this.now = 0;
    this.half = 1;
    this.clock = 0;
    this.phase = "setpiece";
    this.t = 0;
    this.owner = -1; // player running with the ball
    this.held = -1; // keeper (or thrower) with it in their hands
    this.control = 0; // side in charge of the ball, for team shape
    this.lastTouch = -1;
    this.lastTeam = 0;
    this.assist = -1;
    this.pass = null;
    this.shot = null;
    this.lastShot = null;
    this.aerial = 0; // headers in a row since someone last had it under control
    this.stall = 0; // seconds one side has had the ball without taking it anywhere
    this.stallTeam = -1;
    this.stallGain = 0;
    this.idle = 0; // seconds the player on the ball has stood still with it
    this.idleId = -1;
    this.set = null;
    this.next = null;
    this.entering = false;
    this.goals = [];
    this.scorer = null;
    this.abandoned = -1; // the side that ran out of players, if the match was abandoned
    this.humans = humans.map((h, i) => createHuman(h.team, i));
    this.firstKick = 0;
    beginRestart(this, { kind: "kickoff", team: 0, x: 0, z: 0 });
  }

  // -------------------------------------------------------------- one step of play

  step(pads) {
    const dt = DT;
    this.now += dt;
    this.t += dt;
    for (const p of this.players) {
      p.px = p.x;
      p.py = p.y;
      p.pz = p.z;
      p.ph = p.heading;
      p.pg = p.gait;
    }
    const b = this.ball;
    b.px = b.x;
    b.py = b.y;
    b.pz = b.z;

    this.advance(dt);
    this.watchStall(dt);
    this.readBall(dt);
    for (let i = 0; i < this.humans.length; i += 1) controlHuman(this, this.humans[i], (pads && pads[i]) || NO_PAD, dt);
    if (this.phase === "setpiece") stepRestart(this, dt);
    runTeams(this, dt);
    for (const p of this.players) if (!p.off) this.stepPlayer(p, dt);
    this.separate();
    this.stepBall(dt);
    this.checkLines();
  }

  /** The clock, and moving on from one phase of the match to the next. */
  advance(dt) {
    const phase = this.phase;
    if (phase === "over") return;
    if (phase === "goal") {
      if (this.t >= MATCH.goalTime) {
        if (this.half === 3) this.finish();
        else beginRestart(this, { kind: "kickoff", team: 1 - this.goals[this.goals.length - 1].team, x: 0, z: 0 });
      }
      return;
    }
    if (phase === "half") {
      if (this.t >= 2.8) this.startHalf();
      return;
    }
    // The clock starts with the kick: time spent lining up a kick-off is not played time.
    if (!(phase === "setpiece" && this.set && this.set.kind === "kickoff")) this.clock += dt;
    if (this.owner >= 0) this.stats[this.players[this.owner].team].possession += dt;
    // A half lasts its time, then runs on until the attack in progress is over (but not for ever).
    const length = this.half < 3 ? this.halfSeconds : MATCH.goldenSeconds;
    if (phase === "dead" && this.t >= this.next.wait) {
      if (this.clock >= length && this.next.kind !== "penalty") this.endHalf();
      else beginRestart(this, this.next);
      return;
    }
    if (this.clock >= length && phase === "play") {
      // The whistle waits for a shot that is already on its way, so a penalty given at the very end is
      // always taken and seen through: to the net, the keeper or the first touch after it.
      const inFlight = this.shot !== null && this.now - this.shot.at < MATCH.shotGrace;
      const late = this.clock >= length + MATCH.maxStoppage && !inFlight;
      if (late || !this.dangerous()) this.endHalf();
    }
  }

  /**
   * Two clocks that stop anyone sitting on the ball for ever: `stall` is how long one side has kept
   * it without gaining ground, `idle` how long the player on it has stood still. Defenders who would
   * normally drop off use the first to step up and the second to go and take it.
   */
  watchStall(dt) {
    if (this.phase !== "play" || this.held >= 0) {
      this.stall = 0;
      this.stallTeam = -1;
      this.idle = 0;
      this.idleId = -1;
      return;
    }
    const team = this.control;
    const gain = this.ball.x * this.teams[team].dir;
    if (team !== this.stallTeam || gain > this.stallGain + 8) {
      this.stallTeam = team;
      this.stallGain = gain;
      this.stall = 0;
    } else if (this.owner >= 0) this.stall += dt;
    const c = this.owner >= 0 ? this.players[this.owner] : null;
    if (c && c.id === this.idleId && c.spd < 1.2) this.idle += dt;
    else {
      this.idle = 0;
      this.idleId = c ? c.id : -1;
    }
  }

  /** A referee never blows up in the middle of a promising attack. */
  dangerous() {
    if (this.shot) return true;
    const dir = this.teams[this.control].dir;
    return this.ball.x * dir > 12;
  }

  endHalf() {
    this.emit("whistle", 0, 0, 0, this.half === 1 ? 2 : 3);
    this.dropBall();
    // Full time with a winner, or next-goal-wins with no goal: that is the match.
    if (this.half === 3 || (this.half === 2 && this.teams[0].score !== this.teams[1].score)) {
      this.finish();
      return;
    }
    this.phase = "half";
    this.t = 0;
    this.emit(this.half === 1 ? "halftime" : "golden");
  }

  startHalf() {
    this.half += 1;
    this.clock = 0;
    for (const team of this.teams) {
      team.dir *= -1;
      team.nextRun = this.now + 2;
      for (const p of team.players) p.stamina = Math.min(1, p.stamina + 0.45);
    }
    const team = this.half === 2 ? 1 - this.firstKick : this.rng.chance(0.5) ? 0 : 1;
    beginRestart(this, { kind: "kickoff", team, x: 0, z: 0 });
  }

  finish() {
    this.phase = "over";
    this.t = 0;
    this.dropBall();
    this.emit("fulltime");
  }

  /** Too many of `team` have been sent off to carry on: the match ends here and goes to the other side. */
  abandon(team) {
    this.abandoned = team;
    this.emit("whistle", 0, 0, 0, 3);
    this.finish();
  }

  dropBall() {
    this.owner = -1;
    this.held = -1;
    this.pass = null;
    this.shot = null;
    this.pathDirty = true;
  }

  /**
   * How tired everyone is in next-goal-wins: 0 at its start, 1 after a minute, and on up to 1.8.
   * Tired legs, loose marking and slow keepers open the game up, so a goal nearly always comes.
   */
  fatigue() {
    if (this.half !== 3) return 0;
    return clamp01((this.clock - 10) / 50) + clamp01((this.clock - 60) / 80) * 0.8;
  }

  /** Seconds of next-goal-wins left before it is called a draw. */
  goldenLeft() {
    return this.half === 3 ? Math.max(0, MATCH.goldenSeconds - this.clock) : 0;
  }

  /** Match minute as shown on the scoreboard. */

  minute() {
    const run = (this.clock / this.halfSeconds) * 45;
    if (this.half === 3) return { base: 90 + Math.floor(run * 0.5) + 1, extra: 0 };
    const base = (this.half - 1) * 45;
    return run >= 45 ? { base: base + 45, extra: Math.floor(run - 45) + 1 } : { base: base + Math.floor(run), extra: 0 };
  }

  // -------------------------------------------------------------- players

  stepPlayer(p, dt) {
    p.cool = Math.max(0, p.cool - dt);
    p.stun = Math.max(0, p.stun - dt);
    tickAction(this, p, dt);
    const a = p.act;
    p.grip = 1;
    let y = 0;
    if (a) {
      if (a.type === "kick") {
        p.face = a.heading;
        p.faceRate = 13;
        p.pace *= a.t < a.at ? 0.86 : 0.74;
      } else if (a.type === "header") {
        const left = a.at - a.t;
        if (left > 0.02) {
          const dx = a.x - p.x;
          const dz = a.z - p.z;
          const d = Math.hypot(dx, dz);
          p.wx = d > 0.05 ? dx / d : 0;
          p.wz = d > 0.05 ? dz / d : 0;
          p.pace = Math.min(7.5, d / left);
          p.face = headingOf(this.ball.x - p.x, this.ball.z - p.z);
          p.faceRate = 8;
        } else p.pace *= 0.6;
        const air = clamp01(1 - Math.abs(a.t - a.at) / 0.27);
        y = a.jump * (1 - (1 - air) ** 2);
        if (y > 0.08) p.grip = 0.15;
      } else if (a.type === "tackle") {
        p.wx = a.dx;
        p.wz = a.dz;
        p.pace = a.t < 0.16 ? Math.max(5.6, p.spd + 1.2) : 1.6;
        p.face = headingOf(a.dx, a.dz);
        p.faceRate = 12;
      } else if (a.type === "runup") {
        steer(p, a.x, a.z, 0.7, 0.05);
        p.pace = Math.min(6.4, Math.max(p.pace, 2.6));
        p.face = a.heading;
        p.faceRate = 9;
      } else if (a.type === "dive" || a.type === "claim") {
        p.pace = a.type === "dive" ? 0 : p.pace;
        y = a.y0 || 0;
      } else if (a.type === "throw") {
        p.pace = 0;
        p.face = a.heading;
        p.faceRate = 9;
      }
    }
    if (p.stun > 0) p.pace *= 0.4;
    movePlayer(p, dt);
    p.y = y;
    const lx = PITCH.halfL + PITCH.runoffX - 0.7;
    const lz = PITCH.halfW + PITCH.runoffZ - 0.7;
    p.x = clamp(p.x, -lx, lx);
    p.z = clamp(p.z, -lz, lz);
  }

  /** Bodies are solid: nobody runs through anybody. */
  separate() {
    const list = this.players;
    const min = MOVE.bodyRadius * 1.72;
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      if (p.off || p.act?.type === "fall" || p.act?.type === "slide") continue;
      for (let j = i + 1; j < list.length; j += 1) {
        const q = list[j];
        const dx = q.x - p.x;
        if (dx > min || dx < -min) continue;
        const dz = q.z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min || d2 < 1e-8 || q.off || q.act?.type === "fall" || q.act?.type === "slide") continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        // Whoever has the ball in their hands stands their ground: running into a keeper does not
        // bundle him and the ball over his own line.
        const share = this.held === p.id ? 0 : this.held === q.id ? 1 : 0.5;
        const push = min - d;
        p.x -= nx * push * share;
        p.z -= nz * push * share;
        q.x += nx * push * (1 - share);
        q.z += nz * push * (1 - share);
        const rel = (q.vx - p.vx) * nx + (q.vz - p.vz) * nz;
        if (rel < 0) {
          p.vx += nx * rel * 0.6 * share;
          p.vz += nz * rel * 0.6 * share;
          q.vx -= nx * rel * 0.6 * (1 - share);
          q.vz -= nz * rel * 0.6 * (1 - share);
        }
      }
    }
  }

  // -------------------------------------------------------------- ball

  stepBall(dt) {
    const b = this.ball;
    if (this.held >= 0) {
      holdInHands(this, this.players[this.held], dt);
      return;
    }
    if (this.phase === "setpiece") return;
    if (this.owner >= 0) {
      const p = this.players[this.owner];
      const busy = p.act && p.act.type !== "kick" && p.act.type !== "tackle";
      if (busy || p.off) this.release();
      else if (!(p.act && p.act.type === "kick" && !p.act.done)) dribble(this, p, dt);
      if (this.owner >= 0 && this.phase === "play") contest(this);
    } else if (this.phase === "play") collect(this);
    if (this.held < 0) stepBall(b, dt, this.emit);
  }

  /** Predict a free ball and how soon each player could reach it, twenty times a second. */
  readBall(dt) {
    this.readIn -= dt;
    if (this.owner >= 0 || this.held >= 0 || this.phase === "setpiece") return;
    if (!this.pathDirty && this.readIn > 0) return;
    this.readIn = 0.05;
    this.pathDirty = false;
    const path = this.path;
    path.compute(this.ball);
    // Stop looking once it has left the pitch.
    let last = path.n - 1;
    for (let i = 1; i < path.n; i += 1) {
      if (Math.abs(path.x[i]) > PITCH.halfL + 0.4 || Math.abs(path.z[i]) > PITCH.halfW + 0.4) {
        last = i;
        break;
      }
    }
    for (const team of this.teams) {
      team.chaser = -1;
      team.chaseEta = 99;
      for (const p of team.players) {
        this.meet(p, last);
        if (p.role !== "G" && p.eta < team.chaseEta) {
          team.chaseEta = p.eta;
          team.chaser = p.id;
        }
      }
    }
  }

  meet(p, last) {
    const path = this.path;
    p.eta = 99;
    if (p.off || p.act?.type === "fall" || p.act?.type === "slide" || p.act?.type === "dive") return;
    const top = sprintSpeed(p);
    const high = p.role === "G" && this.inOwnBox(p) ? 2.5 : 1.8;
    for (let i = 0; i <= last; i += 1) {
      if (path.y[i] > high && i < last) continue;
      const t = i * path.dt;
      const need = Math.max(0, timeToReach(p, path.x[i], path.z[i], top) - 0.6 / top) + p.stun;
      if (need <= t || i === last) {
        p.eta = Math.max(t, need);
        p.ex = clamp(path.x[i], -PITCH.halfL, PITCH.halfL);
        p.ey = path.y[i];
        p.ez = clamp(path.z[i], -PITCH.halfW, PITCH.halfW);
        return;
      }
    }
  }

  release() {
    this.owner = -1;
    this.held = -1;
    this.pathDirty = true;
  }

  touchedBy(p) {
    if (this.lastTouch !== p.id) {
      this.assist = this.lastTouch >= 0 && this.lastTeam === p.team ? this.lastTouch : -1;
      this.lastTouch = p.id;
    }
    this.lastTeam = p.team;
    if (this.phase === "setpiece") {
      this.phase = "play";
      this.t = 0;
      // A throw-in is let go from behind the line, so it is not "out" until it has been in.
      this.entering = this.set.kind === "throw";
      this.set = null;
      this.pathDirty = true;
      for (const h of this.humans) h.charging = false;
    }
  }

  /** A player gets the ball under control. */
  gain(p, dist = 0, speed = 0) {
    if (this.phase !== "play" || this.callOffside(p)) return;
    const pass = this.pass;
    if (pass && pass.team === p.team && pass.from !== p.id) {
      this.stats[p.team].passesCompleted += 1;
      this.emit("received", p.x, 0, p.z, 1, p.id);
    }
    this.pass = null;
    this.shot = null;
    this.aerial = 0;
    this.owner = p.id;
    this.touchedBy(p);
    if (this.control !== p.team) this.teams[p.team].wonAt = this.now;
    this.control = p.team;
    p.gotAt = this.now;
    p.passedBy = pass && pass.team === p.team ? pass.from : -1;
    p.think = 0;
    p.run = null;
    if (p.act && p.act.type === "tackle") p.act.end = Math.min(p.act.end, p.act.t + 0.12);
    const h = this.humanFor(p.team);
    if (h) this.takeControl(h, p.id);
    if (p.queue && playQueued(this, p)) return;
    let dx = Math.sin(p.heading);
    let dz = Math.cos(p.heading);
    let live = false;
    if (h) {
      if (h.live) {
        dx = h.dx;
        dz = h.dz;
        live = true;
      }
    } else if (p.spd > 1 || Math.hypot(p.wx, p.wz) > 0.3) {
      const n = Math.hypot(p.vx, p.vz) || 1;
      dx = p.spd > 1 ? p.vx / n : p.wx;
      dz = p.spd > 1 ? p.vz / n : p.wz;
      live = true;
    }
    // A hard pass or a clumsy player means the first touch runs further away.
    const heavy = clamp01((speed - 7) / 15) * (1.15 - p.rate.dribble / 10) * 0.85;
    if (live || speed > 3) touchBall(this, p, dx, dz, heavy);
    this.emit("control", this.ball.x, this.ball.y, this.ball.z, clamp01(speed / 18), p.id);
  }

  passMade(p, spec) {
    this.pass = {
      from: p.id, to: spec.to, team: p.team, kind: spec.kind, at: this.now, x: spec.x, z: spec.z,
      offside: spec.free ? 0 : this.offsideMask(p),
    };
    this.stats[p.team].passes += 1;
    this.control = p.team;
    if (this.pass.to < 0) {
      let best = Infinity;
      for (const m of this.teams[p.team].players) {
        if (m === p || m.off || m.role === "G") continue;
        const d = Math.hypot(m.x - spec.x, m.z - spec.z);
        if (d < best) {
          best = d;
          this.pass.to = m.id;
        }
      }
    }
    const h = this.humanFor(p.team);
    if (h && this.pass.to >= 0 && !this.players[this.pass.to].off) this.takeControl(h, this.pass.to);
    if (spec.kind === "pass" && this.phase === "play") followPass(this, p);
  }

  recordShot(p, aimY, aimZ, speed) {
    const on = Math.abs(aimZ) < PITCH.goalHalfW && aimY < PITCH.goalH;
    this.shot = { from: p.id, team: p.team, at: this.now, x: this.ball.x, z: this.ball.z, speed, on };
    this.lastShot = this.shot;
    this.stats[p.team].shots += 1;
    if (on) this.stats[p.team].onTarget += 1;
  }

  /** Two or more going for the same high ball: strength, spring and position decide it. */
  headerDuel(p) {
    const b = this.ball;
    let winner = null;
    let best = -Infinity;
    for (const q of this.players) {
      const a = q.act;
      if (!a || a.type !== "header" || a.done || Math.abs(a.at - a.t) > 0.13) continue;
      const d = Math.hypot(b.x - q.x, b.z - q.z);
      if (d > 1.15) continue;
      const score = q.rate.defense * 0.06 + q.rate.shot * 0.03 - d * 1.1 + (q.human >= 0 ? 0.35 : 0) + this.rng.gauss() * 0.28;
      if (score > best) {
        best = score;
        winner = q;
      }
    }
    for (const q of this.players) if (q !== winner && q.act?.type === "header" && Math.abs(q.act.at - q.act.t) <= 0.13) q.act.done = true;
    if (!winner || this.callOffside(winner)) return;
    const pass = this.pass;
    if (pass && pass.team === winner.team && pass.from !== winner.id) this.stats[winner.team].passesCompleted += 1;
    strikeHeader(this, winner, winner.act);
    if (p !== winner && p.act) p.act.done = true;
  }

  tryHeader(p, kind, extra) {
    const chance = headerChance(this, p);
    if (!chance) return false;
    startHeader(p, chance, kind, extra);
    return true;
  }

  keeperCatch(p) {
    if (this.shot && this.shot.team !== p.team) {
      if (this.shot.on) this.stats[p.team].saves += 1;
      this.emit("save", this.ball.x, this.ball.y, this.ball.z, 1, p.id);
    } else this.emit("claim", this.ball.x, this.ball.y, this.ball.z, 0.5, p.id);
    this.owner = -1;
    this.held = p.id;
    this.pass = null;
    this.shot = null;
    this.aerial = 0;
    this.touchedBy(p);
    this.control = p.team;
    p.gotAt = this.now;
    p.think = this.rng.range(1, 1.8);
    p.queue = null;
    const h = this.humanFor(p.team);
    if (h) this.takeControl(h, p.id);
  }

  // -------------------------------------------------------------- humans

  humanFor(team) {
    for (const h of this.humans) if (h.team === team) return h;
    return null;
  }

  takeControl(h, id) {
    if (h.id === id) return;
    if (h.id >= 0) {
      this.players[h.id].human = -1;
      this.players[h.id].auto = false;
    }
    h.id = id;
    h.since = this.now;
    h.hold = 0;
    h.idle = 0;
    this.players[id].human = h.index;
    this.players[id].auto = false;
  }

  // -------------------------------------------------------------- reading the pitch

  inOwnBox(p, pad = 0) {
    const x = p.x * this.teams[p.team].dir;
    return x < -(PITCH.halfL - PITCH.penDepth) + pad && Math.abs(p.z) < PITCH.penHalfW + pad;
  }

  nearestOpponent(x, z, team) {
    let best = 1e9;
    for (const q of this.teams[1 - team].players) {
      if (q.off || q.act?.type === "fall") continue;
      const d = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  /** Seconds by which a rolling pass beats the quickest player on side `team` to every point of its lane. */
  laneMargin(ax, az, bx, bz, v0, team) {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) return 1;
    const ux = dx / len;
    const uz = dz / len;
    let worst = 2;
    for (const q of this.teams[team].players) {
      if (q.off || q.stun > 0.3 || q.act?.type === "fall") continue;
      const rx = q.x + q.vx * 0.15 - ax;
      const rz = q.z + q.vz * 0.15 - az;
      const along = rx * ux + rz * uz;
      if (along < -1) continue;
      const side = Math.abs(rz * ux - rx * uz);
      if (side > 14) continue;
      // The best place to cut it out is level with them or a little further on.
      for (let k = 0; k < 3; k += 1) {
        const s = clamp(along + side * k * 0.35, 0.6, len);
        const d = Math.hypot(s - along, side);
        const margin = Math.max(0, d - 0.75) / 6.6 + 0.1 - Math.min(3, rollTime(v0, s));
        if (margin < worst) worst = margin;
      }
    }
    return worst;
  }

  /** Distance up the pitch (in the attacking direction of `team`) of the offside line. */
  offsideLine(team) {
    const dir = this.teams[team].dir;
    let last = -Infinity;
    let second = -Infinity;
    for (const q of this.teams[1 - team].players) {
      if (q.off) continue;
      const x = q.x * dir;
      if (x > last) {
        second = last;
        last = x;
      } else if (x > second) second = x;
    }
    return Math.max(second, this.ball.x * dir, 0);
  }

  offsideNow(m) {
    if (!this.offsideOn) return false;
    return m.x * this.teams[m.team].dir > this.offsideLine(m.team) + 0.1;
  }

  offsideMask(p) {
    if (!this.offsideOn) return 0;
    const line = this.offsideLine(p.team) + 0.25;
    const dir = this.teams[p.team].dir;
    let mask = 0;
    for (const m of this.teams[p.team].players) if (m !== p && !m.off && m.x * dir > line) mask |= 1 << m.slot;
    return mask;
  }

  /** Called when someone plays the ball. True (and play stops) if they were offside when it was passed. */
  callOffside(p) {
    const pass = this.pass;
    if (!pass || pass.team !== p.team || !(pass.offside & (1 << p.slot))) return false;
    this.stats[p.team].offsides += 1;
    this.emit("offside", p.x, 0, p.z, 1, p.id);
    this.stop("freekick", 1 - p.team, clamp(p.x, -PITCH.halfL + 1, PITCH.halfL - 1), clamp(p.z, -PITCH.halfW + 1, PITCH.halfW - 1), 1.5);
    return true;
  }

  // -------------------------------------------------------------- stoppages

  /** Whistle: play stops, and after a moment the restart is set up. */
  stop(kind, team, x, z, wait, extra = null) {
    this.phase = "dead";
    this.t = 0;
    this.aerial = 0;
    this.next = { kind, team, x, z, wait, ...extra };
    this.release();
    this.pass = null;
    this.shot = null;
    for (const h of this.humans) h.charging = false;
    for (const p of this.players) p.queue = null;
    if (kind !== "throw") this.emit("whistle", x, 0, z, 1);
  }

  foul(by, on, severity) {
    if (this.phase !== "play") return;
    this.stats[by.team].fouls += 1;
    const penalty = Math.abs(on.x - this.teams[by.team].dir * -PITCH.halfL) < PITCH.penDepth && Math.abs(on.z) < PITCH.penHalfW;
    this.emit("foul", on.x, 0, on.z, severity, by.id, { on: on.id, penalty });
    let wait = 1.7;
    if (severity > 0.66 || this.rng.chance(severity * 0.38)) {
      by.yellow += 1;
      this.stats[by.team].yellows += 1;
      const red = by.yellow >= 2;
      if (red) {
        by.off = true;
        this.stats[by.team].reds += 1;
        const h = this.humans.find((it) => it.id === by.id);
        if (h) h.id = -1;
        by.human = -1;
      }
      this.emit("card", by.x, 0, by.z, red ? 2 : 1, by.id);
      wait = 2.6;
      if (red && this.teams[by.team].players.filter((p) => !p.off).length < MATCH.minPlayers) {
        this.abandon(by.team);
        return;
      }
    }
    if (penalty) this.stop("penalty", on.team, this.teams[on.team].dir * (PITCH.halfL - PITCH.spot), 0, wait + 0.5);
    else this.stop("freekick", on.team, clamp(on.x, -PITCH.halfL + 1, PITCH.halfL - 1), clamp(on.z, -PITCH.halfW + 1, PITCH.halfW - 1), wait);
  }

  checkLines() {
    // A ball in the keeper's hands is saved, wherever his hands are.
    if (this.phase !== "play" || this.held >= 0) return;
    const b = this.ball;
    const limitX = PITCH.halfL + BALL.r;
    if (Math.abs(b.x) > limitX) {
      const side = Math.sign(b.x);
      const f = clamp01((limitX - Math.abs(b.px)) / Math.max(1e-6, Math.abs(b.x) - Math.abs(b.px)));
      const z = lerp(b.pz, b.z, f);
      const y = lerp(b.py, b.y, f);
      if (Math.abs(z) < PITCH.goalHalfW && y < PITCH.goalH) {
        this.goal(side);
        return;
      }
      const defending = this.teams[0].dir === side ? 1 : 0;
      if (this.lastTeam === defending) {
        this.stats[1 - defending].corners += 1;
        this.stop("corner", 1 - defending, side * PITCH.halfL, Math.sign(z || 1) * PITCH.halfW, 1.2);
      } else this.stop("goalkick", defending, side * (PITCH.halfL - PITCH.sixDepth), Math.sign(z || 1) * 5.5, 1.2);
      return;
    }
    if (Math.abs(b.z) <= PITCH.halfW + BALL.r) this.entering = false;
    else if (!this.entering || this.t > 0.5) {
      this.stop("throw", 1 - this.lastTeam, clamp(b.x, -PITCH.halfL + 0.8, PITCH.halfL - 0.8), Math.sign(b.z) * PITCH.halfW, 0.75);
    }
  }

  goal(side) {
    const team = this.teams[0].dir === side ? this.teams[0] : this.teams[1];
    let id = this.lastTouch;
    let own = this.players[id].team !== team.id;
    // A shot that clips the keeper or a defender on the way in still belongs to the shooter.
    if (own && this.lastShot && this.lastShot.team === team.id && this.now - this.lastShot.at < 3) {
      id = this.lastShot.from;
      own = false;
    }
    team.score += 1;
    if (!own) this.players[id].goals += 1;
    const goal = { team: team.id, id, own, minute: this.minute(), assist: own || this.assist === id ? -1 : this.assist };
    this.goals.push(goal);
    this.scorer = goal;
    this.phase = "goal";
    this.t = 0;
    this.owner = -1;
    this.held = -1;
    this.pass = null;
    this.shot = null;
    this.emit("goal", this.ball.x, this.ball.y, this.ball.z, 1, id, goal);
    for (const h of this.humans) h.charging = false;
  }

  /** Match summary in the shape the menus expect. */
  result() {
    const total = Math.max(0.01, this.stats[0].possession + this.stats[1].possession);
    const side = (s) => ({
      ...s, passAttempts: s.passes, tackleAttempts: s.tackles, possessionTime: s.possession, possessionShare: s.possession / total,
    });
    const gaveUp = this.abandoned;
    return {
      // An abandoned match goes to the side that still had enough players, whatever the score was.
      won: gaveUp >= 0 ? gaveUp === 1 : this.teams[0].score > this.teams[1].score,
      drawn: gaveUp < 0 && this.teams[0].score === this.teams[1].score,
      abandoned: gaveUp,
      teams: [this.teams[0].name, this.teams[1].name],
      playerScore: this.teams[0].score,
      aiScore: this.teams[1].score,
      goals: this.goals.map((g) => ({ ...g, name: this.players[g.id].info.shortName })),
      stats: { home: side(this.stats[0]), away: side(this.stats[1]) },
    };
  }

  resetBall(x, z, y) {
    placeBall(this.ball, x, z, y);
  }
}
