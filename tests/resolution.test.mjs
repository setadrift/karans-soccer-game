// The picture softens on a machine that cannot keep up, and only then.
import assert from "node:assert/strict";
import test from "node:test";
import { MIN_RATIO, createResolutionGovernor } from "../src/match3d/resolution.mjs";

const feed = (governor, gap, frames) => {
  const changes = [];
  for (let i = 0; i < frames; i += 1) {
    const ratio = governor.feed(gap);
    if (ratio !== null) changes.push(+ratio.toFixed(3));
  }
  return changes;
};

test("a machine that keeps up is left alone", () => {
  for (const gap of [8.3, 16.7]) {
    const governor = createResolutionGovernor(2);
    assert.deepEqual(feed(governor, gap, 3000), []);
    assert.equal(governor.ratio, 2);
  }
});

test("a few slow frames change nothing", () => {
  const governor = createResolutionGovernor(2);
  const changes = [];
  for (let i = 0; i < 3000; i += 1) {
    const ratio = governor.feed(i % 5 === 0 ? 40 : 8.3);
    if (ratio !== null) changes.push(ratio);
  }
  assert.deepEqual(changes, []);
});

test("a machine that cannot keep up gets a softer picture until it can", () => {
  const governor = createResolutionGovernor(2);
  // Slow at full sharpness, quicker a step down, fine two steps down.
  assert.deepEqual(feed(governor, 33, 150), [1.6]);
  assert.deepEqual(feed(governor, 25, 150), [1.28]);
  assert.deepEqual(feed(governor, 16.7, 1500), []);
  assert.equal(governor.settled, false);
  assert.equal(governor.helped, true);
});

test("it never goes below the floor", () => {
  const governor = createResolutionGovernor(2);
  let gap = 80;
  const changes = [];
  for (let step = 0; step < 12; step += 1) {
    changes.push(...feed(governor, gap, 150));
    gap *= 0.85; // every step helps a bit, but it is never enough
  }
  assert.equal(Math.min(...changes), MIN_RATIO);
  assert.equal(governor.ratio, MIN_RATIO);
  assert.equal(governor.settled, true);
});

test("if softening makes no difference it puts the picture back and stops", () => {
  // A 30 Hz screen: every frame is 33 ms whatever is drawn.
  const governor = createResolutionGovernor(2);
  assert.deepEqual(feed(governor, 33.3, 450), [1.6, 1.28, 2]);
  assert.equal(governor.settled, true);
  assert.equal(governor.helped, false);
  assert.deepEqual(feed(governor, 33.3, 1500), []);
});

test("a later slow spell is judged on its own, not against the first one", () => {
  const governor = createResolutionGovernor(2);
  assert.deepEqual(feed(governor, 33, 150), [1.6]);
  assert.deepEqual(feed(governor, 30, 150), [1.28]);
  // Softening worked: a long smooth stretch.
  assert.deepEqual(feed(governor, 16.7, 150 * 60), []);
  // Later it is slow again, as slow as at the very start. That is a new problem, not proof that
  // softening never helped: it goes a step softer and does not snap back to full sharpness.
  assert.deepEqual(feed(governor, 33, 300), [1.024]);
  assert.equal(governor.settled, false);
  assert.equal(governor.helped, true);
});

test("a spell softening cannot cure goes back to where that spell began", () => {
  const governor = createResolutionGovernor(2);
  assert.deepEqual(feed(governor, 33, 150), [1.6]);
  assert.deepEqual(feed(governor, 16.7, 150 * 6), []);
  // Now something else is slowing it down: two more steps change nothing.
  assert.deepEqual(feed(governor, 33.3, 600), [1.28, 1.024, 1.6]);
  assert.equal(governor.settled, true);
  assert.equal(governor.helped, true, "softening did help once, so the softer picture is kept");
});

test("slow and smooth windows by turns cannot walk it down to the floor", () => {
  const governor = createResolutionGovernor(2);
  const changes = [];
  for (let window = 0; window < 40; window += 1) changes.push(...feed(governor, window % 2 ? 16.7 : 33.3, 150));
  assert.deepEqual(changes, [1.6, 1.28, 2]);
  assert.equal(governor.helped, false);
});

test("one slow window among smooth ones is a blip: however often it happens, nothing changes", () => {
  const governor = createResolutionGovernor(2);
  const changes = feed(governor, 16.7, 600);
  // Four and a half seconds of slow frames, then ten seconds of smooth ones, eight times over.
  for (let spell = 0; spell < 8; spell += 1) changes.push(...feed(governor, 30, 150), ...feed(governor, 16.7, 600));
  assert.deepEqual(changes, []);
  assert.equal(governor.ratio, 2);
  assert.equal(governor.settled, false);
});

test("a second slow window soon after the first is not a blip", () => {
  const governor = createResolutionGovernor(2);
  feed(governor, 16.7, 600);
  assert.deepEqual(feed(governor, 30, 150), [], "the first one only raises the question");
  assert.deepEqual(feed(governor, 16.7, 300), []);
  assert.deepEqual(feed(governor, 30, 150), [1.6], "the second one answers it");
});

test("a machine that is slow from the very first frame is not kept waiting", () => {
  const governor = createResolutionGovernor(2);
  assert.deepEqual(feed(governor, 33, 150), [1.6]);
});

test("a pause does not count as slow frames", () => {
  const governor = createResolutionGovernor(2);
  feed(governor, 33, 140);
  governor.reset();
  assert.deepEqual(feed(governor, 8.3, 300), []);
  assert.equal(governor.ratio, 2);
});
