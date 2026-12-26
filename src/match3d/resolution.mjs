// Decides when to soften the picture. A machine that cannot draw this many pixels in time gets a softer
// picture, not a slower game. Pure logic, so it can be tested without a screen.

const SLOW_FRAME = 21; // milliseconds: slower than about 48 frames a second
const WINDOW = 150; // frames looked at before deciding anything
const STEP = 0.8; // each step draws about a third fewer pixels
export const MIN_RATIO = 0.75;

/**
 * `startRatio` is the pixel ratio the picture is drawn at now. Feed it the gap before every frame.
 * It lowers the ratio a step at a time while most frames are slow. If two steps make no difference, the
 * pixels were never the problem (a 30 Hz screen, a busy processor), so it puts the picture back and stops.
 */
export function createResolutionGovernor(startRatio) {
  let ratio = startRatio;
  let frames = 0;
  let slow = 0;
  let sum = 0;
  let first = null;
  let steps = 0;
  let settled = false;
  let helped = true;
  return {
    get ratio() {
      return ratio;
    },
    /** True once it has stopped adjusting. */
    get settled() {
      return settled;
    },
    /** False if softening the picture made no difference on this machine. */
    get helped() {
      return helped;
    },
    /** Forget the frames seen so far (after a pause, or a hidden tab). */
    reset() {
      frames = slow = sum = 0;
    },
    /** One frame gap in milliseconds. Returns the new pixel ratio when the picture should change, else null. */
    feed(gap) {
      if (settled) return null;
      frames += 1;
      sum += gap;
      if (gap > SLOW_FRAME) slow += 1;
      if (frames < WINDOW) return null;
      const mean = sum / frames;
      const struggling = slow > frames * 0.4;
      frames = slow = sum = 0;
      if (!struggling) return null;
      if (!first) first = { ratio, mean };
      if (steps >= 2 && mean > first.mean * 0.9) {
        settled = true;
        helped = false;
        ratio = first.ratio;
        return ratio;
      }
      if (ratio <= MIN_RATIO) {
        settled = true;
        return null;
      }
      ratio = Math.max(MIN_RATIO, ratio * STEP);
      steps += 1;
      return ratio;
    },
  };
}
