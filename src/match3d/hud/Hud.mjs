// The on-screen display: score and clock, who each person is controlling, the shot power bar, the radar,
// the key hints and the big messages (GOAL!, half time, offside...).

const escapeHtml = (value) =>
  String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const RESTART_NAMES = { corner: "Corner", goalkick: "Goal kick", penalty: "Penalty", freekick: "Free kick" };

// The keys as they are printed on screen. They must match the layouts in input/Input.mjs.
const SOLO_KEYS = [{ move: "W A S D", moveAlt: "arrows", sprint: "Shift", pass: "J", shoot: "K", shootAlt: "Space", lob: "L", through: "I" }];
const DUO_KEYS = [
  { move: "W A S D", sprint: "Left Shift", pass: "F", shoot: "G", shootAlt: "Space", lob: "H", through: "T" },
  { move: "Arrows", sprint: "Right Shift", pass: "K", shoot: "L", shootAlt: "Enter", lob: ";", through: "O" },
];
// The same buttons on a controller and on a touch screen.
const PAD_KEYS = { move: "Left stick", sprint: "RT", pass: "A", shoot: "B", lob: "X", through: "Y" };
const TOUCH_KEYS = { move: "Stick", sprint: "Sprint", pass: "Pass", shoot: "Shoot", lob: "Lob", through: "Thru" };
// What the four touch buttons do, which changes with what your player is doing.
const TOUCH_LABELS = {
  attack: { pass: "Pass", shoot: "Shoot", lob: "Lob", through: "Thru" },
  defend: { pass: "Switch", shoot: "Tackle", lob: "Slide", through: "Keeper" },
  keeper: { pass: "Throw", shoot: "Kick", lob: "Kick", through: "Throw" },
  restart: { pass: "Pass", shoot: "Shoot", lob: "Cross", through: "Thru" },
};
const MARKERS = ["#ffe14a", "#59e0ff"]; // the same colours as the rings under the players

// With two people there is one small row of hints each, so the labels are kept to a word.
const hintsFor = (mode, k, brief = false) =>
  ({
    attack: brief
      ? [[k.pass, "Pass"], [k.shoot, "Shoot"], [k.lob, "Lob"], [k.through, "Through"]]
      : [[k.pass, "Pass"], [k.shoot, "Shoot (hold)"], [k.lob, "Lob / cross"], [k.through, "Through ball"], [k.sprint, "Sprint"]],
    defend: brief
      ? [[k.pass, "Switch"], [k.shoot, "Tackle"], [k.lob, "Slide"], [k.through, "Keeper"]]
      : [[k.pass, "Switch player"], [k.shoot, "Tackle"], [k.lob, "Slide"], [k.through, "Keeper out"], [k.sprint, "Sprint"]],
    keeper: [[k.pass, "Throw"], [k.shoot, brief ? "Kick" : "Kick long"]],
    dive: [[k.move, brief ? "Up or down: dive" : "Hold up or down to dive"]],
    restart: brief ? [[k.pass, "Pass"], [k.shoot, "Shoot"], [k.lob, "Cross"]] : [[k.pass, "Pass"], [k.shoot, "Shoot / long"], [k.lob, "Cross"]],
  })[mode];

const keyList = (k) => `
  <span><kbd>${k.move}</kbd>${k.moveAlt ? ` or ${k.moveAlt}:` : ""} run</span><span><kbd>${k.sprint}</kbd> sprint</span>
  <span><kbd>${k.pass}</kbd> pass / switch player</span><span><kbd>${k.shoot}</kbd> or <kbd>${k.shootAlt}</kbd> shoot (hold) / tackle</span>
  <span><kbd>${k.lob}</kbd> lob or cross / slide</span><span><kbd>${k.through}</kbd> through ball / keeper out</span>`;

