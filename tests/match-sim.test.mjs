// The match engine, run without a screen: whole matches must finish cleanly, and a player who runs
// at a loose ball must always get it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { MatchSim } from "../src/match3d/sim/MatchSim.mjs";
import { MATCH, PITCH, rivalBrain, TEAMMATE } from "../src/match3d/config.mjs";
import { HOME_KIT, RIVALS, buildHomeSquad, buildRivalSquad } from "../src/match3d/sim/squads.mjs";

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(new URL("../src/data.js", import.meta.url), "utf8"), sandbox);
const DATA = sandbox.window.GAME_DATA;
const STEP = 1 / 120;

function match({ tier = "easy", seed = 1, humans = [], wins = 0, cards = DATA.starterPlayers, friendly = false, offside = true } = {}) {
  const squad = buildHomeSquad(cards, cards[0]);
  const rival = RIVALS[tier];
  return new MatchSim({
    home: { name: "Bench FC", short: "BEN", kit: HOME_KIT, squad },
    away: { name: rival.name, short: rival.short, kit: rival.kit, squad: buildRivalSquad(tier, friendly ? squad : null) },
    humans,
    difficulty: tier,
    seed,
    offside,
    awayBrain: friendly ? TEAMMATE : rivalBrain(wins),
  });
}

const NO_KEYS = { x: 0, z: 0, rx: 0, ry: 0, sprint: false, pass: false, shoot: false, lob: false, through: false, passDown: false, shootDown: false, shootUp: false, lobDown: false, throughDown: false };

/** Play a match to the end, checking it never gets into a state it cannot get out of. */
function playOut(sim, pads = null, label = "") {
  let steps = 0;
  let lastHeld = 0;
  while (sim.phase !== "over") {
    sim.step(pads);
    steps += 1;
    assert.ok(steps < 120 * 1500, `${label}: the match never ended`);
    if (sim.phase === "setpiece") assert.ok(sim.t < 15, `${label}: a ${sim.set.kind} was never taken`);
    if (sim.phase !== "play" || sim.owner >= 0 || sim.held >= 0) lastHeld = steps;
    assert.ok(steps - lastHeld < 120 * 12, `${label}: nobody went for a loose ball for 12 seconds`);
    if (steps % 30 === 0) {
      const b = sim.ball;
      assert.ok(Number.isFinite(b.x + b.y + b.z + b.vx + b.vy + b.vz), `${label}: the ball's position broke`);
      assert.ok(Math.abs(b.x) < 70 && Math.abs(b.z) < 50 && b.y > -0.5 && b.y < 60, `${label}: the ball left the ground (${b.x}, ${b.y}, ${b.z})`);
      for (const p of sim.players) assert.ok(Number.isFinite(p.x + p.z + p.heading + p.vx + p.vz + p.stamina), `${label}: player ${p.id} broke`);
    }
    sim.events.length = 0;
  }
  return sim.result();
}

test("matches between two computer sides finish cleanly at every difficulty", () => {
  for (const [tier, wins] of [["easy", 0], ["medium", 4], ["hard", 9]]) {
    for (const seed of [11, 12]) {
      const sim = match({ tier, seed, wins });
      const result = playOut(sim, null, `${tier} seed ${seed}`);
      assert.equal(result.won, result.playerScore > result.aiScore);
      assert.equal(result.drawn, result.playerScore === result.aiScore);
      // Level at full time means next goal wins, and only if that runs its full time is it a draw.
      if (result.drawn) assert.ok(sim.half === 3 && sim.clock >= MATCH.goldenSeconds, "a draw only comes after the whole of next-goal-wins");
      assert.equal(result.goals.length, result.playerScore + result.aiScore);
      for (const goal of result.goals) assert.ok(goal.name, "every goal has a scorer's name");
    }
  }
});

test("a match still finishes if the person playing never touches a key", () => {
  const result = playOut(match({ seed: 5, humans: [{ team: 0 }] }), [NO_KEYS], "idle player");
  assert.equal(typeof result.won, "boolean");
});

test("a two-player friendly is played between equal teams, and finishes with nobody at the keys", () => {
  const sim = match({ seed: 8, humans: [{ team: 0 }, { team: 1 }], friendly: true, offside: false });
  for (let slot = 0; slot < 11; slot += 1) {
    assert.deepEqual(sim.teams[1].players[slot].info.rate, sim.teams[0].players[slot].info.rate, `slot ${slot} has the same abilities`);
  }
  playOut(sim, [NO_KEYS, NO_KEYS], "friendly");
});

