// What the cards and the career sheet say must match the records, for every player.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { careerLine, careerSheet, count, headline, longDate, span, yearsBetween } from "../src/careerSheet.mjs";

const sandbox = { window: {} };
vm.createContext(sandbox);
for (const file of ["src/data.js", "src/careers.js"]) {
  vm.runInContext(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), sandbox);
}
const players = sandbox.window.GAME_DATA.allPlayers;
const careers = sandbox.window.PLAYER_CAREERS;
const asOf = sandbox.window.PLAYER_CAREERS_AS_OF;
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#039;/g, "'").replace(/\s+/g, " ");

test("small helpers", () => {
  assert.equal(count(1011), "1,011");
  assert.equal(count(0), "0");
  assert.equal(count(null), "–");
  assert.equal(longDate("1987-06-24"), "24 June 1987");
  assert.equal(yearsBetween("1987-06-24", "2026-06-23"), 38);
  assert.equal(yearsBetween("1987-06-24", "2026-06-24"), 39);
  assert.equal(span(2004, 2021), "2004–2021");
  assert.equal(span(2023, null), "2023–");
  assert.equal(span(1995, 1995), "1995");
});

test("every player gets a card line and a full sheet with nothing missing", () => {
  for (const player of players) {
    const career = careers[player.id];
    const line = careerLine(player, career);
    assert.match(line, /\d/, `${player.id} card line`);
    const html = careerSheet(player, career, { asOf });
    const plain = text(html);
    for (const bad of ["undefined", "NaN", "null", "[object"]) assert.ok(!plain.includes(bad), `${player.id} sheet has "${bad}"`);
    assert.ok(plain.includes(player.name), `${player.id} name`);
    for (const [club] of career.clubs) assert.ok(plain.includes(club), `${player.id} ${club}`);
    for (const [team] of career.country) assert.ok(plain.includes(team), `${player.id} ${team}`);
    for (const [name] of [...career.trophies, ...career.awards]) assert.ok(plain.includes(name), `${player.id} ${name}`);
    assert.ok(html.includes(`oldid=${career.revision}`), `${player.id} source link`);
    assert.ok(plain.includes("CC BY-SA 4.0"), `${player.id} credit`);
  }
});

test("numbers on the sheet are the ones in the record", () => {
  const messi = players.find((p) => p.id === "lionel-messi");
  const h = headline(careers["lionel-messi"]);
  assert.deepEqual([h.games, h.goals, h.caps, h.countryGoals, h.ballonsDor], ["1,011", "822", "208", "126", 8]);
  assert.equal(careerLine(messi, careers["lionel-messi"]), "822 goals · 1,011 games");
  const sheet = text(careerSheet(messi, careers["lionel-messi"], { asOf }));
  assert.ok(sheet.includes("2004–2021 Barcelona 520 474"));
  assert.ok(sheet.includes("Born 24 June 1987 (age 39)"));
  assert.ok(sheet.includes("Ballon d'Or ×8"));
});

test("a number the source does not give is a dash, and its total says at least", () => {
  const dia = players.find((p) => p.id === "ali-dia");
  const sheet = text(careerSheet(dia, careers["ali-dia"], { asOf }));
  assert.ok(sheet.includes("Spennymoor United 2 –"), "unknown goals show as a dash");
  assert.ok(sheet.includes("League total 31 5+"), "the total is marked as a floor");
  assert.equal(careerLine(dia, careers["ali-dia"]), "5+ league goals · 31 games");
  assert.ok(sheet.includes("Never played for a senior national team."));
});

test("goalkeepers get games, and players who have died get their dates", () => {
  const taibi = players.find((p) => p.id === "massimo-taibi");
  assert.equal(careerLine(taibi, careers["massimo-taibi"]), "603 games");
  const gone = players.filter((p) => careers[p.id].died);
  assert.ok(gone.length > 0);
  for (const player of gone) assert.match(text(careerSheet(player, careers[player.id], { asOf })), /\(aged \d+\)/, player.id);
});