export class Hud {
  /** `device(i)` says what person `i` last used: "keys", "pad" or "touch". */
  constructor(root, sim, { onResume, onQuit, onSound, onPause, device = () => "keys", muted = false } = {}) {
    this.sim = sim;
    this.duo = sim.humans.length > 1;
    this.keys = this.duo ? DUO_KEYS : SOLO_KEYS;
    this.device = device;
    this.touchButtons = [...root.querySelectorAll("[data-touch-button]")];
    this.el = document.createElement("div");
    this.el.className = `m3d-hud${this.duo ? " duo" : ""}`;
    const [home, away] = sim.teams;
    const panel = (i) => `
      <div class="m3d-player p${i + 1}" data-panel style="--marker:${MARKERS[i]}">
        <div class="m3d-face" data-face></div>
        <div class="m3d-player-text">
          <strong data-name></strong>
          <span data-role></span>
          <div class="m3d-stamina"><i data-stamina></i></div>
        </div>
        ${this.duo ? `<div class="m3d-charge" data-charge hidden><i></i></div><div class="m3d-panel-hints" data-panel-hints></div>` : ""}
      </div>`;
    this.el.innerHTML = `
      <div class="m3d-score" aria-live="polite">
        <span class="m3d-team"><i style="background:${home.kit.shirt}"></i>${escapeHtml(home.short)}</span>
        <b data-score>0 - 0</b>
        <span class="m3d-team">${escapeHtml(away.short)}<i style="background:${away.kit.shirt}"></i></span>
        <span class="m3d-clock" data-clock>0:00</span>
        <button class="m3d-pause-btn" type="button" tabindex="-1" data-pause-btn aria-label="Pause" title="Pause (Esc)"><i></i><i></i></button>
      </div>
      <div class="m3d-banner" data-banner hidden><strong></strong><span></span></div>
      <div class="m3d-replay" data-replay hidden><b>REPLAY</b><span data-skip></span></div>
      ${sim.humans.map((h, i) => panel(i)).join("")}
      <div class="m3d-power" data-power hidden><i></i></div>
      <canvas class="m3d-radar" data-radar width="176" height="116" aria-hidden="true"></canvas>
      <div class="m3d-hints" data-hints></div>
      <div class="m3d-pause" data-pause hidden>
        <div class="m3d-pause-panel">
          <h2>Paused</h2>
          ${
            this.duo
              ? `<div class="m3d-keys-duo">
                  <div class="m3d-keys"><b style="color:${MARKERS[0]}">Player 1 · ${escapeHtml(home.name)}</b>${keyList(this.keys[0])}</div>
                  <div class="m3d-keys"><b style="color:${MARKERS[1]}">Player 2 · ${escapeHtml(away.name)}</b>${keyList(this.keys[1])}</div>
                </div>`
              : `<div class="m3d-keys">${keyList(this.keys[0])}</div>`
          }
          <p class="m3d-pad-note">On a controller: stick to run, RT sprint, A pass, B shoot, X lob, Y through ball, Start pause.</p>
          <button class="primary-btn" type="button" data-resume>Resume</button>
          <button class="secondary-btn" type="button" data-sound></button>
          <button class="secondary-btn" type="button" data-quit>Quit match</button>
        </div>
      </div>`;
    root.appendChild(this.el);
    const q = (name, from = this.el) => from.querySelector(`[data-${name}]`);
    this.score = q("score");
    this.clock = q("clock");
    this.banner = q("banner");
    this.power = q("power");
    this.radar = q("radar");
    this.hints = q("hints");
    this.pause = q("pause");
    this.replayTag = q("replay");
    this.skipText = q("skip");
    this.soundButton = q("sound");
    this.panels = [...this.el.querySelectorAll("[data-panel]")].map((el) => ({
      el,
      face: q("face", el),
      name: q("name", el),
      role: q("role", el),
      stamina: q("stamina", el),
      charge: q("charge", el),
      hints: q("panel-hints", el),
      id: -2,
      mode: "",
      device: "",
      charging: false,
    }));
    // A clicked button keeps the keyboard's attention, and Space and Enter are shoot keys: let go of it.
    const click = (name, run) =>
      q(name).addEventListener("click", (event) => {
        event.currentTarget.blur();
        if (run) run();
      });
    click("resume", onResume);
    click("quit", onQuit);
    click("sound", onSound);
    click("pause-btn", onPause);
    this.setMuted(muted);
    this.bannerLeft = 0;
    this.shown = { score: "", clock: "" };
    this.frame = 0;
    this.radarContext = this.radar.getContext("2d");
  }