test("next-goal-wins cannot go on for ever: two sides that never score get a draw", () => {
  // Nobody at either keyboard, so nobody shoots: the match must still end, level, after the limit.
  const sim = match({ seed: 5000, humans: [{ team: 0 }, { team: 1 }], friendly: true });
  const result = playOut(sim, [NO_KEYS, NO_KEYS], "nobody playing");
  if (result.drawn) {
    assert.equal(sim.half, 3);
    assert.ok(sim.clock >= MATCH.goldenSeconds && sim.clock <= MATCH.goldenSeconds + MATCH.maxStoppage + 12, `ended at ${sim.clock}`);
  }
  assert.ok(sim.now < 180 * 2 + MATCH.goldenSeconds + 120, `the whole match took ${sim.now} seconds`);
});

test("the clock starts with the kick-off, not before it", () => {
  const sim = match({ seed: 3, humans: [{ team: 0 }] });
  for (let i = 0; i < 120 * 2; i += 1) sim.step([NO_KEYS]);
  assert.equal(sim.phase, "setpiece");
  assert.equal(sim.clock, 0, "two seconds of standing over the ball is not playing time");
  while (sim.phase === "setpiece") sim.step([NO_KEYS]);
  for (let i = 0; i < 120; i += 1) sim.step([NO_KEYS]);
  assert.ok(sim.clock > 0.9 && sim.clock < 1.2, `one second after the kick the clock reads about a second (${sim.clock})`);
});

// ---------------------------------------------------------------- rules that used to go wrong

/** Run until open play, then a little longer so everyone is on the move. */
function intoPlay(sim, pads = null, extra = 120) {
  while (sim.phase !== "play") sim.step(pads);
  for (let i = 0; i < extra; i += 1) sim.step(pads);
  sim.events.length = 0;
}

/** Send `p` off the way the game does: two bookings. */
function sendOff(sim, p) {
  for (let n = 0; n < 2 && !p.off; n += 1) {
    while (sim.phase !== "play" && sim.phase !== "over") sim.step(null);
    if (sim.phase === "over") return;
    sim.foul(p, sim.teams[1 - p.team].players.find((q) => !q.off && q.role !== "G"), 0.9);
  }
}

test("a keeper holding the ball cannot be bundled over his own line for a goal", () => {
  for (const depth of [1, 2]) {
    for (let seed = 1; seed <= 6; seed += 1) {
      const sim = match({ seed, humans: [{ team: 0 }], tier: "medium", wins: 4 });
      intoPlay(sim, [NO_KEYS], 0);
      const dir = sim.teams[0].dir;
      const keeper = sim.teams[1].keeper;
      const forward = sim.teams[0].players[9];
      for (const p of sim.players) {
        p.vx = p.vz = 0;
        p.act = null;
        if (p === keeper || p === forward) continue;
        p.x = p.team === 1 ? dir * 20 : -dir * 10;
        p.z = -25 + p.slot * 5;
      }
      keeper.x = keeper.px = dir * (PITCH.halfL - depth);
      keeper.z = keeper.pz = 0.3;
      keeper.heading = keeper.ph = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
      forward.x = forward.px = keeper.x - dir * 4;
      forward.z = forward.pz = 0.3;
      sim.dropBall();
      sim.resetBall(keeper.x - dir * 0.36, keeper.z, 1.12);
      sim.lastTouch = forward.id;
      sim.lastTeam = 0;
      sim.keeperCatch(keeper);
      sim.takeControl(sim.humans[0], forward.id);
      const start = keeper.x * dir;
      // The person sprints straight into him for as long as he has it.
      for (let i = 0; i < 120 * 8 && sim.held === keeper.id; i += 1) {
        sim.step([{ ...NO_KEYS, x: dir, sprint: true }]);
        assert.equal(sim.phase, "play", `depth ${depth} seed ${seed}: play was stopped (${sim.phase}) while the keeper held the ball`);
        assert.ok(keeper.x * dir - start < 0.3, `depth ${depth} seed ${seed}: the keeper was shoved ${(keeper.x * dir - start).toFixed(2)} m towards his goal`);
      }
      assert.deepEqual([sim.teams[0].score, sim.teams[1].score], [0, 0]);
    }
  }
});

