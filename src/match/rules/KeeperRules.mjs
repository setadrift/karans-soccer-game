import { MATCH_CONFIG } from "../MatchConfig.mjs";

export class KeeperRules {
  constructor(state, options = {}) {
    this.state = state;
    this.onSave = options.onSave || (() => {});
  }

  update(dt = 1 / 60) {
    this.updateHeldKeepers(dt);
    for (const keeper of this.state.players.filter((unit) => unit.isKeeper)) {
      const distance = Math.hypot(keeper.x - this.state.ball.x, keeper.y - this.state.ball.y);
      if (distance < 26 && this.state.possession.side !== keeper.side) {
        this.handleKeeperTouch(keeper);
      }
    }
  }

  updateHeldKeepers(dt) {
    if (this.state.ball.controlState !== "keeper-held" || !this.state.possession.ownerId) return;
    const keeper = this.state.players.find((unit) => unit.id === this.state.possession.ownerId && unit.isKeeper);
    if (!keeper) return;

    this.state.ball.keeperHoldTimer = Math.max(0, (this.state.ball.keeperHoldTimer || 0) - dt);
    this.state.ball.x = keeper.x + keeper.facing * 16;
    this.state.ball.y = keeper.y - 6;
    this.state.ball.vx = 0;
    this.state.ball.vy = 0;
    keeper.action = "save";
    if (this.state.ball.keeperHoldTimer > 0) return;

    const clearDirection = keeper.side === "home" ? 1 : -1;
    for (const player of this.state.players) player.hasPossession = false;
    keeper.hasPossession = false;
    this.state.possession.ownerId = null;
    this.state.possession.side = null;
    this.state.possession.looseTimer = 0.18;
    this.state.ball.controlState = "save-rebound";
    this.state.ball.controlTimer = 0;
    this.state.ball.keeperHoldTimer = 0;
    this.state.ball.x = keeper.x + clearDirection * 34;
    this.state.ball.y = keeper.y;
    this.state.ball.vx = clearDirection * MATCH_CONFIG.controls.keeperDistributionPower;
    this.state.ball.vy = 0;
    this.state.addEvent(`${keeper.name} rolls it out`, "defense");
    this.onSave(keeper);
  }

  handleKeeperTouch(keeper) {
    if (keeper.action !== "save") {
      this.state.stats[keeper.side].saves += 1;
    }
    keeper.action = "save";
    keeper.actionTimer = 0.45;

    const ballSpeed = Math.hypot(this.state.ball.vx, this.state.ball.vy);
    const canCatch = ballSpeed <= MATCH_CONFIG.controls.keeperCatchSpeed || this.state.ball.controlState === "pass-travel";
    if (canCatch) {
      for (const player of this.state.players) player.hasPossession = player === keeper;
      this.state.possession.ownerId = keeper.id;
      this.state.possession.side = keeper.side;
      this.state.possession.lastOwnerId = keeper.id;
      this.state.possession.looseTimer = 0;
      this.state.possession.intendedReceiverId = null;
      this.state.possession.passTarget = null;
      this.state.ball.controlState = "keeper-held";
      this.state.ball.controlTimer = 0;
      this.state.ball.keeperHoldTimer = MATCH_CONFIG.controls.keeperHoldDuration;
      this.state.ball.touchQuality = 1;
      this.state.ball.shotTarget = null;
      this.state.ball.spin = 0;
      this.state.ball.x = keeper.x + keeper.facing * 16;
      this.state.ball.y = keeper.y - 6;
      this.state.ball.vx = 0;
      this.state.ball.vy = 0;
      this.state.addEvent(`${keeper.name} catches`, "defense");
      this.onSave(keeper);
      return;
    }

    this.state.addEvent(`${keeper.name} saves`, "defense");
    this.state.possession.ownerId = null;
    this.state.possession.side = null;
    this.state.possession.looseTimer = 0.16;
    this.state.ball.controlState = "save-rebound";
    this.state.ball.controlTimer = 0;
    this.state.ball.keeperHoldTimer = 0;
    this.state.ball.touchQuality = 0.62;
    const clearDirection = keeper.side === "home" ? 1 : -1;
    this.state.ball.x = keeper.x + clearDirection * 32;
    this.state.ball.y = keeper.y;
    this.state.ball.vx = clearDirection * 250;
    this.state.ball.vy = (this.state.ball.y - keeper.y) * 4;
    this.onSave(keeper);
  }
}
