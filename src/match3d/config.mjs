// Every number that shapes how the match plays. Units are metres and seconds.
// x runs along the pitch and z across it; +z is the side the TV camera sits on. `team.dir` says which
// way a side is attacking (+1 is toward +x), and both flip at half time.

export const DT = 1 / 120;

export const PITCH = Object.freeze({
  halfL: 52.5,
  halfW: 34,
  penDepth: 16.5,
  penHalfW: 20.16,
  sixDepth: 5.5,
  sixHalfW: 9.16,
  spot: 11,
  circleR: 9.15,
  goalHalfW: 3.66,
  goalH: 2.44,
  goalDepth: 2.1,
  postR: 0.06,
  runoffX: 5.2,
  runoffZ: 4.6,
});

export const BALL = Object.freeze({
  r: 0.11,
  gravity: 9.81,
  drag: 0.0105,
  magnus: 0.0042,
  roll: 1.9,
  bounce: 0.6,
  friction: 0.42,
});

export const MOVE = Object.freeze({
  walk: 1.7,
  jog: 4.3,
  run: 6.2,
  sprintMin: 7.0,
  sprintMax: 9.35,
  accelLow: 19,
  accelHigh: 5.5,
  brake: 21,
  bodyRadius: 0.36,
  carrySprintScale: 0.93,
  carryRunScale: 0.94,
});

export const TOUCH = Object.freeze({
  reach: 1.05,
  control: 0.82,
  receiverControl: 1.25,
  trapHeight: 1.0,
  chestHeight: 1.55,
  headHeight: 2.55,
  loseAt: 2.6,
  selfCooldown: 0.32,
});

export const ROLES_433 = Object.freeze([
  { role: "G", line: "gk", u: 0.02, w: 0 },
  { role: "LB", line: "def", u: 0.22, w: -0.62 },
  { role: "CB", line: "def", u: 0.17, w: -0.21 },
  { role: "CB", line: "def", u: 0.17, w: 0.21 },
  { role: "RB", line: "def", u: 0.22, w: 0.62 },
  { role: "CM", line: "mid", u: 0.4, w: -0.3 },
  { role: "CDM", line: "mid", u: 0.33, w: 0 },
  { role: "CAM", line: "mid", u: 0.43, w: 0.3 },
  { role: "LW", line: "fwd", u: 0.62, w: -0.66 },
  { role: "ST", line: "fwd", u: 0.68, w: 0 },
  { role: "RW", line: "fwd", u: 0.62, w: 0.66 },
]);

/**
 * How the rival plays at each difficulty. `rating` shifts their card stats, `think` is the
 * delay between decisions, `noise` is how often they pick a worse option, `high` is how hard they
 * still press once the ball is up the far end.
 */
export const DIFFICULTY = Object.freeze({
  easy: { rating: -0.6, speed: 0.93, think: 0.34, hold: 0.55, noise: 0.5, press: 0.44, high: 0.12, tackle: 0.42, mark: 0.45, aim: 1.4, keeper: 0.78 },
  medium: { rating: 0, speed: 0.945, think: 0.28, hold: 0.46, noise: 0.4, press: 0.54, high: 0.2, tackle: 0.5, mark: 0.54, aim: 1.28, keeper: 0.85 },
  hard: { rating: 0.9, speed: 0.975, think: 0.2, hold: 0.32, noise: 0.26, press: 0.74, high: 0.4, tackle: 0.66, mark: 0.72, aim: 1.05, keeper: 0.94 },
});

/** 0 is easy, 1 medium, 2 hard. It climbs a little with every win instead of jumping when the label changes. */
const RAMP = [0, 0.12, 0.25, 0.5, 0.65, 0.8, 1.1, 1.3, 1.5, 1.7, 2];

/** The rival's brain after this many wins. */
export function rivalBrain(wins) {
  const level = RAMP[Math.min(RAMP.length - 1, Math.max(0, Math.floor(wins)))];
  const [from, to] = level < 1 ? [DIFFICULTY.easy, DIFFICULTY.medium] : [DIFFICULTY.medium, DIFFICULTY.hard];
  const t = level < 1 ? level : level - 1;
  return Object.fromEntries(Object.keys(from).map((k) => [k, from[k] + (to[k] - from[k]) * t]));
}

/** How teammates on a human side behave when the computer is moving them. */
export const TEAMMATE = Object.freeze({
  rating: 0, speed: 1, think: 0.2, hold: 0.3, noise: 0.25, press: 0.7, high: 0.3, tackle: 0.62, mark: 0.8, aim: 1.1, keeper: 1,
});

export const MATCH = Object.freeze({
  halfSeconds: 180,
  deadTime: 1.0,
  goalTime: 4.2,
  humanRestartLimit: 9,
  maxStoppage: 14,
  // A shot already on its way when that runs out (a penalty given late on, say) is seen through:
  // the whistle waits this long for it at most.
  shotGrace: 6,
  // The laws: a side with fewer than this many players left cannot carry on, and the match is lost.
  minPlayers: 7,
  // Level at full time means next goal wins. If nobody finds one in this long, it is a draw.
  goldenSeconds: 150,
});