test("a keeper standing on his line can throw the ball out without conceding", () => {
  for (const depth of [0, 0.1, 0.3]) {
    for (let seed = 1; seed <= 8; seed += 1) {
      const sim = match({ seed, tier: "medium", wins: 4 });
      intoPlay(sim, null, 0);
      const team = sim.teams[seed % 2];
      const keeper = team.keeper;
      // His own side within throwing distance, the other side well away.
      for (const p of sim.players) {
        p.vx = p.vz = 0;
        p.act = null;
        p.queue = null;
        if (p === keeper) continue;
        p.x = p.team === team.id ? -team.dir * (30 - (p.slot % 3) * 6) : team.dir * 30;
        p.z = -27 + p.slot * 5.4;
      }
      keeper.x = keeper.px = -team.dir * (PITCH.halfL - depth);
      keeper.z = keeper.pz = 0.5;
      keeper.heading = keeper.ph = team.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      sim.dropBall();
      sim.resetBall(keeper.x + team.dir * 0.36, keeper.z, 1.12);
      sim.lastTouch = sim.teams[1 - team.id].players[9].id;
      sim.lastTeam = 1 - team.id;
      sim.keeperCatch(keeper);
      for (let i = 0; i < 120 * 10 && sim.held === keeper.id; i += 1) {
        sim.step(null);
        assert.equal(sim.phase, "play", `depth ${depth} seed ${seed}: ${sim.phase} while the keeper held the ball`);
        assert.ok(Math.abs(sim.ball.x) <= PITCH.halfL, `depth ${depth} seed ${seed}: the ball was carried ${(Math.abs(sim.ball.x) - PITCH.halfL).toFixed(2)} m over the line in his hands`);
      }
      assert.ok(sim.held !== keeper.id, "he does let go of it in the end");
      assert.deepEqual([sim.teams[0].score, sim.teams[1].score], [0, 0]);
    }
  }
});

/** Put a keeper `depth` metres behind his own line with the ball in his hands and nobody to throw to. */
function keeperInHisNet(sim, team, depth) {
  const keeper = team.keeper;
  const line = -team.dir * PITCH.halfL;
  // Everybody else is up the other end, too far away for a throw: it has to be kicked.
  for (const p of sim.players) {
    p.vx = p.vz = 0;
    p.act = null;
    p.queue = null;
    if (p === keeper) continue;
    p.x = p.px = team.dir * (20 + (p.slot % 5) * 4);
    p.z = p.pz = (p.slot - 5) * 5 + (p.team ? 1.5 : 0);
  }
  keeper.x = keeper.px = line - team.dir * depth;
  keeper.z = keeper.pz = 0.5;
  sim.dropBall();
  sim.resetBall(line + team.dir * 0.3, 0.5, 1);
  sim.lastTouch = sim.teams[1 - team.id].players[9].id;
  sim.lastTeam = 1 - team.id;
  sim.keeperCatch(keeper);
  return { keeper, line };
}

test("a keeper who ends up in his own net with the ball comes back out and kicks it clear", () => {
  for (const depth of [1.6, 2, 2.4]) {
    for (let seed = 21; seed <= 24; seed += 1) {
      const sim = match({ seed, tier: "easy" });
      intoPlay(sim, null, 240);
      const team = sim.teams[seed % 2];
      const { keeper, line } = keeperInHisNet(sim, team, depth);
      const label = `depth ${depth} seed ${seed}`;
      let swings = 0;
      let last = null;
      let steps = 0;
      while (sim.held === keeper.id && steps < 120 * 12) {
        sim.step(null);
        steps += 1;
        if (keeper.act && keeper.act !== last && keeper.act.type === "kick") swings += 1;
        last = keeper.act;
        assert.equal(sim.phase, "play", `${label}: ${sim.phase} while the keeper held the ball`);
      }
      assert.ok(steps < 120 * 4, `${label}: he held on to it for ${(steps / 120).toFixed(1)} seconds`);
      assert.equal(swings, 1, `${label}: he swung at it ${swings} times`);
      assert.ok((keeper.x - line) * team.dir >= 0, `${label}: he kicked it from ${((line - keeper.x) * team.dir).toFixed(2)} m behind his line`);
      assert.deepEqual([sim.teams[0].score, sim.teams[1].score], [0, 0]);
    }
  }
});

