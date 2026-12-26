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

// A pack tied to one draft is opened before any other, so it always holds the card it was sold for:
// a draft pack bought earlier cannot take the last card of that draft first.
const data = context.window.GAME_DATA;
const eliteIds = data.getDraftByName("Elite Draft").ids;
app.resetSave();
app.state.unlockedPlayerIds.push(...eliteIds.slice(1));
app.selectDraft("Elite Draft");
app.state.coins = 280;
app.buyPack("target-draft");
app.buyPack("elite-draft");
assert.deepEqual([...app.state.packQueue], ["elite-draft", "target-draft"], "the elite pack is opened first");
app.openPack();
assert.equal(app.state.lastPackResult.packTypeId, "elite-draft", "the first pack opened is the elite one");
assert.equal(app.state.lastPackResult.playerId, eliteIds[0], "and it holds the last elite card");
app.openPack();
assert.equal(app.state.lastPackResult.type, "new", "the draft pack behind it still holds a new card");
assert.notEqual(app.state.lastPackResult.playerId, eliteIds[0], "a different one");
assert.equal(app.getPackStock("elite-draft"), 0, "the elite pack is then sold out");

// The same when a save is loaded with packs waiting in another order.
const SAVE_KEY = "bench-to-ballon-dor-save-v1";
const otherTabSaves = (change) => {
  const save = JSON.parse(storage.get(SAVE_KEY));
  change(save);
  storage.set(SAVE_KEY, JSON.stringify(save));
};
app.resetSave();
app.setScreen("lineup");
otherTabSaves((save) => {
  save.packQueue = ["target-draft", "special", "elite-draft"];
});
app.syncFromStorage();
assert.deepEqual([...app.state.packQueue], ["elite-draft", "target-draft", "special"], "a loaded save is put in that order too");

// A pack left over from an old save, opened when there is nothing left to win, still says which it was.
app.resetSave();
app.state.unlockedPlayerIds.push(...data.legendCards.map((player) => player.id));
app.state.packQueue = ["target-draft", "special"];
app.openPack();
assert.equal(app.state.lastPackResult.type, "complete", "nothing left to win");
assert.equal(app.state.lastPackResult.packTypeId, "target-draft", "the result names the pack that was opened");
assert.equal(app.state.coins, 50, "and pays the pack back in part");

// "You have done it all" waits for the special cards as well as the legends.
app.resetSave();
app.state.wins = 6;
app.state.unlockedPlayerIds.push(...data.legendCards.map((player) => player.id));
assert.match(app.getNextMilestone(), /5 special cards are still to find/, "special cards are still missing");
app.state.unlockedSpecialCardIds.push(...data.specialCards.slice(1).map((card) => card.id));
assert.match(app.getNextMilestone(), /One special card is still to find/, "one special card is still missing");
app.state.unlockedSpecialCardIds.push(data.specialCards[0].id);
assert.equal(app.getNextMilestone(), "You have done it all. Play on for fun.", "now it is all done");

// The game open in two tabs: when the other one saves, this one takes its progress and does not write
// its own older numbers over it.
app.resetSave();
app.setScreen("lineup");
otherTabSaves((save) => {
  save.coins = 999;
  save.wins = 7;
});
app.syncFromStorage();
assert.equal(app.state.coins, 999, "the other tab's coins are taken up");
assert.equal(app.state.wins, 7, "and its wins");
assert.equal(app.state.screen, "lineup", "this tab stays on the screen it was on");
app.setScreen("collection");
assert.equal(JSON.parse(storage.get(SAVE_KEY)).coins, 999, "and this tab's next save keeps them");

// During a match the newer numbers are taken quietly, and the result is added to them.
app.state.screen = "match";
otherTabSaves((save) => {
  save.coins = 1500;
});
app.syncFromStorage();
assert.equal(app.state.screen, "match", "the match is not interrupted");
app.recordMatch({ won: true });
assert.equal(app.state.coins, 1625, "the win is added to the other tab's coins");
assert.equal(JSON.parse(storage.get(SAVE_KEY)).coins, 1625, "and saved");

console.log("pack-flow smoke passed");
