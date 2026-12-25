import { Container, Graphics } from "pixi.js";
import { MATCH_CONFIG } from "../MatchConfig.mjs";

export class PhysicsDebugOverlay extends Container {
  constructor(state) {
    super();
    this.state = state;
    this.graphics = new Graphics();
    this.addChild(this.graphics);
    this.visible = false;
  }

  update() {
    this.visible = Boolean(this.state.debugPhysics);
    this.graphics.clear();
    if (!this.visible) return;

    const ppm = MATCH_CONFIG.physics.pixelsPerMeter;
    const playerRadius = MATCH_CONFIG.physics.playerRadius * ppm;
    const ballRadius = MATCH_CONFIG.physics.ballRadius * ppm;
    const halfW = MATCH_CONFIG.pitch.width / 2;
    const goalHalf = MATCH_CONFIG.pitch.goalWidth / 2;
    const sensorDepth = 0.28 * ppm;

    this.graphics.rect(-halfW - sensorDepth * 1.45, -goalHalf, sensorDepth * 2, goalHalf * 2).stroke({
      color: "#38bdf8",
      width: 2,
      alpha: 0.55,
    });
    this.graphics.rect(halfW - sensorDepth * 0.55, -goalHalf, sensorDepth * 2, goalHalf * 2).stroke({
      color: "#38bdf8",
      width: 2,
      alpha: 0.55,
    });

    for (const x of [-halfW, halfW]) {
      for (const y of [-goalHalf, goalHalf]) {
        this.graphics.circle(x, y, MATCH_CONFIG.physics.postHitRadiusPx).stroke({
          color: "#facc15",
          width: 2,
          alpha: 0.75,
        });
      }
    }

    for (const unit of this.state.players) {
      this.graphics.circle(unit.x, unit.y, playerRadius).stroke({
        color: unit.side === "home" ? "#60a5fa" : "#f87171",
        width: 1.5,
        alpha: unit.isControlled ? 0.95 : 0.48,
      });
    }

    this.graphics.circle(this.state.ball.x, this.state.ball.y, ballRadius).stroke({
      color: "#f8fafc",
      width: 2,
      alpha: 0.9,
    });
  }
}