test("a keeper who cannot get back out of his net still gets rid of the ball", () => {
  for (let seed = 21; seed <= 23; seed += 1) {
    const sim = match({ seed, tier: "easy" });
    intoPlay(sim, null, 240);
    const team = sim.teams[seed % 2];
    const { keeper, line } = keeperInHisNet(sim, team, 2);
    let steps = 0;
    while (sim.held === keeper.id && steps < 120 * 12) {
      sim.step(null);
      steps += 1;
      // Something holds him where he is.
      keeper.x = keeper.px = line - team.dir * 2;
      keeper.vx = keeper.vz = 0;
    }
    assert.ok(steps < 120 * 7, `seed ${seed}: he held on to it for ${(steps / 120).toFixed(1)} seconds`);
    assert.deepEqual([sim.teams[0].score, sim.teams[1].score], [0, 0]);
  }
});

test("a person in goal can kick the ball out of his hands from anywhere, his own net included", () => {
  for (const depth of [1.8, 2.6]) {
    for (let seed = 21; seed <= 23; seed += 1) {
      const sim = match({ seed, humans: [{ team: 0 }], tier: "easy" });
      intoPlay(sim, [NO_KEYS], 240);
      const { keeper } = keeperInHisNet(sim, sim.teams[0], depth);
      // Half a second after the save, Shoot is pressed once.
      let since = -1;
      for (let i = 0; i < 120 * 5 && sim.held === keeper.id; i += 1) {
        const press = i === 60;
        sim.step([{ ...NO_KEYS, shoot: press, shootDown: press }]);
        if (since >= 0 || press) since += 1;
      }
      assert.ok(sim.held !== keeper.id, `depth ${depth} seed ${seed}: Shoot did nothing`);
      assert.ok(since < 120, `depth ${depth} seed ${seed}: the kick came ${(since / 120).toFixed(1)} seconds after the press`);
      assert.deepEqual([sim.teams[0].score, sim.teams[1].score], [0, 0]);
    }
  }
});

test("five red cards for one side ends the match: fewer than seven players cannot carry on", () => {
  for (const side of [0, 1]) {
    const sim = match({ seed: 3 + side, humans: [{ team: 0 }] });
    intoPlay(sim, [NO_KEYS]);
    const outfield = sim.teams[side].players.filter((p) => p.role !== "G");
    for (const p of outfield.slice(0, 4)) sendOff(sim, p);
    assert.notEqual(sim.phase, "over", "seven players are enough to carry on");
    assert.equal(sim.abandoned, -1);
    // Give the other side a lead, to show it is the red cards and not the score that decide it.
    sim.teams[side].score = 2;
    sendOff(sim, outfield[4]);
    assert.equal(sim.phase, "over");
    assert.equal(sim.abandoned, side);
    assert.ok(sim.events.some((e) => e.type === "fulltime"), "the match is whistled over");
    const result = sim.result();
    assert.equal(result.abandoned, side);
    assert.equal(result.won, side === 1, "the match goes to the side that still had seven players");
    assert.equal(result.drawn, false);
    // Nothing more happens, however long it is left running.
    for (let i = 0; i < 600; i += 1) sim.step([NO_KEYS]);
    assert.equal(sim.phase, "over");
  }
});

test("a match that was not abandoned says so", () => {
  const result = playOut(match({ seed: 2 }), null, "plain match");
  assert.equal(result.abandoned, -1);
});

test("with the keeper sent off, somebody else takes the goal kick", () => {
  for (let seed = 1; seed <= 5; seed += 1) {
    const sim = match({ seed, humans: seed % 2 ? [{ team: 0 }] : [] });
    const pads = seed % 2 ? [NO_KEYS] : null;
    intoPlay(sim, pads);
    const team = sim.teams[0];
    sendOff(sim, team.keeper);
    assert.equal(team.keeper.off, true);
    while (sim.phase !== "play") sim.step(pads);
    sim.stop("goalkick", 0, -team.dir * (PITCH.halfL - PITCH.sixDepth), 5.5, 1.2);
    while (sim.phase === "dead") sim.step(pads);
    assert.equal(sim.set.kind, "goalkick");
    const taker = sim.players[sim.set.taker];
    assert.equal(taker.off, false, "the taker is somebody still on the pitch");
    for (let i = 0; i < 120 * 14 && sim.phase === "setpiece"; i += 1) sim.step(pads);
    assert.equal(sim.phase, "play", `seed ${seed}: the goal kick was taken`);
  }
});

