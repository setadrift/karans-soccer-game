// One match on screen: runs the engine at a fixed 120 steps a second, draws it as smoothly as the
// display allows, and reports the result when the final whistle goes.
import { Sound } from "./audio/Sound.mjs";
import { DT, TEAMMATE, rivalBrain } from "./config.mjs";
import { Hud } from "./hud/Hud.mjs";
import { Input } from "./input/Input.mjs";
import { createResolutionGovernor } from "./resolution.mjs";
import { MatchSim } from "./sim/MatchSim.mjs";
import { HOME_KIT, RIVALS, buildHomeSquad, buildRivalSquad } from "./sim/squads.mjs";
import { MatchView } from "./view/MatchView.mjs";

const MAX_STEPS = 10; // per frame; beyond this the match slows down instead of freezing

// What the last match learned about this machine, so the next one does not have to find out again.
// `ratio` is the pixel ratio the last match settled on (0: full sharpness). `skip` counts the matches
// that will not try softening, after one where it made no difference at all.
const learned = { ratio: 0, skip: 0 };

// Stand-ins for a match shown behind the menus, which nobody plays, hears or needs a display for.
const NO_HUD = { onEvent() {}, update() {}, setReplay() {}, setMuted() {}, hidePause() {}, destroy() {} };
const NO_INPUT = { enabled: false, read: () => [], consumeEdges() {}, setLive() {}, releaseKeys() {}, destroy() {} };

// What a browser counts as the person doing something, which is when it lets sound start. A touch
// counts when the finger lifts, not when it lands.
const GESTURES = ["keydown", "pointerdown", "pointerup", "touchend"];

export class MatchGame {
  /**
   * `stage` is the element to fill. `captain` and `cards` are cards from the collection, `wins` sets how
   * good the rival is, `tier` ("easy" | "medium" | "hard") picks which club they are. `players` is how
   * many people are playing: 1 against the computer, 2 against each other, 0 to just watch.
   * `friendly` makes the two sides equal, for two people. `attract` is a match to watch behind the menus:
   * no display, no sound, no controls.
   *
   * `audio` is an AudioContext opened inside the click that started the match, if there is one: some
   * browsers only let sound start from inside a press or a click, and by the time this runs that moment
   * has passed.
   *
   * `onError(error)` is called if the match breaks and has to stop.
   *
   * `onDecided(result)` is called the moment the result is settled: the final whistle, or the goal that
   * wins next-goal-wins. `onEnd(result)` follows a little later, when it is time to show the result.
   */
  constructor(stage, {
    captain, cards, wins = 0, tier = "easy", players = 1, offside = true, friendly = false, attract = false, seed,
    onEnd, onDecided, onQuit, onContinue, onError, audio,
  } = {}) {
    this.stage = stage;
    this.onEnd = onEnd;
    this.onDecided = onDecided;
    this.onError = onError;
    this.onQuit = onQuit;
    this.onContinue = onContinue;
    this.attract = attract;
    if (attract) players = 0;
    const rival = RIVALS[tier] || RIVALS.easy;
    const home = buildHomeSquad(cards, captain);
    const away = buildRivalSquad(tier, friendly ? home : null);
    // Real heights where we know them, so a small player looks small next to a centre-back.
    const careers = (typeof window !== "undefined" && window.PLAYER_CAREERS) || {};
    for (const player of home) {
      const metres = careers[player.cardId]?.height;
      if (metres) player.look.height = Math.min(1.09, Math.max(0.92, metres / 1.81));
    }
    away.forEach((player, i) => {
      player.look.height = [1.04, 0.98, 1.05, 1.03, 0.97, 1, 1.01, 0.96, 0.95, 1.02, 0.99][i] ?? 1;
    });
    this.sim = new MatchSim({
      home: { name: "Bench FC", short: "BEN", kit: HOME_KIT, squad: home },
      away: { ...rival, squad: away },
      humans: [{ team: 0 }, { team: 1 }].slice(0, players),
      awayBrain: friendly ? TEAMMATE : rivalBrain(wins),
      offside,
      seed: seed || (Date.now() % 2147483646) + 1,
    });

    this.canvas = document.createElement("canvas");
    this.canvas.className = "m3d-canvas";
    this.canvas.setAttribute("aria-label", "Football match");
    stage.appendChild(this.canvas);
    this.view = new MatchView(this.canvas, this.sim);
    // Start one step sharper than the last match ended on, in case that was a passing slowdown. If this
    // match copes, the next starts a step sharper again, until the picture is back to full sharpness.
    this.startedSoft = false;
    if (learned.ratio) {
      const sharper = learned.ratio / 0.8;
      this.startedSoft = sharper < this.view.maxPixelRatio;
      if (this.startedSoft) this.view.maxPixelRatio = sharper;
      // The match behind the menus only looks on: it is the real matches that learn about the machine.
      if (!attract) learned.ratio = this.startedSoft ? sharper : 0;
    }
    if (attract) this.view.maxPixelRatio = Math.min(this.view.maxPixelRatio, 1.25);
    this.governor = null;
    this.adaptive = attract || learned.skip <= 0;
    if (!attract && learned.skip > 0) learned.skip -= 1;
    this.sound = new Sound({ silent: attract, context: audio });
    const toggleSound = () => this.hud.setMuted(this.sound.toggleMuted());
    this.input = attract ? NO_INPUT : new Input({ players: Math.max(1, players), onPause: () => this.togglePause(), onMute: toggleSound });
    this.hud = attract
      ? NO_HUD
      : new Hud(stage, this.sim, {
          onResume: () => this.setPaused(false),
          onQuit: () => this.quit(),
          onSound: toggleSound,
          onPause: () => this.togglePause(),
          device: (i) => this.input.device[i] || "keys",
          muted: this.sound.muted,
        });
    this.replaying = false;

    this.paused = false;
    this.decided = false;
    this.failed = false;
    this.ended = false;
    this.overFor = 0;
    this.accumulator = 0;
    this.last = 0;
    this.frames = new Float32Array(1200); // gaps between frames in ms, newest last, for measuring smoothness
    this.frameCount = 0;
    this.stepsRun = 0;

    this.onResize = () => {
      const rect = stage.getBoundingClientRect();
      this.view.resize(Math.round(rect.width), Math.round(rect.height), window.devicePixelRatio || 1);
    };
    this.onVisibility = () => {
      if (this.failed) return; // stopped for good, and silent
      const over = this.ended || this.sim.phase === "over";
      if (document.hidden) {
        // A key let go of while nobody can see the page never says so.
        this.input.releaseKeys();
        // Once the match is over there is nothing to pause, but the crowd must not play on from a tab
        // nobody is looking at.
        if (over) this.sound.setPaused(true);
        else this.setPaused(true);
      } else if (over) this.sound.setPaused(false);
      else if (this.attract) this.setPaused(false); // nobody is there to press Resume
    };
    // The keyboard has gone somewhere else (another window, the browser's own toolbar), or the graphics
    // card has dropped the picture (it comes back by itself): nobody can play, so the match waits.
    this.onAway = () => {
      if (!this.attract) this.setPaused(true);
    };
    // Browsers hold sound back until the person has pressed or clicked something.
    this.onGesture = () => this.sound.resume();
    for (const type of GESTURES) window.addEventListener(type, this.onGesture);
    window.addEventListener("resize", this.onResize);
    window.addEventListener("blur", this.onAway);
    this.canvas.addEventListener("webglcontextlost", this.onAway);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(this.onResize) : null;
    if (this.resizeObserver) this.resizeObserver.observe(stage);
    this.onResize();

    this.tick = (now) => this.frame(now);
    this.raf = requestAnimationFrame(this.tick);
  }

