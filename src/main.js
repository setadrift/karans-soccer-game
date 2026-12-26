(function () {
  const SAVE_KEY = "bench-to-ballon-dor-save-v1";

  function createInitialState() {
    return {
      screen: "start",
      coins: 0,
      packQueue: [],
      wins: 0,
      losses: 0,
      selectedDraft: "Pro Draft",
      selectedPlayerId: "ali-dia",
      offside: true,
      unlockedPlayerIds: [...window.GAME_DATA.starterIds],
      unlockedSpecialCardIds: [],
      lastPackResult: null,
      lastMilestone: null,
    };
  }

  /**
   * Packs tied to one draft are opened before the others. Otherwise a draft pack bought earlier could
   * take the last card of that draft, and the pack sold for that card would hold something else.
   */
  function orderPacks(queue) {
    const fixed = (id) => window.GAME_DATA.getPackTypeById(id).kind === "fixed-draft";
    return [...queue.filter(fixed), ...queue.filter((id) => !fixed(id))];
  }

  // The save as this page last read or wrote it, to notice when another tab or window has saved since.
  let lastRaw = null;

  function loadState() {
    const initial = createInitialState();
    // A whole number that is not negative, whatever the save holds.
    const count = (value, fallback) => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback);

    try {
      // Reading storage can itself fail (private windows, blocked storage): then play without a save.
      const raw = localStorage.getItem(SAVE_KEY);
      lastRaw = raw;
      if (!raw) {
        return initial;
      }
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") {
        return initial;
      }
      const validIds = new Set(window.GAME_DATA.allPlayers.map((player) => player.id));
      const unlockedPlayerIds = Array.isArray(saved.unlockedPlayerIds)
        ? saved.unlockedPlayerIds.filter((id) => validIds.has(id))
        : initial.unlockedPlayerIds;

      for (const starterId of window.GAME_DATA.starterIds) {
        if (!unlockedPlayerIds.includes(starterId)) {
          unlockedPlayerIds.push(starterId);
        }
      }

      const selectedPlayerId = unlockedPlayerIds.includes(saved.selectedPlayerId)
        ? saved.selectedPlayerId
        : initial.selectedPlayerId;
      const validDraftNames = new Set(window.GAME_DATA.drafts.map((draft) => draft.name));
      const selectedDraft = validDraftNames.has(saved.selectedDraft)
        ? saved.selectedDraft
        : initial.selectedDraft;
      const validSpecialIds = new Set(window.GAME_DATA.specialCards.map((card) => card.id));
      const unlockedSpecialCardIds = Array.isArray(saved.unlockedSpecialCardIds)
        ? saved.unlockedSpecialCardIds.filter((id) => validSpecialIds.has(id))
        : initial.unlockedSpecialCardIds;
      const savedPackQueue = Array.isArray(saved.packQueue)
        ? saved.packQueue
        : Array.from({ length: Math.max(0, Number(saved.packs) || 0) }, () => "target-draft");
      const validPackIds = new Set(window.GAME_DATA.packTypes.map((packType) => packType.id));
      const packQueue = orderPacks(savedPackQueue.filter((id) => validPackIds.has(id)));

      return {
        ...initial,
        coins: count(saved.coins, initial.coins),
        packQueue,
        wins: count(saved.wins, initial.wins),
        losses: count(saved.losses, initial.losses),
        selectedDraft,
        selectedPlayerId,
        offside: saved.offside !== false,
        unlockedPlayerIds,
        unlockedSpecialCardIds,
        screen: "start",
        lastPackResult: null,
        lastMilestone: typeof saved.lastMilestone === "string" ? saved.lastMilestone : null,
      };
    } catch (error) {
      console.warn("Could not load save data. Starting fresh.", error);
      return initial;
    }
  }

  const app = {
    root: document.getElementById("app"),
    state: loadState(),
    currentGame: null,
    currentMatchKeyHandler: null,
    pendingMatchResult: null,
    // "career" is a match against the computer for coins; "friendly" is two people and changes nothing.
    matchMode: "career",

    render() {
      window.GameUI.render(this);
    },

    save() {
      const saveState = {
        ...this.state,
        screen: "start",
        lastPackResult: null,
      };
      try {
        const raw = JSON.stringify(saveState);
        localStorage.setItem(SAVE_KEY, raw);
        lastRaw = raw;
      } catch (error) {
        // Storage is full or switched off: the game carries on, it just cannot remember this.
        console.warn("Could not save progress.", error);
      }
    },

    /**
     * The game is open in another tab or window and that one has saved since this one last did: take
     * its progress. Without this the older page would write its own numbers over the newer ones at
     * its next click. Every action below that changes something starts with this, so it never
     * depends on the browser having told this page about the other one's save.
     */
    syncFromStorage(redraw = true) {
      let raw;
      try {
        raw = localStorage.getItem(SAVE_KEY);
      } catch (error) {
        return;
      }
      if (raw === lastRaw) {
        return;
      }
      const { screen } = this.state;
      this.state = { ...loadState(), screen };
      // A match in progress carries on; its result is added to the newer numbers when it ends.
      if (redraw && screen !== "match") {
        this.render();
      }
    },

    setScreen(screen) {
      this.syncFromStorage(false);
      this.state.screen = screen;
      if (screen !== "pack") {
        this.state.lastPackResult = null;
        this.state.lastMilestone = null;
      }
      this.save();
      this.render();
    },

    getSelectedPlayer() {
      return window.GAME_DATA.getPlayerById(this.state.selectedPlayerId);
    },

    isUnlocked(playerId) {
      return this.state.unlockedPlayerIds.includes(playerId);
    },

    isSpecialUnlocked(cardId) {
      return this.state.unlockedSpecialCardIds.includes(cardId);
    },

    getPackCount() {
      return this.state.packQueue.length;
    },

    getSelectedDraft() {
      return window.GAME_DATA.getDraftByName(this.state.selectedDraft);
    },

    getUnlockedLegendCount() {
      return window.GAME_DATA.legendCards.filter((player) => this.isUnlocked(player.id)).length;
    },

    isCollectionComplete() {
      return this.getUnlockedLegendCount() === window.GAME_DATA.legendCards.length;
    },

    getDifficultyTier(wins = this.state.wins) {
      if (wins >= 6) {
        return { id: "hard", label: "Hard", description: "Royal Athletic press fast, pass sharply and shoot harder." };
      }
      if (wins >= 3) {
        return { id: "medium", label: "Medium", description: "Harbour City react quicker and keep the ball better." };
      }
      return { id: "easy", label: "Easy", description: "A fair first opponent while you build the squad." };
    },

    getMilestoneMessage(wins = this.state.wins) {
      // The squad screen adds what the coins can buy, and the pack screen says when the collection is complete.
      if (wins === 1) return "First win!";
      if (wins === 3) return "Three wins! Harbour City are your next rival, and they are better.";
      if (wins === 6) return "Six wins! Royal Athletic are your next rival. They are the best side around.";
      return null;
    },

    getNextMilestone() {
      const more = (n) => `${n} more ${n === 1 ? "win" : "wins"}`;
      if (this.state.wins < 1) return "Win a match to earn 125 coins.";
      if (this.state.wins < 3) return `${more(3 - this.state.wins)} until you face Harbour City.`;
      if (this.state.wins < 6) return `${more(6 - this.state.wins)} until you face Royal Athletic.`;
      if (!this.isCollectionComplete()) {
        return `Keep winning and opening packs until all ${window.GAME_DATA.legendCards.length} legends are yours.`;
      }
      const specials = window.GAME_DATA.specialCards.filter((card) => !this.isSpecialUnlocked(card.id)).length;
      if (specials > 0) {
        return `Every legend is yours. ${specials === 1 ? "One special card is" : `${specials} special cards are`} still to find.`;
      }
      return "You have done it all. Play on for fun.";
    },

    selectDraft(draftName) {
      this.syncFromStorage(false);
      if (!window.GAME_DATA.drafts.some((draft) => draft.name === draftName)) {
        return;
      }
      this.state.selectedDraft = draftName;
      this.save();
      this.render();
    },

    startMatch(mode = "career") {
      this.matchMode = mode === "friendly" ? "friendly" : "career";
      this.setScreen("match");
    },

    toggleOffside() {
      this.syncFromStorage(false);
      this.state.offside = !this.state.offside;
      this.save();
      this.render();
    },

    selectPlayer(playerId) {
      this.syncFromStorage(false);
      if (!this.isUnlocked(playerId)) {
        return;
      }
      this.state.selectedPlayerId = playerId;
      this.save();
      this.render();
    },

    /**
     * Bank a finished match. Called at the final whistle, so closing the page on the result screen
     * loses nothing. Counting the same result twice is not possible.
     */
    recordMatch(result) {
      this.syncFromStorage(false);
      if (!result || result.recorded) {
        return;
      }
      result.recorded = true;

      if (result.won) {
        this.state.wins += 1;
        this.state.coins += 125;
        this.state.lastMilestone = this.getMilestoneMessage(this.state.wins);
      } else if (result.drawn) {
        // Level after next-goal-wins ran out: no win, no loss, a few coins for the effort.
        this.state.coins += 40;
        this.state.lastMilestone = null;
      } else {
        this.state.losses += 1;
        this.state.coins += 10;
        this.state.lastMilestone = null;
      }

      this.state.lastPackResult = null;
      this.save();
    },

    /** Leave the result screen for the squad screen. */
    finishMatch(result) {
      this.syncFromStorage(false);
      if (!result) {
        return;
      }

      this.recordMatch(result);
      this.pendingMatchResult = null;
      this.state.screen = "lineup";
      this.save();
      this.render();
    },

    openPack() {
      this.syncFromStorage(false);
      if (this.getPackCount() < 1) {
        this.state.lastPackResult = { type: "empty" };
        this.render();
        return;
      }

      const packTypeId = this.state.packQueue.shift();
      const packType = window.GAME_DATA.getPackTypeById(packTypeId);

      if (packType.kind === "special") {
        const lockedSpecialCards = window.GAME_DATA.specialCards.filter(
          (card) => !this.isSpecialUnlocked(card.id),
        );

        if (lockedSpecialCards.length > 0) {
          const card = lockedSpecialCards[Math.floor(Math.random() * lockedSpecialCards.length)];
          this.state.unlockedSpecialCardIds.push(card.id);
          this.state.lastPackResult = {
            type: "special",
            specialCardId: card.id,
            packTypeId: packType.id,
            complete: this.state.unlockedSpecialCardIds.length === window.GAME_DATA.specialCards.length,
          };
          this.playRewardSound("new");
        } else {
          this.state.coins += 75;
          this.state.lastPackResult = {
            type: "special-complete",
            packTypeId: packType.id,
          };
          this.playRewardSound("complete");
        }

        this.save();
        this.render();
        return;
      }

      const draftName = packType.kind === "fixed-draft" ? packType.draft : this.state.selectedDraft;
      const draft = window.GAME_DATA.getDraftByName(draftName);
      const draftPool = draft.ids
        .map((id) => window.GAME_DATA.getPlayerById(id))
        .filter((player) => player.rarity !== "Starter" && !this.isUnlocked(player.id));
      const lockedLegends = window.GAME_DATA.legendCards.filter(
        (player) => !this.isUnlocked(player.id),
      );
      const packPool = draftPool.length > 0 ? draftPool : lockedLegends;

      if (packPool.length > 0) {
        const player = packPool[Math.floor(Math.random() * packPool.length)];
        if (!this.state.unlockedPlayerIds.includes(player.id)) {
          this.state.unlockedPlayerIds.push(player.id);
        }
        this.state.lastPackResult = {
          type: "new",
          playerId: player.id,
          draft: player.draft,
          packTypeId: packType.id,
          complete: this.isCollectionComplete(),
        };
        this.playRewardSound("new");
      } else {
        this.state.coins += 50;
        this.state.lastPackResult = {
          type: "complete",
          packTypeId: packType.id,
        };
        this.playRewardSound("complete");
      }

      this.save();
      this.render();
    },

    /**
     * How many new cards a pack of this type could still give, allowing for the packs already waiting
     * to be opened. At zero the shop stops selling it, so nobody pays for a pack with nothing in it.
     */
    getPackStock(packTypeId) {
      const packType = window.GAME_DATA.getPackTypeById(packTypeId);
      const waiting = (kinds) =>
        this.state.packQueue.filter((id) => kinds.includes(window.GAME_DATA.getPackTypeById(id).kind)).length;

      if (packType.kind === "special") {
        const locked = window.GAME_DATA.specialCards.filter((card) => !this.isSpecialUnlocked(card.id)).length;
        return Math.max(0, locked - waiting(["special"]));
      }

      const lockedLegends = window.GAME_DATA.legendCards.filter((player) => !this.isUnlocked(player.id)).length;
      const left = Math.max(0, lockedLegends - waiting(["draft", "fixed-draft"]));
      if (packType.kind !== "fixed-draft") {
        return left;
      }

      // A pack tied to one draft is only worth its price while that draft has cards left.
      const lockedInDraft = window.GAME_DATA.getDraftByName(packType.draft)
        .ids.map((id) => window.GAME_DATA.getPlayerById(id))
        .filter((player) => player.rarity !== "Starter" && !this.isUnlocked(player.id)).length;
      return Math.min(left, Math.max(0, lockedInDraft - waiting(["fixed-draft"])));
    },

    buyPack(packTypeId = "target-draft") {
      this.syncFromStorage(false);
      const packType = window.GAME_DATA.getPackTypeById(packTypeId);
      if (this.state.coins < packType.cost || this.getPackStock(packType.id) < 1) {
        return;
      }

      this.state.coins -= packType.cost;
      this.state.packQueue = orderPacks([...this.state.packQueue, packType.id]);
      this.state.lastPackResult = null;
      this.state.lastMilestone = null;
      this.state.screen = "pack";
      this.save();
      this.render();
    },

    playRewardSound(type) {
      try {
        // The same switch as the match sound (M during a match).
        if (localStorage.getItem("bench-to-ballon-dor-sound") === "off") return;
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;

        const audio = new AudioContext();
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        const now = audio.currentTime;

        oscillator.type = "triangle";
        oscillator.frequency.setValueAtTime(type === "complete" ? 523 : 659, now);
        oscillator.frequency.exponentialRampToValueAtTime(type === "complete" ? 880 : 988, now + 0.18);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.045, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start(now);
        oscillator.stop(now + 0.25);
        setTimeout(() => audio.close(), 350);
      } catch (error) {
        // Audio is a small polish feature; gameplay should never depend on it.
      }
    },

    resetSave() {
      const confirmed = window.confirm("Reset all unlocked cards, coins, wins, and losses?");
      if (!confirmed) {
        return;
      }
      try {
        localStorage.removeItem(SAVE_KEY);
        lastRaw = null;
      } catch (error) {
        // Nothing was stored, so there is nothing to remove.
      }
      this.state = createInitialState();
      this.render();
    },
  };

  window.BenchToBallonDor = app;
  app.render();

  // Another tab or window of the game saving is announced by a "storage" event. A page that was asleep
  // in the background can miss it, so look again whenever this one comes back into view.
  window.addEventListener("storage", (event) => {
    if (event.key === SAVE_KEY || event.key === null) app.syncFromStorage();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) app.syncFromStorage();
  });
  if (typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) app.syncFromStorage();
    });
  }
})();
