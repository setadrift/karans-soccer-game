import { MATCH_CONFIG } from "../MatchConfig.mjs";

export function classifyPitchZone(point, side = "home") {
  const pitch = MATCH_CONFIG.pitch;
  const direction = side === "home" ? 1 : -1;
  const x = (point?.x || 0) * direction;
  const y = point?.y || 0;
  const thirdLimit = pitch.width / 6;
  const wideLimit = pitch.height * 0.28;
  const halfSpaceLimit = pitch.height * 0.12;
  const attackingPenaltyX = pitch.width / 2 - pitch.penaltyBoxWidth;

  const third = x > thirdLimit ? "attacking-third" : x < -thirdLimit ? "defensive-third" : "middle-third";
  const lane = Math.abs(y) > wideLimit ? "wide-lane" : Math.abs(y) > halfSpaceLimit ? "half-space" : "central-lane";
  const sideLane = y < -wideLimit ? "left" : y > wideLimit ? "right" : "center";
  const penaltyBox =
    x >= attackingPenaltyX && Math.abs(y) <= pitch.penaltyBoxHeight / 2
      ? "attacking-box"
      : x <= -attackingPenaltyX && Math.abs(y) <= pitch.penaltyBoxHeight / 2
        ? "defensive-box"
        : null;

  return {
    third,
    lane,
    sideLane,
    penaltyBox,
    inFinalThird: third === "attacking-third",
    inDefensiveThird: third === "defensive-third",
    inWideLane: lane === "wide-lane",
    inHalfSpace: lane === "half-space",
  };
}
