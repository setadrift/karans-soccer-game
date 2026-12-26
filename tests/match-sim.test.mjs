// The match engine, run without a screen: whole matches must finish cleanly, and a player who runs
// at a loose ball must always get it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { MatchSim } from "../src/match3d/sim/MatchSim.mjs";
import { MATCH, rivalBrain, TEAMMATE } from "../src/match3d/config.mjs";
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
