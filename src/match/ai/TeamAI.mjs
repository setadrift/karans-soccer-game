import * as YUKA from "yuka";
import { PlayerAI } from "./PlayerAI.mjs";
import { TEAM_TACTICS } from "./Tactics.mjs";
import { MATCH_CONFIG } from "../MatchConfig.mjs";
import { distanceToPassLane, findBestPasserTarget } from "./PassingModel.mjs";
import { classifyPitchZone } from "./PitchZones.mjs";

function laneBlockTarget(passer, receiver) {
  const t = MATCH_CONFIG.controls.aiLaneBlockT;
  const x = passer.x + (receiver.x - passer.x) * t;
  const y = passer.y + (receiver.y - passer.y) * t;
  const dx = receiver.x - passer.x;
  const dy = receiver.y - passer.y;
  const length = Math.hypot(dx, dy) || 1;
  return {
    x: x + (-dy / length) * MATCH_CONFIG.controls.aiLaneBlockOffset,
    y: y + (dx / length) * MATCH_CONFIG.controls.aiLaneBlockOffset,
  };
}

function markTarget(unit, opponent) {
  const defendingDirection = unit.side === "home" ? -1 : 1;
  return {
    x: opponent.x + defendingDirection * MATCH_CONFIG.controls.aiMarkDistance,
    y: opponent.y * (1 - MATCH_CONFIG.controls.aiMarkHomeBias) + unit.homeY * MATCH_CONFIG.controls.aiMarkHomeBias,
    markedId: opponent.id,
  };
}

function assignMarkers(defenders, opponents) {
  const assignments = new Map();
  const available = new Set(opponents.filter((unit) => !unit.isKeeper));
  const priority = (unit) =>
    ({ CB: 0, LB: 1, RB: 1, CM: 2, CAM: 3, LW: 4, RW: 4, ST: 5 })[unit.role] ?? 6;
  for (const defender of [...defenders].sort((a, b) => priority(a) - priority(b))) {
    let best = null;
    let bestScore = Infinity;
    for (const opponent of available) {
      const laneDistance = Math.abs((opponent.y || 0) - (defender.homeY || defender.y || 0));
      const fieldDistance = Math.hypot(opponent.x - defender.x, opponent.y - defender.y);
      const danger = ["ST", "LW", "RW", "CAM"].includes(opponent.role) ? -65 : 0;
      const score = laneDistance * 1.35 + fieldDistance * 0.35 + danger;
      if (score < bestScore) {
        best = opponent;
        bestScore = score;
      }
    }
    if (best) {
      assignments.set(defender.id, best);
      available.delete(best);
    }
  }
  return assignments;
}

export class TeamAI {
  constructor(state) {
    this.state = state;
    this.entityManager = new YUKA.EntityManager();
    this.controllers = new Map();
    this.lastPossessionSide = state.possession.side || null;
    this.transitionSide = null;
    this.transitionTimer = 0;
    for (const unit of state.players) {
      this.controllers.set(unit.id, new PlayerAI(unit));
    }
  }

  velocityFor(unit) {
    return this.controllers.get(unit.id)?.desiredVelocity(this.state) || { vx: 0, vy: 0 };
  }

  update(dt) {
    this.updateTransition(dt);
    this.updateTeamStates();
    this.entityManager.update(dt);
  }

  updateTransition(dt) {
    const currentSide = this.state.possession.side || null;
    if (currentSide && this.lastPossessionSide && currentSide !== this.lastPossessionSide) {
      this.transitionSide = currentSide;
      this.transitionTimer = MATCH_CONFIG.controls.aiTransitionDuration;
    } else if (this.transitionTimer > 0) {
      this.transitionTimer = Math.max(0, this.transitionTimer - dt);
      if (this.transitionTimer === 0) this.transitionSide = null;
    }
    if (currentSide) this.lastPossessionSide = currentSide;
  }