test("a penalty given at the very end is always taken and seen through", () => {
  for (const [half, wait] of [[1, 0], [2, 0], [3, 0], [2, 6], [3, 8.5]]) {
    for (let seed = 1; seed <= 4; seed += 1) {
      // `wait` seconds is how long a person stands over the ball before shooting (0: the computer takes it).
      const person = wait > 0;
      const sim = match({ seed, humans: person ? [{ team: 0 }] : [] });
      const pad = { ...NO_KEYS };
      const pads = person ? [pad] : null;
      intoPlay(sim, pads);
      sim.half = half;
      sim.teams[0].score = sim.teams[1].score = 0;
      const length = half < 3 ? sim.halfSeconds : MATCH.goldenSeconds;
      sim.clock = length + MATCH.maxStoppage - 1.5; // the whistle is due before the kick can be taken
      const taking = sim.teams[0];
      sim.stop("penalty", 0, taking.dir * (PITCH.halfL - PITCH.spot), 0, 2.2);
      let struckAt = -1;
      let resolved = false;
      let ended = false;
      for (let i = 0; i < 120 * 40 && !ended; i += 1) {
        const flying = sim.shot !== null;
        const before = sim.phase;
        if (person) {
          Object.assign(pad, NO_KEYS);
          if (sim.phase === "setpiece" && sim.set.t >= wait && !sim.set.taken && i % 12 === 0) pad.passDown = pad.pass = true;
        }
        sim.step(pads);
        // Resolved: a step that began after the kick with the shot no longer on its way (saved, blocked, wide).
        if (struckAt >= 0 && !flying) resolved = true;
        if (struckAt < 0 && sim.events.some((e) => e.type === "shot")) struckAt = sim.now;
        if (sim.phase === "goal") resolved = ended = true;
        else if (before === "play" && (sim.phase === "half" || sim.phase === "over")) {
          ended = true;
          assert.ok(struckAt >= 0, `half ${half} wait ${wait} seed ${seed}: the half ended before the penalty was taken`);
          assert.ok(resolved || !flying || sim.now - struckAt >= MATCH.shotGrace - 0.02, `half ${half} wait ${wait} seed ${seed}: whistled dead ${(sim.now - struckAt).toFixed(2)} s after the kick, with the shot still on its way`);
        }
        sim.events.length = 0;
      }
      assert.ok(struckAt >= 0, `half ${half} wait ${wait} seed ${seed}: the penalty was taken`);
      assert.ok(ended, `half ${half} wait ${wait} seed ${seed}: the half did end afterwards`);
    }
  }
});

