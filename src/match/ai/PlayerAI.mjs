import { arrive, limitVelocity, seek, separate } from "./Steering.mjs";
import { MATCH_CONFIG } from "../MatchConfig.mjs";

function roleLane(unit) {
  return (
    {
      LW: -0.36,
      RW: 0.36,
      LB: -0.33,
      RB: 0.33,
      CAM: 0.18,
      CM: unit.homeY < 0 ? -0.17 : 0.08,
      ST: 0,
      CB: unit.homeY < 0 ? -0.12 : 0.12,
    }[unit.role] ?? unit.homeY / MATCH_CONFIG.pitch.height
  );
}

export class PlayerAI {
  constructor(unit) {
    this.unit = unit;
  }

  desiredVelocity(state) {
    const unit = this.unit;
    const hasTeamPossession = state.possession.side === unit.side;
    const teamState = state.teamStates[unit.side] || "balanced";
    const ball = state.ball;
    const maxSpeed = (MATCH_CONFIG.controls.walkSpeed + unit.speed * 8) * (unit.side === "away" ? 0.92 : 0.86);
    const teammates = unit.side === "home" ? state.homeTeam : state.awayTeam;
    const withSpacing = (velocity, spacingScale = 1) => {
      const spacing = separate(
        unit,
        teammates,
        MATCH_CONFIG.controls.aiSeparationRadius,
        MATCH_CONFIG.controls.aiSeparationStrength * spacingScale,
      );
      return limitVelocity({ vx: velocity.vx + spacing.vx, vy: velocity.vy + spacing.vy }, maxSpeed);
    };

    if (unit.isKeeper) {
      const keeperX = unit.side === "home" ? -MATCH_CONFIG.pitch.width * 0.43 : MATCH_CONFIG.pitch.width * 0.43;
      return arrive(unit, { x: keeperX, y: Math.max(-90, Math.min(90, ball.y * 0.45)) }, maxSpeed * 0.65, 80);
    }

    const distanceToBall = Math.hypot(unit.x - ball.x, unit.y - ball.y);
    const nearestOwn = (unit.side === "home" ? state.homeTeam : state.awayTeam)
      .filter((candidate) => !candidate.isKeeper)
      .sort((a, b) => Math.hypot(a.x - ball.x, a.y - ball.y) - Math.hypot(b.x - ball.x, b.y - ball.y))[0];

    const pressRange = teamState === "counterpress" || teamState === "press" ? 360 : 250;
    if (!hasTeamPossession && unit.aiState === "press-ball" && nearestOwn === unit && distanceToBall < pressRange) {
      return withSpacing(seek(unit, ball, maxSpeed), 0.55);
    }

    if (unit.aiState === "receive" && state.possession.passTarget) {
      return withSpacing(arrive(unit, state.possession.passTarget, maxSpeed * 1.08, MATCH_CONFIG.controls.receiverRadius), 0.45);
    }

    if (unit.aiState === "block-lane" && unit.aiTarget) {
      return withSpacing(arrive(unit, unit.aiTarget, maxSpeed * 0.92, MATCH_CONFIG.controls.passLaneBlockRadius), 0.65);
    }

    if (unit.aiState === "mark-player" && unit.aiTarget) {
      return withSpacing(arrive(unit, unit.aiTarget, maxSpeed * 0.9, MATCH_CONFIG.controls.aiMarkDistance * 1.8), 0.7);
    }

    const lane = roleLane(unit);
    const direction = unit.side === "home" ? 1 : -1;
    if (unit.aiState === "break-forward") {
      const target = {
        x: unit.x + MATCH_CONFIG.controls.aiTransitionRunAdvance * direction,
        y: lane * MATCH_CONFIG.pitch.height,
      };
      return withSpacing(arrive(unit, target, maxSpeed * 1.12, 135), 0.5);
    }

    if (unit.aiState === "recover") {
      const target = {
        x: unit.homeX - MATCH_CONFIG.controls.aiRecoverDepth * direction,
        y: lane * MATCH_CONFIG.pitch.height + Math.max(-45, Math.min(45, ball.y * 0.12)),
      };
      return withSpacing(arrive(unit, target, maxSpeed * 1.04, 110), 0.8);
    }

    let advance = hasTeamPossession ? 110 * direction : teamState === "mid-block" ? -35 * direction : 0;
    let supportX = unit.homeX + advance;
    let supportY = lane * MATCH_CONFIG.pitch.height + Math.sin(state.time * 1.1 + unit.homeY * 0.02) * 18;

    if (unit.aiState === "overlap") {
      supportX = unit.homeX + 165 * direction;
      supportY = lane * MATCH_CONFIG.pitch.height;
    } else if (unit.aiState === "support-lane") {
      const ballInfluence = Math.max(-90, Math.min(90, (ball.x - unit.homeX) * 0.16));
      supportX = unit.homeX + 100 * direction + ballInfluence;
      supportY = lane * MATCH_CONFIG.pitch.height;
    } else if (unit.aiState === "cover-lane") {
      supportX = ball.x - 90 * direction;
      supportY = ball.y * 0.45 + lane * MATCH_CONFIG.pitch.height * 0.45;
    } else if (unit.aiState === "mark-space") {
      const defensiveLine = unit.homeX - 45 * direction;
      supportX = defensiveLine + Math.max(-55, Math.min(55, ball.x * 0.12));
      supportY = lane * MATCH_CONFIG.pitch.height + Math.max(-35, Math.min(35, ball.y * 0.16));
    }

    return withSpacing(arrive(unit, { x: supportX, y: supportY }, maxSpeed, 120));
  }
}