  frame(now) {
    this.raf = requestAnimationFrame(this.tick);
    try {
      this.advance(now);
    } catch (error) {
      this.fail(error);
    }
  }

  /** Something in the match broke. Stop and say so: a frozen picture with no way out helps nobody. */
  fail(error) {
    if (this.failed) return;
    this.failed = true;
    this.ended = true;
    cancelAnimationFrame(this.raf);
    this.input.enabled = false;
    this.input.setLive(false);
    this.sound.setPaused(true);
    // If it broke while paused, the pause panel does not stay up behind the message.
    this.stage.classList.remove("is-paused");
    this.hud.hidePause();
    console.error("The match stopped because of an error.", error);
    if (this.onError) this.onError(error);
  }

  advance(now) {
    const gap = this.last ? now - this.last : 1000 / 60;
    this.last = now;
    this.frames[this.frameCount % this.frames.length] = gap;
    this.frameCount += 1;
    const dt = Math.min(0.1, gap / 1000);
    this.keepUp(gap);

    const sim = this.sim;
    this.pollController();
    if (this.replaying) {
      this.showReplay(dt);
      return;
    }
    if (!this.paused) {
      this.accumulator += dt;
      const pads = this.input.read();
      let steps = 0;
      let celebrated = false;
      while (this.accumulator >= DT && steps < MAX_STEPS && !celebrated) {
        const before = sim.phase;
        sim.step(pads);
        if (steps === 0) this.input.consumeEdges();
        this.accumulator -= DT;
        steps += 1;
        celebrated = before === "goal" && sim.phase !== "goal";
      }
      if (steps === MAX_STEPS) this.accumulator = 0;
      this.stepsRun += steps;
      // The moment the result is settled (the final whistle, or the goal that wins next-goal-wins) it
      // is handed over to be kept. Nothing after that can lose it: not the celebration and the replay,
      // not the page being closed.
      if (!this.decided && (sim.phase === "over" || (sim.half === 3 && sim.phase === "goal"))) {
        this.decided = true;
        if (this.onDecided) this.onDecided(sim.result());
      }
      // The celebration is over: show the goal again before play restarts. Whatever the engine reported
      // in that last step (the kick-off being set up, or the final whistle) waits until it has been shown.
      if (celebrated && this.view.startReplay()) {
        this.replaying = true;
        this.hud.setReplay(true);
        this.view.render();
        this.hud.update(dt, false);
        return;
      }
      for (const e of sim.events) {
        this.hud.onEvent(e);
        this.sound.onEvent(e);
        if (e.type === "goal") this.view.catchReplay();
      }
      sim.events.length = 0;
    }

    const alpha = this.paused ? 1 : this.accumulator / DT;
    this.view.update(alpha, this.paused ? 0 : dt);
    this.view.render();
    this.hud.update(dt, this.paused);
    this.sound.update(dt, this.view.cheer[0], this.view.cheer[1]);

    if (sim.phase === "over" && !this.ended) {
      this.overFor += dt;
      if (this.overFor > 2.4) {
        this.ended = true;
        this.input.enabled = false;
        this.input.setLive(false); // the keyboard now belongs to the result screen
        if (this.onEnd) this.onEnd(sim.result());
      }
    }
  }