test("a throw-in next to a corner flag leaves everybody on the pitch", () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    for (const end of [1, -1]) {
      for (const fromLine of [0.8, 1.5, 4, 8]) {
        const sim = match({ seed });
        intoPlay(sim);
        const team = seed % 2;
        const side = seed % 3 ? 1 : -1;
        sim.lastTeam = 1 - team;
        sim.stop("throw", team, end * (PITCH.halfL - fromLine), side * PITCH.halfW, 0.75);
        while (sim.phase === "dead") sim.step(null);
        assert.equal(sim.set.kind, "throw");
        for (const p of sim.players) {
          if (p.off || p.id === sim.set.taker) continue;
          assert.ok(Math.abs(p.x) <= PITCH.halfL && Math.abs(p.z) <= PITCH.halfW, `seed ${seed}, ${fromLine} m from the ${end > 0 ? "far" : "near"} goal line: ${p.role} of team ${p.team} was put at (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
        }
        for (let i = 0; i < 120 * 10 && sim.phase === "setpiece"; i += 1) sim.step(null);
        assert.equal(sim.phase, "play", "the throw is taken");
      }
    }
  }
});

test("an offside free kick is always given on the pitch", () => {
  const sim = match({ seed: 4 });
  intoPlay(sim);
  const team = sim.teams[0];
  const p = team.players[9];
  // Offside when the pass was played, and he reaches the ball having run behind the goal line.
  p.x = team.dir * (PITCH.halfL + 0.4);
  p.z = PITCH.halfW + 0.3;
  sim.pass = { team: 0, from: team.players[7].id, to: p.id, offside: 1 << p.slot };
  assert.equal(sim.callOffside(p), true);
  assert.equal(sim.next.kind, "freekick");
  assert.ok(Math.abs(sim.next.x) <= PITCH.halfL - 1 && Math.abs(sim.next.z) <= PITCH.halfW - 1, `spotted at (${sim.next.x}, ${sim.next.z})`);
});

test("restarts cope with a side that has hardly anybody left", () => {
  // Real play never gets here (the match is abandoned first): this is the engine looking after itself.
  for (const [left, keeperOff] of [[2, false], [1, false], [1, true]]) {
    for (let seed = 1; seed <= 2; seed += 1) {
      const sim = match({ seed, humans: seed % 2 ? [{ team: 0 }] : [] });
      const pads = seed % 2 ? [NO_KEYS] : null;
      intoPlay(sim, pads, 240);
      const team = sim.teams[0];
      const gone = team.players.filter((p) => p.role !== "G").slice(keeperOff ? left : left - 1);
      if (keeperOff) gone.push(team.keeper);
      for (const p of gone) {
        p.off = true;
        p.human = -1;
        const h = sim.humans.find((it) => it.id === p.id);
        if (h) h.id = -1;
      }
      let steps = 0;
      while (sim.phase !== "over") {
        sim.step(pads);
        steps += 1;
        assert.ok(steps < 120 * 1500, `${left} left, seed ${seed}: the match never ended`);
        if (sim.phase === "setpiece") assert.ok(sim.t < 15, `${left} left, seed ${seed}: a ${sim.set.kind} was never taken`);
        sim.events.length = 0;
      }
    }
  }
});

test("a player who runs at a loose ball always gets it (500 run-ups)", () => {
  const sim = match({ seed: 21, humans: [{ team: 0 }] });
  while (sim.phase !== "play") sim.step([NO_KEYS]);
  const h = sim.humans[0];
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pad = { ...NO_KEYS };
  const outfield = sim.teams[0].players.filter((p) => p.role !== "G");
  const misses = [];
  for (let trial = 0; trial < 500; trial += 1) {
    const me = outfield[trial % outfield.length];
    sim.takeControl(h, me.id);
    // Everyone else is sent to their own goal line, too far away to get involved.
    for (const p of sim.players) {
      if (p === me) continue;
      p.x = (p.team === 0 ? -50 : 50) + (p.role === "G" ? 0 : rnd() * 2);
      p.z = -30 + (p.slot / 10) * 60;
      p.vx = p.vz = 0;
    }
    // A ball lying still, rolling or bobbling somewhere in the middle third.
    sim.dropBall();
    const bx = (rnd() - 0.5) * 30;
    const bz = (rnd() - 0.5) * 40;
    sim.resetBall(bx, bz, trial % 5 === 4 ? 0.11 + rnd() * 1.2 : 0.11);
    const roll = trial % 3 === 0 ? 0 : rnd() * 4;
    const rollAngle = rnd() * Math.PI * 2;
    sim.ball.vx = Math.cos(rollAngle) * roll;
    sim.ball.vz = Math.sin(rollAngle) * roll;
    sim.lastTouch = -1;
    sim.clock = 10; // keep half time out of it
    // The player starts 2 to 12 metres away, facing any way, standing or already moving.
    const from = rnd() * Math.PI * 2;
    const far = 2 + rnd() * 10;
    me.x = bx + Math.cos(from) * far;
    me.z = bz + Math.sin(from) * far;
    me.heading = rnd() * Math.PI * 2;
    me.vx = me.vz = 0;
    me.act = null;
    me.queue = null;
    me.stun = 0;
    me.cool = 0;
    me.stamina = 0.3 + rnd() * 0.7;
    pad.sprint = rnd() < 0.5;
    let got = false;
    for (let i = 0; i < 120 * 5 && !got; i += 1) {
      const dx = sim.ball.x - me.x;
      const dz = sim.ball.z - me.z;
      const d = Math.hypot(dx, dz) || 1;
      pad.x = dx / d;
      pad.z = dz / d;
      sim.step([pad]);
      sim.events.length = 0;
      assert.equal(sim.phase, "play", `trial ${trial}: play stopped`);
      got = sim.owner === me.id || sim.lastTouch === me.id;
    }
    if (!got) misses.push(`trial ${trial}: ${me.role} from ${far.toFixed(1)} m, ball rolling at ${roll.toFixed(1)} m/s, ended ${Math.hypot(sim.ball.x - me.x, sim.ball.z - me.z).toFixed(2)} m away`);
  }
  assert.deepEqual(misses, [], `${misses.length} of 500 run-ups never touched the ball`);
});
