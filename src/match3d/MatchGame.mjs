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
const learned = { ratio: 0, pointless: false };

// Stand-ins for a match shown behind the menus, which nobody plays, hears or needs a display for.
const NO_HUD = { onEvent() {}, update() {}, setReplay() {}, setMuted() {}, destroy() {} };
const NO_INPUT = { enabled: false, read: () => [], consumeEdges() {}, destroy() {} };

export class MatchGame {
  /**
   * `stage` is the element to fill. `captain` and `cards` are cards from the collection, `wins` sets how
   * good the rival is, `tier` ("easy" | "medium" | "hard") picks which club they are. `players` is how
   * many people are playing: 1 against the computer, 2 against each other, 0 to just watch.
   * `friendly` makes the two sides equal, for two people. `attract` is a match to watch behind the menus:
   * no display, no sound, no controls.
   */
  constructor(stage, {
    captain, cards, wins = 0, tier = "easy", players = 1, offside = true, friendly = false, attract = false, seed,
    onEnd, onQuit, onContinue,
  } = {}) {
    this.stage = stage;
    this.onEnd = onEnd;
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
    if (attract) this.view.maxPixelRatio = 1.25;
    // Start one step sharper than the last match ended on, in case that was a passing slowdown.
    if (learned.ratio) this.view.maxPixelRatio = Math.min(this.view.maxPixelRatio, learned.ratio / 0.8);
    this.governor = null;
    this.adaptive = !learned.pointless;
    this.sound = new Sound({ silent: attract });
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
      if (document.hidden && this.sim.phase !== "over") this.setPaused(true);
      else if (!document.hidden && this.attract) this.setPaused(false); // nobody is there to press Resume
    };
    // Browsers hold sound back until the person has pressed or clicked something.
    this.onGesture = () => this.sound.resume();
    window.addEventListener("keydown", this.onGesture);
    window.addEventListener("pointerdown", this.onGesture);
    window.addEventListener("resize", this.onResize);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(this.onResize) : null;
    if (this.resizeObserver) this.resizeObserver.observe(stage);
    this.onResize();

    this.tick = (now) => this.frame(now);
    this.raf = requestAnimationFrame(this.tick);
  }

  frame(now) {
    this.raf = requestAnimationFrame(this.tick);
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
    learned.ratio = this.governor.helped ? ratio : 0;
    learned.pointless = !this.governor.helped;
    this.onResize();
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
    window.removeEventListener("keydown", this.onGesture);
    window.removeEventListener("pointerdown", this.onGesture);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.resizeObserver) this.resizeObserver.disconnect();
    this.input.destroy();
    this.sound.destroy();
    this.hud.destroy();
    this.view.dispose();
    this.canvas.remove();
  }
}