  say(title, detail = "", seconds = 2.4, tone = "") {
    this.banner.hidden = false;
    this.banner.className = `m3d-banner ${tone}`;
    this.banner.firstElementChild.textContent = title;
    this.banner.lastElementChild.textContent = detail;
    this.bannerLeft = seconds;
  }

  /** Show whether sound is on, on the pause screen's button. */
  setMuted(muted) {
    this.soundButton.textContent = muted ? "Sound: off (M)" : "Sound: on (M)";
  }

  /** The names of person `i`'s buttons, on whatever they are playing with. */
  keysFor(i) {
    const device = this.device(i);
    return device === "pad" ? PAD_KEYS : device === "touch" ? TOUCH_KEYS : this.keys[i];
  }

  /** While a goal is being shown again, everything about controlling a player is put away. */
  setReplay(on) {
    if (on) {
      const names = [...new Set(this.sim.humans.map((h, i) => this.keysFor(i).pass))];
      const verb = this.device(0) === "touch" && !this.duo ? "Tap" : "Press";
      this.skipText.innerHTML = `${verb} ${names.map((name) => `<kbd>${escapeHtml(name)}</kbd>`).join(" or ")} to skip`;
    }
    this.replayTag.hidden = !on;
    this.el.classList.toggle("replaying", on);
  }

  /** React to something the engine reported. */
  onEvent(e) {
    const sim = this.sim;
    const name = (id) => (id >= 0 ? sim.players[id].info.shortName : "");
    if (e.type === "goal") {
      const g = e.extra;
      const minute = g.minute.extra ? `${g.minute.base}+${g.minute.extra}'` : `${g.minute.base}'`;
      // With two people playing, a goal is good news for one of them whoever scores.
      const tone = this.duo || !sim.humans.length || g.team === sim.humans[0].team ? "good" : "bad";
      this.say("GOAL!", `${name(g.id)}${g.own ? " (own goal)" : ""} ${minute}`, 3.6, tone);
    } else if (e.type === "halftime") this.say("Half time", `${sim.teams[0].score} - ${sim.teams[1].score}`, 2.6);
    else if (e.type === "golden") this.say("Level at full time", "Next goal wins", 2.8);
    else if (e.type === "fulltime" && sim.abandoned >= 0) {
      const tone = this.duo || !sim.humans.length ? "" : sim.abandoned === sim.humans[0].team ? "bad" : "good";
      this.say("Match abandoned", `${sim.teams[sim.abandoned].name} have too few players left`, 6, tone);
    } else if (e.type === "fulltime" && sim.half === 3 && sim.teams[0].score === sim.teams[1].score) this.say("Full time", "Nobody could find a winner: it's a draw", 6);
    else if (e.type === "fulltime") this.say("Full time", `${sim.teams[0].score} - ${sim.teams[1].score}`, 6);
    else if (e.type === "offside") this.say("Offside", name(e.id), 1.8);
    else if (e.type === "foul") this.say(e.extra?.penalty ? "Penalty!" : "Foul", name(e.id), 1.8);
    else if (e.type === "card") this.say(e.s >= 2 ? "Red card" : "Yellow card", name(e.id), 2.2, "bad");
    else if (e.type === "cut") {
      const kind = e.extra?.kind;
      const who = sim.humans.findIndex((h) => h.team === e.extra?.team);
      const k = who >= 0 ? this.keysFor(who) : null;
      const touch = who >= 0 && this.device(who) === "touch";
      const label = this.duo && who >= 0 ? `Player ${who + 1}: ` : "";
      const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
      if (kind === "kickoff") {
        if (sim.clock < 1 && sim.half > 1 && sim.humans.length) {
          // The teams have swapped ends: say which way everybody is going now.
          const arrow = (team) => (sim.teams[team].dir > 0 ? "→" : "←");
          const detail = this.duo
            ? sim.humans.map((h, i) => `Player ${i + 1} ${arrow(h.team)}`).join("   ")
            : `You now attack ${arrow(sim.humans[0].team)}`;
          this.say(sim.half === 2 ? "Second half" : "Next goal wins", detail, 3.2);
        } else if (k && sim.clock < 1 && sim.half === 1) {
          // A phone held upright shows a thin strip of the pitch.
          const sideways = touch && typeof innerWidth === "number" && innerHeight > innerWidth * 1.2;
          const how = touch ? `tap ${k.pass}` : `press ${k.pass} to pass`;
          this.say("Kick-off", capital(`${label}${how}${sideways ? ". Turn the screen sideways to see more" : ""}`), sideways ? 4.5 : 3);
        }
      } else if (RESTART_NAMES[kind]) {
        let detail = k ? capital(`${label}aim, then ${k.pass}, ${k.shoot} or ${k.lob}`) : "";
        if (kind === "penalty") {
          // Whoever is facing it can send their keeper one way.
          const keeper = sim.humans.findIndex((h) => h.team !== e.extra.team);
          if (keeper >= 0) {
            const tip = `${this.duo ? `Player ${keeper + 1}: ` : ""}hold up or down to dive`;
            // Two people: one line each, the taker's first.
            detail = detail ? `${detail}\n${capital(tip)}` : capital(tip);
          }
        }
        this.say(RESTART_NAMES[kind], detail, kind === "penalty" ? 3 : 2);
      }
    }
  }

