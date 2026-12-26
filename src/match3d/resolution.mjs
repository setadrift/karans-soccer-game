// Decides when to soften the picture. A machine that cannot draw this many pixels in time gets a softer
// picture, not a slower game. Pure logic, so it can be tested without a screen.

const SLOW_FRAME = 21; // milliseconds: slower than about 48 frames a second
const WINDOW = 150; // frames looked at before deciding anything
const STEP = 0.8; // each step draws about a third fewer pixels
const CALM = 4; // windows in a row without trouble before a slow spell counts as over
export const MIN_RATIO = 0.75;

/**
 * `startRatio` is the pixel ratio the picture is drawn at now. Feed it the gap before every frame.
 * It lowers the ratio a step at a time while most frames are slow. A slow spell that two steps do
 * nothing for was never about the pixels (a 30 Hz screen, a busy processor): the picture goes back to
 * where that spell found it and the governor stops. A spell that passes is forgotten, so the next one
 * is judged on its own and not against it. Once the machine has shown it can keep up, a single slow
 * window is taken for something passing (another program, one busy moment) and changes nothing.
 */
export function createResolutionGovernor(startRatio) {
  let ratio = startRatio;
  let frames = 0;
  let slow = 0;
  let sum = 0;
  let spell = null; // the slow spell being dealt with: the ratio and frame time it began at, steps taken
  let calm = 0; // windows in a row without trouble
  let keptUp = false; // whether any window has gone by without trouble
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
    /** False if softening the picture has never made any difference on this machine. */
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
      if (!struggling) {
        calm += 1;
        keptUp = true;
        if (calm >= CALM) spell = null;
        return null;
      }
      calm = 0;
      if (!spell) {
        spell = { ratio, mean, steps: 0 };
        // The first slow window after smooth running only opens the spell. If it was a blip it is
        // forgotten; a second one before then means trouble. A machine that has been slow from the
        // very first window is not kept waiting.
        if (keptUp) return null;
      }
      if (spell.steps >= 2 && mean > spell.mean * 0.9) {
        settled = true;
        helped = spell.ratio < startRatio;
        ratio = spell.ratio;
        return ratio;
      }
      if (ratio <= MIN_RATIO) {
        settled = true;
        return null;
      }
      ratio = Math.max(MIN_RATIO, ratio * STEP);
      spell.steps += 1;
      return ratio;
    },
  };
}
