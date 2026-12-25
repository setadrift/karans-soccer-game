// Every player in the game must have a real career record, and the record must add up.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const sandbox = { window: {} };
vm.createContext(sandbox);
for (const file of ["src/data.js", "src/careers.js"]) {
  vm.runInContext(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), sandbox);
}
const players = sandbox.window.GAME_DATA.allPlayers;
const careers = sandbox.window.PLAYER_CAREERS;
const wins = (id, list, name) => (careers[id][list].find((row) => row[0] === name) || [name, []])[1].length;

test("all players have a career record and nobody else does", () => {
  assert.equal(players.length, 70);
  assert.deepEqual(Object.keys(careers).sort(), Array.from(players, (p) => p.id).sort());
});

test("records are complete and consistent", () => {
  const thisYear = Number(sandbox.window.PLAYER_CAREERS_AS_OF.slice(0, 4));
  for (const [id, c] of Object.entries(careers)) {
    assert.match(c.born, /^(19|20)\d\d-\d\d-\d\d$/, `${id} born`);
    assert.ok(c.height > 1.6 && c.height < 2.05, `${id} height`);
    assert.ok(c.clubs.length > 0 && c.source && c.revision, `${id} clubs and source`);
    for (const [club, from, to, games, goals] of c.clubs) {
      assert.ok(club && from >= 1940 && from <= thisYear && (to === null || (to >= from && to <= thisYear)), `${id} ${club} years`);
      assert.ok(goals === null || games === null || games >= 0, `${id} ${club} numbers`);
    }
    const sum = (i) => c.clubs.reduce((total, row) => total + (row[i] || 0), 0);
    assert.deepEqual([sum(3), sum(4)], Array.from(c.league), `${id} league total`);
    if (c.all) assert.ok(c.all[0] >= c.league[0] && c.all[1] >= c.league[1], `${id} all-competition total`);
    for (const row of [...c.trophies, ...c.awards]) {
      assert.equal(new Set(row[1]).size, row[1].length, `${id} ${row[0]} years repeat`);
      assert.ok(row[1].length > 0, `${id} ${row[0]} has no years`);
    }
  }
});

test("well-known facts are right", () => {
  const ballons = { "lionel-messi": 8, "cristiano-ronaldo": 5, "johan-cruyff": 3, "franz-beckenbauer": 2, "zinedine-zidane": 1, ronaldinho: 1, "luis-figo": 1, "luka-modric": 1, rodri: 1, "lev-yashin": 1, "harry-kane": 1 };
  for (const id of Object.keys(careers)) assert.equal(wins(id, "awards", "Ballon d'Or"), ballons[id] || 0, `${id} Ballon d'Or`);
  const worldCups = { pele: 3, cafu: 2, "lionel-messi": 1, "diego-maradona": 1, "zinedine-zidane": 1, "franz-beckenbauer": 1, "kylian-mbappe": 1, bebeto: 1 };
  for (const [id, n] of Object.entries(worldCups)) assert.equal(wins(id, "trophies", "World Cup"), n, `${id} World Cup`);
  for (const id of ["cristiano-ronaldo", "johan-cruyff", "paolo-maldini", "zico", "neymar"]) assert.equal(wins(id, "trophies", "World Cup"), 0, `${id} never won it`);
  assert.deepEqual(Array.from(careers["lionel-messi"].country[0]).slice(0, 1), ["Argentina"]);
});
