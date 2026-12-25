import { Container, Graphics, Sprite } from "pixi.js";

export function ballTravelMeta(ball, speed = Math.hypot(ball?.vx || 0, ball?.vy || 0)) {
  const controlState = ball?.controlState || "loose";
  const travelling = ["shot-travel", "pass-travel", "save-rebound"].includes(controlState);
  const controlled = ["close-dribble", "sprint-dribble", "controlled", "keeper-held"].includes(controlState);
  const color =
    controlState === "shot-travel"
      ? "#fb923c"
      : controlState === "pass-travel"
        ? "#38bdf8"
        : controlState === "save-rebound"
          ? "#facc15"
          : controlled
            ? "#86efac"
            : "#f8fafc";
  return {
    travelling,
    controlled,
    trailActive: travelling && speed >= 120,
    maxTrailPoints: controlState === "shot-travel" ? 9 : 6,
    color,
    spinStep: speed / 900 + (ball?.spin || 0) * 0.08,
  };
}

export class BallSprite extends Container {
  constructor(ball) {
    super();
    this.ball = ball;
    this.trailPoints = [];
    this.trail = new Graphics();
    this.shadow = new Graphics();
    this.stateRing = new Graphics();
    this.graphic = new Graphics();
    this.assetSprite = this.createAssetSprite();
    this.addChild(this.trail, this.shadow, this.stateRing, this.graphic);
    if (this.assetSprite) this.addChild(this.assetSprite);
  }

  createAssetSprite() {
    try {
      const sprite = Sprite.from("assets/sprites/ball.png");
      sprite.anchor.set(0.5);
      sprite.width = 18;
      sprite.height = 18;
      return sprite;
    } catch (error) {
      return null;
    }
  }

  redraw() {
    const meta = ballTravelMeta(this.ball);
    this.shadow.clear().ellipse(2, 7, 8, 4).fill({ color: "#020617", alpha: 0.25 });
    this.stateRing.clear();
    if (this.ball.controlState !== "loose") {
      this.stateRing.circle(0, 0, 12).stroke({ color: meta.color, width: 2, alpha: 0.58 });
    }
    this.graphic.clear().circle(0, 0, 8).fill("#f8fafc").stroke({ color: "#111827", width: 2 });
    this.graphic.moveTo(-5, -1).lineTo(5, 3).stroke({ color: "#111827", width: 1.5, alpha: 0.7 });
    this.graphic.moveTo(1, -6).lineTo(-2, 6).stroke({ color: "#111827", width: 1.5, alpha: 0.7 });
    this.graphic.visible = !this.assetSprite;
  }

  update() {
    this.position.set(this.ball.x, this.ball.y);
    const speed = Math.hypot(this.ball.vx, this.ball.vy);
    const meta = ballTravelMeta(this.ball, speed);
    this.graphic.rotation += meta.spinStep;
    if (this.assetSprite) this.assetSprite.rotation += meta.spinStep;
    this.updateTrail(speed);
    this.redraw();
  }

  updateTrail(speed) {
    const meta = ballTravelMeta(this.ball, speed);
    if (!meta.trailActive) {
      this.trailPoints.length = 0;
      this.trail.clear();
      return;
    }

    this.trailPoints.unshift({ x: this.ball.x, y: this.ball.y });
    this.trailPoints.length = Math.min(this.trailPoints.length, meta.maxTrailPoints);
    this.trail.clear();
    for (let index = 1; index < this.trailPoints.length; index += 1) {
      const current = this.trailPoints[index - 1];
      const previous = this.trailPoints[index];
      const alpha = Math.max(0, 0.42 - index * 0.045);
      const width = Math.max(1, 7 - index * 0.65);
      this.trail
        .moveTo(previous.x - this.ball.x, previous.y - this.ball.y)
        .lineTo(current.x - this.ball.x, current.y - this.ball.y)
        .stroke({ color: meta.color, width, alpha });
    }
  }
}
