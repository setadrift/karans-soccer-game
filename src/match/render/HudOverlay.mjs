import { Container, Graphics, Text } from "pixi.js";
import { MATCH_CONFIG } from "../MatchConfig.mjs";

export class HudOverlay extends Container {
  constructor(state) {
    super();
    this.state = state;
    this.panel = new Graphics();
    this.scoreText = new Text({
      text: "",
      style: { fill: "#f8fafc", fontSize: 16, fontWeight: "900" },
    });
    this.eventText = new Text({
      text: "",
      style: { fill: "#cbd5e1", fontSize: 12, fontWeight: "700" },
    });
    this.statsText = new Text({
      text: "",
      style: { fill: "#94a3b8", fontSize: 11, fontWeight: "700" },
    });
    this.lowerThird = new Graphics();
    this.playerText = new Text({
      text: "",
      style: { fill: "#f8fafc", fontSize: 15, fontWeight: "900" },
    });
    this.playerMetaText = new Text({
      text: "",
      style: { fill: "#cbd5e1", fontSize: 11, fontWeight: "800" },
    });
    this.staminaTrack = new Graphics();
    this.staminaFill = new Graphics();
    this.lineupPanel = new Graphics();
    this.lineupTitle = new Text({
      text: "",
      style: { fill: "#facc15", fontSize: 22, fontWeight: "900", stroke: { color: "#020617", width: 4 } },
    });
    this.lineupText = new Text({
      text: "",
      style: { fill: "#f8fafc", fontSize: 12, fontWeight: "800", stroke: { color: "#020617", width: 3 } },
    });
    this.goalText = new Text({
      text: "GOAL",
      style: { fill: "#facc15", fontSize: 44, fontWeight: "900", stroke: { color: "#020617", width: 6 } },
    });
    this.goalText.anchor.set(0.5);
    this.lineupTitle.anchor.set(0.5);
    this.lineupText.anchor.set(0.5);
    this.addChild(
      this.panel,
      this.scoreText,
      this.eventText,
      this.statsText,
      this.lowerThird,
      this.playerText,
      this.playerMetaText,
      this.staminaTrack,
      this.staminaFill,
      this.lineupPanel,
      this.lineupTitle,
      this.lineupText,
      this.goalText,
    );
    this.panel.roundRect(14, 12, 310, 72, 8).fill({ color: "#020617", alpha: 0.68 }).stroke({
      color: "#facc15",
      width: 1,
      alpha: 0.55,
    });
    this.scoreText.position.set(28, 21);
    this.eventText.position.set(28, 45);
    this.statsText.position.set(28, 65);
    this.lowerThird.roundRect(14, MATCH_CONFIG.height - 82, 270, 60, 8).fill({ color: "#020617", alpha: 0.76 }).stroke({
      color: "#38bdf8",
      width: 1,
      alpha: 0.55,
    });
    this.playerText.position.set(30, MATCH_CONFIG.height - 70);
    this.playerMetaText.position.set(30, MATCH_CONFIG.height - 49);
    this.lineupPanel
      .roundRect(MATCH_CONFIG.width / 2 - 265, MATCH_CONFIG.height / 2 - 62, 530, 124, 8)
      .fill({ color: "#020617", alpha: 0.74 })
      .stroke({ color: "#facc15", width: 2, alpha: 0.75 });
    this.lineupTitle.position.set(MATCH_CONFIG.width / 2, MATCH_CONFIG.height / 2 - 24);
    this.lineupText.position.set(MATCH_CONFIG.width / 2, MATCH_CONFIG.height / 2 + 18);
    this.goalText.position.set(MATCH_CONFIG.width / 2, 96);
    this.goalText.visible = false;
  }

  update() {
    const minutes = Math.floor(this.state.time / 60);
    const seconds = String(Math.floor(this.state.time % 60)).padStart(2, "0");
    const totalPossession = this.state.stats.home.possessionTime + this.state.stats.away.possessionTime || 1;
    const homePossession = Math.round((this.state.stats.home.possessionTime / totalPossession) * 100);
    this.scoreText.text = `Home ${this.state.score.home} - ${this.state.score.away} Away   ${minutes}:${seconds}`;
    this.eventText.text = this.state.eventLog[0]?.label || `${this.state.controlledPlayer.name} on the ball`;
    this.statsText.text = `Shots ${this.state.stats.home.shots}-${this.state.stats.away.shots}  Pass ${this.state.stats.home.passesCompleted}-${this.state.stats.away.passesCompleted}  Tkl ${this.state.stats.home.tacklesWon}-${this.state.stats.away.tacklesWon}  Poss ${homePossession}%`;
    this.playerText.text = this.state.controlledPlayer.name;
    this.playerMetaText.text = `${this.state.controlledPlayer.role}  |  ${this.state.ball.controlState.replace("-", " ")}  |  rating ${this.state.controlledPlayer.grade}`;
    this.drawStaminaMeter();
    this.lineupTitle.text = "Starting XI";
    this.lineupText.text = this.state.lineupSummary;
    this.position.set(0, 0);
    this.eventText.style.fill = this.state.eventLog[0]?.tone === "goal" ? "#facc15" : "#cbd5e1";
    const showLineup = this.state.openingFlashTimer > 0;
    this.lineupPanel.visible = showLineup;
    this.lineupTitle.visible = showLineup;
    this.lineupText.visible = showLineup;
    this.lineupPanel.alpha = Math.min(1, this.state.openingFlashTimer);
    this.lineupTitle.alpha = this.lineupPanel.alpha;
    this.lineupText.alpha = this.lineupPanel.alpha;
    this.goalText.visible = this.state.goalFlash > 0;
    this.goalText.alpha = Math.min(1, this.state.goalFlash * 2);
    this.goalText.scale.set(1 + Math.max(0, this.state.goalFlash) * 0.25);
    this.visible = MATCH_CONFIG.width > 0;
  }

  drawStaminaMeter() {
    const stamina = Math.max(0, Math.min(1, this.state.controlledPlayer.stamina ?? 1));
    const x = 30;
    const y = MATCH_CONFIG.height - 34;
    const width = 228;
    const height = 6;
    const color = stamina > 0.45 ? "#22c55e" : stamina > 0.18 ? "#facc15" : "#ef4444";
    this.staminaTrack.clear().roundRect(x, y, width, height, 4).fill({ color: "#0f172a", alpha: 0.9 }).stroke({
      color: "#475569",
      width: 1,
      alpha: 0.8,
    });
    this.staminaFill.clear().roundRect(x, y, Math.max(4, width * stamina), height, 4).fill({
      color,
      alpha: 0.95,
    });
  }
}