  /** Take the pause panel down without waiting for the next frame: there may not be one. */
  hidePause() {
    this.pause.hidden = true;
  }

  update(dt, paused) {
    const sim = this.sim;
    this.frame += 1;
    if (this.bannerLeft > 0 && !paused) {
      this.bannerLeft -= dt;
      if (this.bannerLeft <= 0) this.banner.hidden = true;
    }
    this.pause.hidden = !paused;

    const score = `${sim.teams[0].score} - ${sim.teams[1].score}`;
    if (score !== this.shown.score) this.score.textContent = this.shown.score = score;
    let clock;
    if (sim.half === 3) {
      // Counts down: if nobody scores before it runs out, the match is a draw.
      // Once it reaches zero, play only goes on until the attack in progress is over.
      const left = Math.ceil(sim.goldenLeft());
      clock = left > 0 ? `NEXT GOAL WINS ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "LAST ATTACK";
    }
    else {
      const minute = sim.minute();
      if (minute.extra) clock = `${minute.base}:00 +${minute.extra}`;
      else {
        const run = (sim.clock / sim.halfSeconds) * 45 + (sim.half - 1) * 45;
        clock = `${Math.floor(run)}:${String(Math.floor((run % 1) * 60)).padStart(2, "0")}`;
      }
    }
    if (clock !== this.shown.clock) this.clock.textContent = this.shown.clock = clock;

    const set = sim.set;
    for (let i = 0; i < this.panels.length; i += 1) {
      const panel = this.panels[i];
      const h = sim.humans[i];
      const p = h.id >= 0 ? sim.players[h.id] : null;
      if ((p ? p.id : -1) !== panel.id) {
        panel.id = p ? p.id : -1;
        panel.el.style.visibility = p ? "visible" : "hidden";
        if (p) {
          panel.name.textContent = p.info.name;
          panel.role.textContent = `${this.duo ? `P${i + 1} · ` : ""}${p.role} · ${p.info.number}`;
          panel.face.style.backgroundImage = p.info.photoUrl ? `url("${p.info.photoUrl}")` : "none";
          panel.face.textContent = p.info.photoUrl ? "" : p.info.number;
        }
      }
      if (p) {
        panel.stamina.style.transform = `scaleX(${Math.max(0.02, p.stamina).toFixed(3)})`;
        panel.stamina.className = p.stamina < 0.3 ? "low" : "";
      }

      // Power bar: a shot being charged in open play, or a set piece being wound up.
      const charge = h.charging ? Math.min(1, h.charge) : set && set.human === i && set.charging ? Math.min(1, set.power) : -1;
      const bar = this.duo ? panel.charge : this.power;
      if (charge >= 0 !== panel.charging) bar.hidden = !(panel.charging = charge >= 0);
      if (charge >= 0) bar.firstElementChild.style.transform = `scaleX(${charge.toFixed(3)})`;

      let mode = "defend";
      if (p) {
        if (sim.phase === "setpiece" && set && set.human === i) mode = "restart";
        else if (sim.phase === "setpiece" && set && set.kind === "penalty" && set.team !== h.team) mode = "dive";
        else if (sim.held === p.id) mode = "keeper";
        else if (sim.owner === p.id || (sim.owner < 0 && sim.control === p.team && sim.pass && sim.pass.to === p.id)) mode = "attack";
      }
      const device = this.device(i);
      if (mode !== panel.mode || device !== panel.device) {
        panel.mode = mode;
        panel.device = device;
        const html = hintsFor(mode, this.keysFor(i), this.duo).map(([key, label]) => `<span><kbd>${escapeHtml(key)}</kbd>${label}</span>`).join("");
        (this.duo ? panel.hints : this.hints).innerHTML = html;
        // The touch buttons belong to the first person, and say what they do right now.
        const labels = TOUCH_LABELS[mode] || TOUCH_LABELS.defend;
        if (i === 0) for (const button of this.touchButtons) button.textContent = labels[button.dataset.touchButton] || button.textContent;
      }
    }

    if (this.frame % 3 === 0) this.drawRadar();
  }

  drawRadar() {
    const sim = this.sim;
    const g = this.radarContext;
    const w = this.radar.width;
    const h = this.radar.height;
    const pad = 7;
    const sx = (w - pad * 2) / 105;
    const sz = (h - pad * 2) / 68;
    const X = (x) => pad + (x + 52.5) * sx;
    const Z = (z) => pad + (z + 34) * sz;
    g.clearRect(0, 0, w, h);
    g.fillStyle = "rgba(12, 40, 22, 0.72)";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,255,255,0.55)";
    g.lineWidth = 1;
    g.strokeRect(X(-52.5), Z(-34), 105 * sx, 68 * sz);
    g.beginPath();
    g.moveTo(X(0), Z(-34));
    g.lineTo(X(0), Z(34));
    g.moveTo(X(0) + 9.15 * sx, Z(0));
    g.arc(X(0), Z(0), 9.15 * sx, 0, Math.PI * 2);
    g.stroke();
    g.strokeRect(X(-52.5), Z(-20.16), 16.5 * sx, 40.32 * sz);
    g.strokeRect(X(36), Z(-20.16), 16.5 * sx, 40.32 * sz);
    for (const p of sim.players) {
      if (p.off) continue;
      const kit = sim.teams[p.team].kit;
      g.fillStyle = p.role === "G" ? kit.keeper.shirt : kit.shirt;
      g.beginPath();
      g.arc(X(p.x), Z(p.z), 3.1, 0, Math.PI * 2);
      g.fill();
      if (p.human >= 0) {
        g.strokeStyle = MARKERS[p.human % MARKERS.length];
        g.lineWidth = 1.6;
        g.beginPath();
        g.arc(X(p.x), Z(p.z), 5, 0, Math.PI * 2);
        g.stroke();
      } else {
        g.strokeStyle = "rgba(0,0,0,0.55)";
        g.lineWidth = 0.8;
        g.stroke();
      }
    }
    g.fillStyle = "#ffffff";
    g.beginPath();
    g.arc(X(sim.ball.x), Z(sim.ball.z), 2.2, 0, Math.PI * 2);
    g.fill();
  }

  destroy() {
    this.el.remove();
  }
}
