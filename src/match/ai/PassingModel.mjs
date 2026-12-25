import { MATCH_CONFIG } from "../MatchConfig.mjs";

export function findBestPasserTarget(state, passer) {
  const teammates = passer.side === "home" ? state.homeTeam : state.awayTeam;
  const opponents = passer.side === "home" ? state.awayTeam : state.homeTeam;
  const attackingDirection = passer.side === "home" ? 1 : -1;
  return teammates
    .filter((unit) => unit !== passer && !unit.isKeeper)
    .map((unit) => {
      const forward = (unit.x - passer.x) * attackingDirection;
      const separation = Math.hypot(unit.x - passer.x, unit.y - passer.y);
      const laneBlockScore = scoreLaneBlocked(passer, unit, opponents);
      return {
        unit,
        score:
          forward * 0.7 -
          Math.abs(unit.y - passer.y) * 0.18 +
          Math.min(separation, 180) -
          laneBlockScore * MATCH_CONFIG.controls.passLaneBlockPenalty,
      };
    })
    .sort((a, b) => b.score - a.score)[0]?.unit;
}

export function scoreLaneBlocked(passer, receiver, opponents = []) {
  return opponents
    .filter((unit) => !unit.isKeeper)
    .reduce((score, unit) => {
      const distance = distanceToPassLane(passer, receiver, unit);
      if (distance > MATCH_CONFIG.controls.passLaneBlockRadius) return score;
      return score + 1 - distance / MATCH_CONFIG.controls.passLaneBlockRadius;
    }, 0);
}

export function distanceToPassLane(passer, receiver, defender) {
  const dx = receiver.x - passer.x;
  const dy = receiver.y - passer.y;
  const lengthSq = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((defender.x - passer.x) * dx + (defender.y - passer.y) * dy) / lengthSq));
  const closestX = passer.x + dx * t;
  const closestY = passer.y + dy * t;
  return Math.hypot(defender.x - closestX, defender.y - closestY);
}

export function leadPassTarget(passer, receiver) {
  const attackingDirection = passer.side === "home" ? 1 : -1;
  const receiverSpeed = Math.hypot(receiver.vx || 0, receiver.vy || 0);
  const rawLeadX = (receiver.vx || 0) * MATCH_CONFIG.controls.passLeadTime;
  const rawLeadY = (receiver.vy || 0) * MATCH_CONFIG.controls.passLeadTime;
  const forwardBias = attackingDirection * Math.min(28, Math.max(0, receiverSpeed * 0.08));
  const rawDistance = Math.hypot(rawLeadX + forwardBias, rawLeadY) || 1;
  const scale = Math.min(1, MATCH_CONFIG.controls.maxPassLeadDistance / rawDistance);
  return {
    x: receiver.x + (rawLeadX + forwardBias) * scale,
    y: receiver.y + rawLeadY * scale,
  };
}