  updateTeamStates() {
    const setPieceReset = this.state.pauseTimer > 0 || this.state.openingFlashTimer > 0;
    for (const side of ["home", "away"]) {
      const tactic = TEAM_TACTICS[side];
      const ownsBall = this.state.possession.side === side;
      const opponentOwnsBall = this.state.possession.side && this.state.possession.side !== side;
      const team = side === "home" ? this.state.homeTeam : this.state.awayTeam;
      const ballZone = classifyPitchZone(this.state.ball, side);
      this.state.tacticalZones ||= {};
      this.state.tacticalZones[side] = ballZone;

      let teamState = tactic.outOfPossession;
      if (setPieceReset) teamState = "set-piece-reset";
      else if (ownsBall) teamState = ballZone.inFinalThird ? tactic.finalThird : tactic.inPossession;
      else if (opponentOwnsBall && Math.abs(this.state.ball.x - tactic.defensiveLine) < 250) teamState = tactic.press;
      if (!setPieceReset && this.transitionTimer > 0 && this.transitionSide) {
        if (side === this.transitionSide) teamState = "transition-attack";
        else if (opponentOwnsBall) teamState = "transition-defense";
      }
      this.state.teamStates[side] = teamState;

      const outfieldByBallDistance = [...team]
        .filter((unit) => !unit.isKeeper)
        .sort((a, b) => Math.hypot(a.x - this.state.ball.x, a.y - this.state.ball.y) - Math.hypot(b.x - this.state.ball.x, b.y - this.state.ball.y));
      const presser = outfieldByBallDistance[0] || null;
      const cover = outfieldByBallDistance[1] || null;
      const receivingPass = Boolean(this.state.possession.passTarget && this.state.possession.intendedReceiverId);
      const opponentOwner = opponentOwnsBall
        ? this.state.players.find((unit) => unit.id === this.state.possession.ownerId)
        : null;
      const opponentTeam = side === "home" ? this.state.awayTeam : this.state.homeTeam;
      const opponentPassTarget = opponentOwner ? findBestPasserTarget(this.state, opponentOwner) : null;
      const laneTarget = opponentOwner && opponentPassTarget ? laneBlockTarget(opponentOwner, opponentPassTarget) : null;
      const laneBlocker =
        laneTarget &&
        [...team]
          .filter((unit) => !unit.isKeeper && unit !== presser && unit !== cover)
          .sort((a, b) => distanceToPassLane(opponentOwner, opponentPassTarget, a) - distanceToPassLane(opponentOwner, opponentPassTarget, b))[0];
      const markerPool = [...team].filter(
        (unit) =>
          !unit.isKeeper &&
          unit !== presser &&
          unit !== cover &&
          unit !== laneBlocker &&
          ["CB", "LB", "RB", "CM"].includes(unit.role),
      );
      const markAssignments =
        opponentOwnsBall && teamState !== "transition-defense"
          ? assignMarkers(
              markerPool,
              opponentTeam.filter((unit) => unit.id !== opponentOwner?.id),
            )
          : new Map();

      for (const unit of team) {
        unit.aiTarget = null;
        if (unit.isKeeper) unit.aiState = "keeper-sweep";
        else if (teamState === "set-piece-reset") unit.aiState = "hold-shape";
        else if (receivingPass && unit.id === this.state.possession.intendedReceiverId) unit.aiState = "receive";
        else if (ownsBall && unit.hasPossession) unit.aiState = ballZone.inFinalThird ? "attack-goal" : "progress-ball";
        else if (teamState === "transition-attack" && ["LW", "RW", "ST", "CAM"].includes(unit.role)) unit.aiState = "break-forward";
        else if (ownsBall && ["LB", "RB", "LW", "RW"].includes(unit.role)) unit.aiState = "overlap";
        else if (ownsBall) unit.aiState = "support-lane";
        else if (teamState === tactic.press && unit === presser) unit.aiState = "press-ball";
        else if (teamState === tactic.press && unit === cover) unit.aiState = "cover-lane";
        else if (opponentOwnsBall && unit === laneBlocker) {
          unit.aiState = "block-lane";
          unit.aiTarget = laneTarget;
        }
        else if (markAssignments.has(unit.id)) {
          unit.aiState = "mark-player";
          unit.aiTarget = markTarget(unit, markAssignments.get(unit.id));
        }
        else if (teamState === "transition-defense" && ["CB", "LB", "RB", "CM"].includes(unit.role)) unit.aiState = "recover";
        else if (!ownsBall && ["CB", "LB", "RB", "CM"].includes(unit.role)) unit.aiState = "mark-space";
        else unit.aiState = "hold-shape";
      }
    }
  }
}
