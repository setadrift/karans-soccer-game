import { Container, Graphics, Sprite } from "pixi.js";
import { MATCH_CONFIG } from "../MatchConfig.mjs";

export function actionUiAssetPlan() {
  return {
    src: "assets/ui/action-icons.png",
    width: 48,
    height: 16,
    alpha: 0.72,
    offsetX: 18,
    offsetY: -28,
  };
}

export function tackleFeedbackMeta(unit) {
  const timer = unit?.action === "tackle" ? unit.actionTimer || 0 : unit?.recoveryTimer || 0;
  const active =
    Boolean(unit?.lastTackle) &&
    ((unit.action === "tackle" && timer > 0) || (unit.recoveryTimer || 0) > 0);
  if (!active) return null;

  const aim = unit.lastTackle?.aim || { x: unit.facing < 0 ? -1 : 1, y: 0 };
  const length = Math.hypot(aim.x, aim.y) || 1;
  const alpha = Math.max(0.18, Math.min(1, timer / 0.42));
  return {
    x: unit.x,
    y: unit.y,
    aim: { x: aim.x / length, y: aim.y / length },
    range: MATCH_CONFIG.controls.tackleRange,
    alpha,
    success: unit.lastTackle?.inCone !== false,
  };
}

export class ActionFeedback extends Container {
  constructor(state) {
    super();
    this.state = state;
    this.passGraphic = new Graphics();
    this.shotGraphic = new Graphics();
    this.chargeGraphic = new Graphics();
    this.tackleGraphic = new Graphics();
    this.actionIconStrip = this.createActionIconStrip();
    this.addChild(this.passGraphic, this.shotGraphic, this.chargeGraphic, this.tackleGraphic);
    if (this.actionIconStrip) this.addChild(this.actionIconStrip);
  }

  createActionIconStrip() {
    try {
      const plan = actionUiAssetPlan();
      const sprite = Sprite.from(plan.src);
      sprite.width = plan.width;
      sprite.height = plan.height;
      sprite.alpha = plan.alpha;
      sprite.anchor.set(0.5);
      sprite.visible = false;
      return sprite;
    } catch (error) {
      return null;
    }
  }

  placeActionIcon(x, y) {
    if (!this.actionIconStrip) return;
    const plan = actionUiAssetPlan();
    this.actionIconStrip.position.set(x + plan.offsetX, y + plan.offsetY);
    this.actionIconStrip.visible = true;
  }

  update() {
    this.passGraphic.clear();
    this.shotGraphic.clear();
    this.chargeGraphic.clear();
    this.tackleGraphic.clear();
    if (this.actionIconStrip) this.actionIconStrip.visible = false;

    const passTarget = this.state.possession.passTarget;
    if (passTarget && this.state.ball.controlState === "pass-travel") {
      const alpha = Math.max(0.25, 1 - this.state.ball.controlTimer * 1.8);
      this.passGraphic
        .moveTo(this.state.ball.x, this.state.ball.y)
        .lineTo(passTarget.x, passTarget.y)
        .stroke({ color: "#38bdf8", width: 2, alpha: alpha * 0.65 });
      this.passGraphic.circle(passTarget.x, passTarget.y, 18).stroke({ color: "#38bdf8", width: 3, alpha });
      this.passGraphic.circle(passTarget.x, passTarget.y, 4).fill({ color: "#38bdf8", alpha });
      this.placeActionIcon(passTarget.x, passTarget.y);
    }

    const shotTarget = this.state.ball.shotTarget;
    if (shotTarget && this.state.ball.controlState === "shot-travel") {
      const alpha = Math.max(0.28, 1 - this.state.ball.controlTimer * 1.3);
      this.shotGraphic
        .moveTo(this.state.ball.x, this.state.ball.y)
        .lineTo(shotTarget.x, shotTarget.y)
        .stroke({ color: "#fb923c", width: 2, alpha: alpha * 0.55 });
      this.shotGraphic.circle(shotTarget.x, shotTarget.y, 22).stroke({ color: "#fb923c", width: 3, alpha });
      this.shotGraphic.moveTo(shotTarget.x - 9, shotTarget.y).lineTo(shotTarget.x + 9, shotTarget.y).stroke({
        color: "#fed7aa",
        width: 2,
        alpha,
      });
      this.shotGraphic.moveTo(shotTarget.x, shotTarget.y - 9).lineTo(shotTarget.x, shotTarget.y + 9).stroke({
        color: "#fed7aa",
        width: 2,
        alpha,
      });
      this.placeActionIcon(shotTarget.x, shotTarget.y);
    }

    const player = this.state.controlledPlayer;
    if (player?.shotCharging) {
      const ratio = Math.max(0, Math.min(1, player.shotChargeTimer / MATCH_CONFIG.controls.maxShotCharge));
      const radius = 24;
      const start = -Math.PI / 2;
      const end = start + Math.PI * 2 * ratio;
      this.chargeGraphic.circle(player.x, player.y + 18, radius).stroke({
        color: "#0f172a",
        width: 6,
        alpha: 0.55,
      });
      this.chargeGraphic.arc(player.x, player.y + 18, radius, start, end).stroke({
        color: ratio > 0.72 ? "#facc15" : "#fb923c",
        width: 5,
        alpha: 0.95,
      });
      this.chargeGraphic.circle(player.x, player.y + 18, 3 + ratio * 4).fill({
        color: "#fed7aa",
        alpha: 0.95,
      });
    }

    for (const unit of this.state.players) {
      const meta = tackleFeedbackMeta(unit);
      if (!meta) continue;
      this.drawTackleFeedback(meta);
      this.placeActionIcon(meta.x + meta.aim.x * 28, meta.y + meta.aim.y * 28);
    }
  }

  drawTackleFeedback(meta) {
    const angle = Math.atan2(meta.aim.y, meta.aim.x);
    const halfAngle = 0.55;
    const start = angle - halfAngle;
    const end = angle + halfAngle;
    const edgeA = { x: meta.x + Math.cos(start) * meta.range, y: meta.y + Math.sin(start) * meta.range };
    const edgeB = { x: meta.x + Math.cos(end) * meta.range, y: meta.y + Math.sin(end) * meta.range };
    const fill = meta.success ? "#22c55e" : "#fb923c";
    const stroke = meta.success ? "#bbf7d0" : "#fed7aa";

    this.tackleGraphic
      .moveTo(meta.x, meta.y)
      .lineTo(edgeA.x, edgeA.y)
      .arc(meta.x, meta.y, meta.range, start, end)
      .lineTo(meta.x, meta.y)
      .fill({ color: fill, alpha: meta.alpha * 0.16 })
      .stroke({ color: stroke, width: 2, alpha: meta.alpha * 0.85 });
    this.tackleGraphic
      .moveTo(meta.x, meta.y)
      .lineTo(meta.x + meta.aim.x * meta.range, meta.y + meta.aim.y * meta.range)
      .stroke({ color: stroke, width: 3, alpha: meta.alpha });
  }
}
