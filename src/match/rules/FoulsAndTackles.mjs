import { MATCH_CONFIG } from "../MatchConfig.mjs";

export class FoulsAndTackles {
  constructor(state, possessionRules) {
    this.state = state;
    this.possessionRules = possessionRules;
  }

  tryTackle(tackler, direction = null) {
    const owner = this.state.players.find((unit) => unit.id === this.state.possession.ownerId);
    if (!owner || owner.side === tackler.side || tackler.tackleCooldown > 0) return "none";
    tackler.tackleCooldown = 0.65;
    tackler.action = "tackle";
    tackler.actionTimer = 0.42;
    this.countTackleAttempt(tackler.side);
    const distance = Math.hypot(owner.x - tackler.x, owner.y - tackler.y);
    const aim = this.tackleAim(tackler, direction);
    const cone = this.tackleCone(owner, tackler, aim, distance);
    tackler.lastTackle = { aim, coneDot: cone.dot, inCone: cone.inCone, targetId: owner.id };
    if (distance > MATCH_CONFIG.controls.tackleRange || !cone.inCone) {
      this.setRecovery(tackler, cone.inCone ? MATCH_CONFIG.controls.tackleRecoveryDuration : MATCH_CONFIG.controls.badTackleRecoveryDuration);
      return "miss";
    }
    const { chance, shielded } = this.tackleChance(owner, tackler, distance);
    if (shielded && chance <= 0.5) {
      this.setRecovery(tackler);
      this.state.addEvent(`${owner.name} shields it`, "neutral");
      return "shielded";
    }
    if (chance > 0.5) {
      this.countTackleWon(tackler.side);
      this.possessionRules.setOwner(tackler);
      this.state.addEvent(`${tackler.name} wins it`, "defense");
      return "steal";
    }
    this.countTackleWon(tackler.side);
    this.possessionRules.clear(0.2);
    this.state.ball.vx = (owner.x - tackler.x) * 4;
    this.state.ball.vy = (owner.y - tackler.y) * 4;
    this.state.addEvent("Ball knocked loose", "neutral");
    return "loose";
  }

  tackleAim(tackler, direction = null) {
    const x = Number(direction?.x || 0);
    const y = Number(direction?.y || 0);
    const length = Math.hypot(x, y);
    if (length > 0.01) return { x: x / length, y: y / length };
    return { x: tackler.facing < 0 ? -1 : 1, y: 0 };
  }

  tackleCone(owner, tackler, aim, distance) {
    if (distance <= 0.01) {
      return { dot: 1, inCone: true };
    }
    const targetX = (owner.x - tackler.x) / distance;
    const targetY = (owner.y - tackler.y) / distance;
    const dot = targetX * aim.x + targetY * aim.y;
    return {
      dot,
      inCone: dot >= MATCH_CONFIG.controls.tackleConeDot,
    };
  }

  setRecovery(tackler, duration = MATCH_CONFIG.controls.tackleRecoveryDuration) {
    tackler.action = "stumble";
    tackler.actionTimer = duration;
    tackler.recoveryTimer = duration;
    tackler.vx *= MATCH_CONFIG.controls.tackleRecoverySpeedScale;
    tackler.vy *= MATCH_CONFIG.controls.tackleRecoverySpeedScale;
  }

  tackleChance(owner, tackler, distance) {
    const facing = owner.facing < 0 ? -1 : 1;
    const approachX = (tackler.x - owner.x) / Math.max(distance, 1);
    const approachDot = facing * approachX;
    const shielded = approachDot < -MATCH_CONFIG.controls.shieldAngleThreshold;
    const exposed = approachDot > MATCH_CONFIG.controls.shieldAngleThreshold;
    const angleModifier = exposed
      ? MATCH_CONFIG.controls.frontTackleBonus
      : shielded
        ? -MATCH_CONFIG.controls.shieldTacklePenalty
        : 0;
    const tackleDot = tackler.lastTackle?.coneDot ?? 1;
    const coneModifier = Math.max(0, tackleDot - MATCH_CONFIG.controls.tackleConeDot) * MATCH_CONFIG.controls.tackleConeBonus;
    return {
      chance: 0.42 + tackler.defense * 0.04 - owner.dribble * 0.025 + angleModifier + coneModifier,
      shielded,
      exposed,
    };
  }

  countTackleAttempt(side) {
    const stats = this.state.stats[side];
    if (!stats) return;
    stats.tackleAttempts = (stats.tackleAttempts || 0) + 1;
  }

  countTackleWon(side) {
    const stats = this.state.stats[side];
    if (!stats) return;
    stats.tacklesWon = (stats.tacklesWon || 0) + 1;
    stats.tackles = stats.tacklesWon;
  }
}
