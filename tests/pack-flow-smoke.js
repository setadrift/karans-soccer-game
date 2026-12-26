const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const root = path.resolve(__dirname, "..");
const storage = new Map();
const rootElement = { innerHTML: "", onclick: null };

const context = {
  console,
  Math,
  JSON,
  Number,
  String,
  Boolean,
  Array,
  Set,
  Date,
  window: {
    location: { search: "" },
    addEventListener() {},
    removeEventListener() {},
    confirm: () => true,
  },
  document: {
    getElementById(id) {
      return id === "app" ? rootElement : null;
    },
  },
  localStorage: {
    getItem(key) {
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      storage.set(key, String(value));
    },
    removeItem(key) {
      storage.delete(key);
    },
  },
};

context.window.window = context.window;
context.window.document = context.document;
context.window.localStorage = context.localStorage;
context.window.GameUI = { render() {} };
context.global = context.window;
vm.createContext(context);

for (const file of ["src/data.js", "src/main.js"]) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  vm.runInContext(source, context, { filename: file });
}

const app = context.window.BenchToBallonDor;
assert.ok(app, "app should initialize");
assert.equal(app.state.wins, 0, "new save should start with zero wins");
assert.equal(app.getPackCount(), 0, "new save should start with zero packs");

app.finishMatch({ won: true, playerScore: 3, aiScore: 1 });
assert.equal(app.state.wins, 1, "winning a match should increment wins");
assert.equal(app.state.coins, 125, "winning a match should award coins for packs");
assert.equal(app.state.screen, "lineup", "winning should return to lineup");

app.buyPack();
assert.equal(app.getPackCount(), 1, "buying a pack should queue one pack");
assert.equal(app.state.screen, "pack", "buying should route to pack screen");

const unlockedBefore = app.state.unlockedPlayerIds.length;
app.openPack();
assert.equal(app.getPackCount(), 0, "opening a pack should consume one pack");
assert.ok(app.state.unlockedPlayerIds.length >= unlockedBefore, "opening a pack should not reduce unlocked players");
assert.ok(["new", "complete"].includes(app.state.lastPackResult.type), "pack result should be recorded");

app.finishMatch({ won: false, playerScore: 0, aiScore: 3 });
assert.equal(app.state.losses, 1, "losing should increment losses");
assert.equal(app.state.coins, 35, "losing should award consolation coins after pack purchase");
assert.equal(app.state.screen, "lineup", "losing should return to lineup");

// A drawn match pays a little and counts as neither a win nor a loss.
const beforeDraw = { coins: app.state.coins, wins: app.state.wins, losses: app.state.losses };
app.finishMatch({ won: false, drawn: true, playerScore: 1, aiScore: 1 });
assert.equal(app.state.coins, beforeDraw.coins + 40, "a draw should pay 40 coins");
assert.equal(app.state.wins, beforeDraw.wins, "a draw is not a win");
assert.equal(app.state.losses, beforeDraw.losses, "a draw is not a loss");

// A result is banked once, however many times it is handed in (at the whistle, then on Continue).
const once = { won: true, playerScore: 2, aiScore: 0 };
app.recordMatch(once);
const afterOnce = { coins: app.state.coins, wins: app.state.wins };
app.recordMatch(once);
app.finishMatch(once);
assert.equal(app.state.coins, afterOnce.coins, "a result should only be paid once");
assert.equal(app.state.wins, afterOnce.wins, "a result should only be counted once");

// The shop never sells a pack with nothing new in it, and counts the packs already waiting.
const specials = context.window.GAME_DATA.specialCards.length;
app.state.coins = 5000;
assert.equal(app.getPackStock("special"), specials, "every special card is still to be won");
for (let i = 0; i < specials; i += 1) app.buyPack("special");
assert.equal(app.getPackCount(), specials, "one special pack for each special card");
assert.equal(app.getPackStock("special"), 0, "waiting packs count against what is left");
const coinsBefore = app.state.coins;
app.buyPack("special");
assert.equal(app.state.coins, coinsBefore, "an empty pack cannot be bought");
assert.equal(app.getPackCount(), specials, "an empty pack is not queued");
for (let i = 0; i < specials; i += 1) app.openPack();
assert.equal(app.state.unlockedSpecialCardIds.length, specials, "every special pack gave a new card");
assert.equal(app.state.coins, coinsBefore, "no coins came back: no pack was wasted");

// Draft packs: every one gives a new legend until there are none left, then the shop shuts.
const legends = context.window.GAME_DATA.legendCards.length;
app.state.coins = 100000;
let opened = 0;
while (app.getPackStock("target-draft") > 0 && opened < 500) {
  const had = app.state.unlockedPlayerIds.length;
  if (app.getPackStock("elite-draft") > 0 && opened % 3 === 0) app.buyPack("elite-draft");
  else app.buyPack("target-draft");
  app.openPack();
  assert.equal(app.state.unlockedPlayerIds.length, had + 1, "every pack bought gives one new card");
  assert.equal(app.state.lastPackResult.type, "new", "every pack bought is a new card");
  opened += 1;
}
assert.ok(app.isCollectionComplete(), "buying packs until the shop shuts collects every legend");
assert.equal(app.getPackStock("elite-draft"), 0, "nothing left in the elite pack");
assert.ok(opened >= legends - 1 && opened <= legends, "one pack for each legend that was still locked");
const full = app.state.coins;
app.buyPack("target-draft");
app.buyPack("elite-draft");
assert.equal(app.state.coins, full, "nothing is for sale once everything is collected");

console.log("pack-flow smoke passed");