  /** One frame of a goal being shown again. Any action button skips it. */
  showReplay(dt) {
    if (!this.paused) {
      const pads = this.input.read();
      const skip = pads.some((pad) => pad.passDown || pad.shootDown || pad.lobDown || pad.throughDown);
      this.input.consumeEdges();
      if (skip || !this.view.updateReplay(dt)) {
        this.view.endReplay();
        this.replaying = false;
        this.hud.setReplay(false);
        this.accumulator = 0;
        return;
      }
      this.sound.update(dt, this.view.cheer[0], this.view.cheer[1]);
    }
    this.view.render();
    this.hud.update(dt, this.paused);
  }

  /** Soften the picture on a machine that cannot draw it in time (see resolution.mjs). */
  keepUp(gap) {
    if (!this.adaptive) return;
    if (!this.governor) this.governor = createResolutionGovernor(this.view.pixelRatio);
    if (this.paused || (typeof document !== "undefined" && document.hidden)) {
      this.governor.reset();
      return;
    }
    const ratio = this.governor.feed(gap);
    if (ratio === null) return;
    this.view.maxPixelRatio = ratio;
    this.onResize();
    // The match behind the menus looks after its own picture: only real matches learn about the machine.
    if (this.attract) return;
    if (this.governor.helped || this.startedSoft) learned.ratio = ratio;
    else {
      // From full sharpness, softening made no difference at all (a 30 Hz screen, say). The next few
      // matches do not go through that again; after them it is worth another look.
      learned.ratio = 0;
      learned.skip = 3;
    }
  }

  /**
   * Controller buttons that have to work whether or not the engine is reading the pads: Start on any
   * controller pauses and resumes, and A or Start leaves the result screen.
   */
  pollController() {
    if (this.attract || typeof navigator === "undefined" || !navigator.getGamepads) return;
    let start = false;
    let go = false;
    for (const gp of navigator.getGamepads()) {
      if (!gp || !gp.connected || gp.mapping !== "standard") continue;
      start = start || Boolean(gp.buttons[9]?.pressed);
      go = go || Boolean(gp.buttons[0]?.pressed);
    }
    const was = this.controllerHeld;
    this.controllerHeld = { start, go };
    if (!was) return; // first look: a button already down does not count
    if (this.ended) {
      if (((start && !was.start) || (go && !was.go)) && this.onContinue) this.onContinue();
    } else if (start && !was.start) this.togglePause();
  }

  togglePause() {
    this.setPaused(!this.paused);
  }

  setPaused(paused) {
    if (this.ended || this.sim.phase === "over") return;
    this.paused = paused;
    this.last = 0;
    this.sound.setPaused(paused);
    // While paused the keyboard belongs to the pause panel, and nothing pressed then waits for the match.
    this.input.setLive(!paused);
    this.stage.classList.toggle("is-paused", paused);
  }

  quit() {
    if (this.onQuit) this.onQuit();
  }

  /** How smooth the last few seconds were: frame gaps in milliseconds. */
  perf() {
    const n = Math.min(this.frameCount, this.frames.length);
    const list = Array.from(this.frames.subarray(0, n)).sort((a, b) => a - b);
    const at = (q) => (n ? list[Math.min(n - 1, Math.floor(q * n))] : 0);
    return { frames: n, median: at(0.5), p95: at(0.95), p99: at(0.99), max: n ? list[n - 1] : 0 };
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    for (const type of GESTURES) window.removeEventListener(type, this.onGesture);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("blur", this.onAway);
    this.canvas.removeEventListener("webglcontextlost", this.onAway);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.stage.classList.remove("is-paused");
    if (this.resizeObserver) this.resizeObserver.disconnect();
    this.input.destroy();
    this.sound.destroy();
    this.hud.destroy();
    this.view.dispose();
    this.canvas.remove();
  }
}
