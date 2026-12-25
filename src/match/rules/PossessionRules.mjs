import { MATCH_CONFIG } from "../MatchConfig.mjs";

function dribbleProfile(owner, speed) {
  const sprinting = speed > 330;
  const control = Math.max(0, Math.min(1, (owner.dribble || 4) / 10));
  const risk = sprinting ? 1 - control : Math.max(0, 0.55 - control) * 0.35;
  const baseDistance = sprinting ? MATCH_CONFIG.controls.sprintDribbleDistance : MATCH_CONFIG.controls.dribbleDistance;
  const distance = baseDistance + risk * MATCH_CONFIG.controls.lowControlDribblePenalty;
  return {
    distance,
    touchQuality: Math.max(0.45, Math.min(1, 1 - risk * 0.42)),
    controlState: sprinting ? "sprint-dribble" : speed > 24 ? "close-dribble" : "controlled",
  };
}

function firstTouchQuality(state, unit, distance, radius) {
  const ballSpeed = Math.hypot(state.ball.vx, state.ball.vy);
  const control = (unit.dribble || 4) * MATCH_CONFIG.controls.firstTouchControlScale + (unit.speed || 4) * 0.018;
  const pressure = Math.max(0, distance / Math.max(radius, 1));
  const pacePenalty = Math.min(MATCH_CONFIG.controls.firstTouchPacePenalty, ballSpeed / 1800);
  const facingX = unit.facing < 0 ? -1 : 1;
  const incomingLength = ballSpeed || 1;
  const incomingX = ballSpeed ? -state.ball.vx / incomingLength : facingX;
  const anglePenalty = Math.max(0, 1 - facingX * incomingX) * MATCH_CONFIG.controls.firstTouchAnglePenalty;
  const passBonus = unit.id === state.possession.intendedReceiverId ? 0.12 : 0;
  return Math.max(
    0.3,
    Math.min(
      1,
      MATCH_CONFIG.controls.firstTouchBase +
        control +
        passBonus -
        pressure * MATCH_CONFIG.controls.firstTouchDistancePenalty -
        pacePenalty -
        anglePenalty,
    ),
  );
}

export class PossessionRules {
  constructor(state) {
    this.state = state;
  }

  update(dt = 1 / 60) {
    const { state } = this;
    if (state.possession.looseTimer > 0) {
      state.possession.looseTimer = Math.max(0, state.possession.looseTimer - dt);
    }
    if (state.possession.ownerId) {
      const owner = state.players.find((unit) => unit.id === state.possession.ownerId);
      if (!owner) return;
      if (owner.isKeeper && state.ball.controlState === "keeper-held") {
        state.ball.controlTimer += dt;
        state.ball.x = owner.x + owner.facing * 16;
        state.ball.y = owner.y - 6;
        state.ball.vx = 0;
        state.ball.vy = 0;
        state.ball.touchQuality = 1;
        return;
      }
      const speed = Math.hypot(owner.vx, owner.vy);
      const profile = dribbleProfile(owner, speed);
      state.ball.controlState = profile.controlState;
      state.ball.controlTimer += dt;
      state.ball.touchQuality = profile.touchQuality;
      state.ball.x = owner.x + owner.facing * profile.distance;
      state.ball.y = owner.y + Math.sin(state.time * 10) * (profile.controlState === "sprint-dribble" ? 5 : 3);
      state.ball.vx = owner.vx;
      state.ball.vy = owner.vy;
      return;
    }

    if (state.possession.looseTimer > 0) return;

    const candidate = state.players
      .filter((unit) => !unit.isKeeper || Math.abs(state.ball.x - unit.x) < 120)
      .map((unit) => ({ unit, distance: Math.hypot(unit.x - state.ball.x, unit.y - state.ball.y) }))
      .map((entry) => {
        const radius =
          entry.unit.id === state.possession.intendedReceiverId
            ? MATCH_CONFIG.controls.receiverRadius
            : entry.unit.isControlled
              ? MATCH_CONFIG.controls.controlledTouchRadius
              : MATCH_CONFIG.controls.possessionRadius;
        return {
          ...entry,
          radius,
          touchQuality: firstTouchQuality(state, entry.unit, entry.distance, radius),
        };
      })
      .filter((entry) => entry.distance < entry.radius)
      .sort((a, b) => {
        if (a.unit.id === state.possession.intendedReceiverId) return -1;
        if (b.unit.id === state.possession.intendedReceiverId) return 1;
        return a.distance - b.distance;
      })[0];

    if (!candidate) return;
    const mustReceive = candidate.unit.id === state.possession.intendedReceiverId;
    if (!mustReceive && candidate.touchQuality < MATCH_CONFIG.controls.firstTouchBadThreshold) {
      this.heavyTouch(candidate.unit, candidate.touchQuality);
      return;
    }
    this.setOwner(candidate.unit, { touchQuality: candidate.touchQuality });
  }

  setOwner(unit, options = {}) {
    const completedPass =
      this.state.possession.intendedReceiverId === unit.id &&
      this.state.possession.lastOwnerId &&
      this.state.possession.lastOwnerId !== unit.id;
    for (const player of this.state.players) player.hasPossession = player === unit;
    this.state.possession.ownerId = unit.id;
    this.state.possession.side = unit.side;
    this.state.possession.lastOwnerId = unit.id;
    this.state.possession.intendedReceiverId = null;
    this.state.possession.passTarget = null;
    if (completedPass && this.state.stats[unit.side]) {
      this.state.stats[unit.side].passesCompleted += 1;
      this.state.stats[unit.side].passes = this.state.stats[unit.side].passesCompleted;
    }
    this.state.ball.controlState = "controlled";
    this.state.ball.controlTimer = 0;
    this.state.ball.touchQuality = options.touchQuality ?? this.state.ball.touchQuality ?? 1;
    this.state.ball.keeperHoldTimer = 0;
    this.state.ball.spin = 0;
    this.state.ball.shotQuality = 1;
    this.state.ball.shotTarget = null;
    unit.hasPossession = true;
  }

  heavyTouch(unit, touchQuality) {
    const awayX = this.state.ball.x - unit.x;
    const awayY = this.state.ball.y - unit.y;
    const length = Math.hypot(awayX, awayY) || 1;
    for (const player of this.state.players) player.hasPossession = false;
    this.state.possession.ownerId = null;
    this.state.possession.side = null;
    this.state.possession.looseTimer = MATCH_CONFIG.controls.heavyTouchLooseTimer;
    this.state.ball.controlState = "loose";
    this.state.ball.controlTimer = 0;
    this.state.ball.touchQuality = touchQuality;
    this.state.ball.vx = (awayX / length) * 190 + this.state.ball.vx * 0.28;
    this.state.ball.vy = (awayY / length) * 190 + this.state.ball.vy * 0.28;
    this.state.addEvent?.(`${unit.name} heavy touch`, "neutral");
  }

  clear(looseTimer = 0) {
    for (const player of this.state.players) player.hasPossession = false;
    this.state.possession.ownerId = null;
    this.state.possession.side = null;
    this.state.possession.looseTimer = looseTimer;
    this.state.possession.passTarget = null;
    this.state.ball.controlState = "loose";
    this.state.ball.controlTimer = 0;
    this.state.ball.keeperHoldTimer = 0;
    this.state.ball.shotTarget = null;
  }
}
