// The on-screen display: score and clock, who you are controlling, the shot power bar, the radar,
// the key hints and the big messages (GOAL!, half time, offside...).

const escapeHtml = (value) =>
  String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const RESTART_NAMES = { corner: "Corner", goalkick: "Goal kick", penalty: "Penalty", freekick: "Free kick" };

const HINTS = {
  attack: [["J", "Pass"], ["K", "Shoot (hold)"], ["L", "Lob / cross"], ["I", "Through ball"], ["Shift", "Sprint"]],
  defend: [["J", "Switch player"], ["K", "Tackle"], ["L", "Slide"], ["I", "Keeper out"], ["Shift", "Sprint"]],
  keeper: [["J", "Throw"], ["K", "Kick long"]],
  restart: [["J", "Pass"], ["K", "Shoot / long"], ["L", "Cross"]],
};

export class Hud {
  constructor(root, sim, { onResume, onQuit, onSound, muted = false } = {}) {
    this.sim = sim;
    this.el = document.createElement("div");
    this.el.className = "m3d-hud";
    const [home, away] = sim.teams;
    this.el.innerHTML = `
      <div class="m3d-score" aria-live="polite">
        <span class="m3d-team"><i style="background:${home.kit.shirt}"></i>${escapeHtml(home.short)}</span>
        <b data-score>0 - 0</b>
        <span class="m3d-team">${escapeHtml(away.short)}<i style="background:${away.kit.shirt}"></i></span>
        <span class="m3d-clock" data-clock>0:00</span>
      </div>
      <div class="m3d-banner" data-banner hidden><strong></strong><span></span></div>
      <div class="m3d-replay" data-replay hidden><b>REPLAY</b><span>Press <kbd>J</kbd> to skip</span></div>
      <div class="m3d-player" data-player>
        <div class="m3d-face" data-face></div>
        <div class="m3d-player-text">
          <strong data-name></strong>
          <span data-role></span>
          <div class="m3d-stamina"><i data-stamina></i></div>
        </div>
      </div>
      <div class="m3d-power" data-power hidden><i></i></div>
      <canvas class="m3d-radar" data-radar width="176" height="116" aria-hidden="true"></canvas>
      <div class="m3d-hints" data-hints></div>
      <div class="m3d-pause" data-pause hidden>
        <div class="m3d-pause-panel">
          <h2>Paused</h2>
          <div class="m3d-keys">
            <span><kbd>W A S D</kbd> or arrows: run</span><span><kbd>Shift</kbd> sprint</span>
            <span><kbd>J</kbd> pass / switch player</span><span><kbd>K</kbd> or <kbd>Space</kbd> shoot (hold) / tackle</span>
            <span><kbd>L</kbd> lob or cross / slide</span><span><kbd>I</kbd> through ball / keeper out</span>
          </div>
          <button class="primary-btn" type="button" data-resume>Resume</button>
          <button class="secondary-btn" type="button" data-sound></button>
          <button class="secondary-btn" type="button" data-quit>Quit match</button>
        </div>
      </div>`;
    root.appendChild(this.el);
    const q = (name) => this.el.querySelector(`[data-${name}]`);
    this.score = q("score");
    this.clock = q("clock");
    this.banner = q("banner");
    this.player = q("player");
    this.face = q("face");
    this.name = q("name");
    this.role = q("role");
    this.stamina = q("stamina");
    this.power = q("power");
    this.radar = q("radar");
    this.hints = q("hints");
    this.pause = q("pause");
    this.replayTag = q("replay");
    this.soundButton = q("sound");
    q("resume").addEventListener("click", () => onResume && onResume());
    q("quit").addEventListener("click", () => onQuit && onQuit());
    this.soundButton.addEventListener("click", () => onSound && onSound());
    this.setMuted(muted);
    this.bannerLeft = 0;
    this.shown = { score: "", clock: "", id: -2, hints: "", power: false };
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

  /** While a goal is being shown again, everything about controlling a player is put away. */
  setReplay(on) {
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
      this.say("GOAL!", `${name(g.id)}${g.own ? " (own goal)" : ""} ${minute}`, 3.6, g.team === 0 ? "good" : "bad");
    } else if (e.type === "halftime") this.say("Half time", `${sim.teams[0].score} - ${sim.teams[1].score}`, 2.6);
    else if (e.type === "golden") this.say("Level at full time", "Next goal wins", 2.8);
    else if (e.type === "fulltime") this.say("Full time", `${sim.teams[0].score} - ${sim.teams[1].score}`, 6);
    else if (e.type === "offside") this.say("Offside", name(e.id), 1.8);
    else if (e.type === "foul") this.say(e.extra?.penalty ? "Penalty!" : "Foul", name(e.id), 1.8);
    else if (e.type === "card") this.say(e.s >= 2 ? "Red card" : "Yellow card", name(e.id), 2.2, "bad");
    else if (e.type === "cut") {
      const kind = e.extra?.kind;
      const human = sim.humans.some((h) => h.team === e.extra?.team);
      if (kind === "kickoff") {
        if (human && sim.clock < 1 && sim.half === 1) this.say("Kick-off", "Press J to pass", 3);
      } else if (RESTART_NAMES[kind]) this.say(RESTART_NAMES[kind], human ? "Aim with the arrows, then J, K or L" : "", 2);
    }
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
    if (sim.half === 3) clock = "NEXT GOAL WINS";
    else {
      const minute = sim.minute();
      if (minute.extra) clock = `${minute.base}:00 +${minute.extra}`;
      else {
        const run = (sim.clock / sim.halfSeconds) * 45 + (sim.half - 1) * 45;
        clock = `${Math.floor(run)}:${String(Math.floor((run % 1) * 60)).padStart(2, "0")}`;
      }
    }
    if (clock !== this.shown.clock) this.clock.textContent = this.shown.clock = clock;

    const h = sim.humans[0];
    const p = h && h.id >= 0 ? sim.players[h.id] : null;
    if ((p ? p.id : -1) !== this.shown.id) {
      this.shown.id = p ? p.id : -1;
      this.player.style.visibility = p ? "visible" : "hidden";
      if (p) {
        this.name.textContent = p.info.name;
        this.role.textContent = `${p.role} · ${p.info.number}`;
        this.face.style.backgroundImage = p.info.photoUrl ? `url("${p.info.photoUrl}")` : "none";
        this.face.textContent = p.info.photoUrl ? "" : p.info.number;
      }
    }
    if (p) {
      this.stamina.style.transform = `scaleX(${Math.max(0.02, p.stamina).toFixed(3)})`;
      this.stamina.className = p.stamina < 0.3 ? "low" : "";
    }

    // Power bar: a shot being charged in open play, or a set piece being wound up.
    const set = sim.set;
    const charge = h && h.charging ? Math.min(1, h.charge) : set && set.human !== null && set.charging ? Math.min(1, set.power) : -1;
    if (charge >= 0 !== this.shown.power) this.power.hidden = !(this.shown.power = charge >= 0);
    if (charge >= 0) this.power.firstElementChild.style.transform = `scaleX(${charge.toFixed(3)})`;

    let mode = "defend";
    if (p) {
      if (sim.phase === "setpiece" && set && set.human !== null) mode = "restart";
      else if (sim.held === p.id) mode = "keeper";
      else if (sim.owner === p.id || (sim.owner < 0 && sim.control === p.team && sim.pass && sim.pass.to === p.id)) mode = "attack";
    }
    if (mode !== this.shown.hints) {
      this.shown.hints = mode;
      this.hints.innerHTML = HINTS[mode].map(([key, label]) => `<span><kbd>${key}</kbd>${label}</span>`).join("");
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
        g.strokeStyle = "#ffe14a";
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
