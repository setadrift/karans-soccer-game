// Keys and controllers, as the match engine reads them.
import assert from "node:assert/strict";
import test from "node:test";
import { Input } from "../src/match3d/input/Input.mjs";

let gamepads = [];
Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: { getGamepads: () => gamepads } });

const controller = () => ({
  connected: true,
  mapping: "standard",
  axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
});
const hold = (pad, button, on) => {
  pad.buttons[button].pressed = on;
  pad.buttons[button].value = on ? 1 : 0;
};

function setup(players = 1) {
  gamepads = [];
  const handlers = {};
  const target = { addEventListener: (type, fn) => (handlers[type] = fn), removeEventListener() {} };
  const input = new Input({ players, target });
  const send = (type, code, extra = {}) => {
    const event = {
      code, key: code, repeat: false, metaKey: false, ctrlKey: false, altKey: false, swallowed: false,
      preventDefault() {
        this.swallowed = true;
      },
      ...extra,
    };
    handlers[type](event);
    return event;
  };
  // What the engine would see this frame, then the frame is over.
  const frame = () => {
    const pads = input.read().map((pad) => ({ ...pad }));
    input.consumeEdges();
    return pads;
  };
  return {
    input, frame, down: (code, extra) => send("keydown", code, extra), up: (code, extra) => send("keyup", code, extra),
    blur: () => handlers.blur({}),
  };
}

test("a tap that starts and ends between two frames is still seen once", () => {
  const { frame, down, up } = setup();
  down("KeyJ");
  up("KeyJ");
  assert.equal(frame()[0].passDown, true);
  assert.equal(frame()[0].passDown, false);
});

test("keys pressed while the match is paused do nothing when it carries on", () => {
  const { input, frame, down } = setup();
  input.setLive(false);
  for (const code of ["KeyJ", "KeyK", "Space", "KeyL", "KeyI"]) down(code);
  input.setLive(true);
  const [pad] = frame();
  for (const edge of ["passDown", "shootDown", "shootUp", "lobDown", "throughDown"]) assert.equal(pad[edge], false, edge);
  for (const button of ["pass", "shoot", "lob", "through"]) assert.equal(pad[button], false, button);
});

test("while paused the keys are left to the page, and in play Tab is kept off the browser's toolbar", () => {
  const { input, down } = setup(2);
  assert.equal(down("Space").swallowed, true, "Space is a shoot key in play");
  assert.equal(down("Enter").swallowed, true, "so is Enter with two players");
  assert.equal(down("Tab").swallowed, true, "Tab has nowhere to go in play");
  input.setLive(false);
  assert.equal(down("Space").swallowed, false, "Space presses the focused button on the pause panel");
  assert.equal(down("Enter").swallowed, false, "and so does Enter");
  assert.equal(down("Tab").swallowed, false, "Tab moves between the panel's buttons");
});

test("keys held through a pause are still held when play carries on, with no key pressed again", () => {
  const { input, frame, down } = setup(2);
  down("KeyD");
  down("ShiftLeft");
  down("ArrowUp");
  let pads = frame();
  assert.deepEqual([pads[0].x, pads[0].sprint, pads[1].z], [1, true, -1]);
  input.setLive(false); // Escape, P, the pause button or a controller's Start
  input.setLive(true);
  // No key goes down again here, because a keyboard would not send one: a held key stops repeating as
  // soon as another key (the pause key) is pressed, and Shift never repeats at all.
  pads = frame();
  assert.deepEqual([pads[0].x, pads[0].sprint, pads[1].z], [1, true, -1], "both players are still running");
});

test("a key let go of during a pause is not held when play carries on", () => {
  const { input, frame, down, up } = setup();
  down("KeyD");
  down("ShiftLeft");
  input.setLive(false);
  up("KeyD");
  input.setLive(true);
  const [pad] = frame();
  assert.deepEqual([pad.x, pad.sprint], [0, true]);
});

test("a direction or sprint key pressed during a pause and still down counts when play carries on", () => {
  const { input, frame, down, up } = setup();
  input.setLive(false);
  // Getting ready before pressing the pause key again: after that key, these send nothing more.
  assert.equal(down("KeyD").swallowed, false, "the page still gets the key while paused");
  down("ShiftLeft");
  down("KeyW");
  up("KeyW"); // one that was let go of again does not count
  down("KeyJ"); // and a button never does
  input.setLive(true);
  const [pad] = frame();
  assert.deepEqual([pad.x, pad.z, pad.sprint], [1, 0, true], "running and sprinting from the first frame");
  assert.deepEqual([pad.pass, pad.passDown], [false, false], "the button pressed during the pause does nothing");
});

test("a shot wound up through a pause goes on winding up, and is struck if the key was let go of", () => {
  const { input, frame, down, up } = setup();
  down("KeyK");
  assert.equal(frame()[0].shootDown, true);
  input.setLive(false);
  input.setLive(true);
  let [pad] = frame();
  assert.deepEqual([pad.shoot, pad.shootDown, pad.shootUp], [true, false, false], "still held: not a new press, and not struck yet");

  input.setLive(false);
  up("KeyK");
  input.setLive(true);
  [pad] = frame();
  assert.deepEqual([pad.shoot, pad.shootUp], [false, true], "let go of while paused: struck when play carries on");
});

test("the repeats of a key held since before a pause are kept off the page's buttons", () => {
  const { input, down, up } = setup(2);
  down("Enter"); // player 2 is winding up a shot
  input.setLive(false); // player 1 pauses with a controller or the mouse
  assert.equal(down("Enter", { repeat: true }).swallowed, true, "the held key does not press Resume");
  up("Enter");
  assert.equal(down("Enter").swallowed, false, "pressed afresh, it works the pause panel");
  assert.equal(down("Enter", { repeat: true }).swallowed, false);
});

test("after the window has been away a held key runs again, but a button has to be pressed afresh", () => {
  const { frame, down, blur } = setup();
  down("KeyD");
  down("KeyJ");
  frame();
  blur(); // the keyboard went elsewhere, and keys let go of there never say so
  assert.equal(frame()[0].x, 0, "everything is let go");
  down("KeyD", { repeat: true }); // still physically down, and repeating
  assert.equal(frame()[0].x, 1, "the held key runs again");
  down("KeyJ", { repeat: true });
  assert.equal(frame()[0].passDown, false, "a held button is not a new press");
});

test("Command lets go of every key, since macOS never reports them being released", () => {
  const { frame, down, up } = setup();
  down("KeyD");
  down("MetaLeft", { key: "Meta", metaKey: true });
  assert.equal(frame()[0].x, 0);
  up("MetaLeft", { key: "Meta" });
  assert.equal(frame()[0].x, 0, "it stays let go until the key says otherwise");
  down("KeyD", { repeat: true });
  assert.equal(frame()[0].x, 1);
});

test("each player keeps their own controller when the other one drops out", () => {
  const { frame } = setup(2);
  const one = controller();
  const two = controller();
  one.axes[1] = -1;
  two.axes[0] = 1;
  gamepads = [one, two];
  let pads = frame();
  assert.deepEqual([pads[0].x, pads[0].z, pads[1].x, pads[1].z], [0, -1, 1, 0]);

  gamepads = [null, two]; // the first controller goes to sleep
  hold(two, 1, true);
  pads = frame();
  assert.deepEqual([pads[0].x, pads[0].z], [0, 0], "player 1 has no controller now");
  assert.equal(pads[0].shoot, false, "and player 2's buttons are not theirs");
  assert.deepEqual([pads[1].x, pads[1].shoot], [1, true], "player 2 plays on with their own");

  gamepads = [one, two];
  pads = frame();
  assert.deepEqual([pads[0].x, pads[0].z, pads[1].x], [0, -1, 1], "player 1 gets theirs back");
});

test("one player: if their controller goes, another one that is plugged in takes over", () => {
  const { frame } = setup(1);
  const one = controller();
  const two = controller();
  one.axes[0] = 1;
  two.axes[0] = -1;
  gamepads = [one, two];
  assert.equal(frame()[0].x, 1);
  gamepads = [null, two];
  assert.equal(frame()[0].x, -1);
});

test("a controller button held down through a pause is not a new press", () => {
  const { input, frame } = setup();
  const pad = controller();
  gamepads = [pad];
  frame();
  input.setLive(false);
  hold(pad, 0, true);
  input.setLive(true);
  let [seen] = frame();
  assert.equal(seen.passDown, false);
  assert.equal(seen.pass, true);
  hold(pad, 0, false);
  frame();
  hold(pad, 0, true);
  [seen] = frame();
  assert.equal(seen.passDown, true, "letting go and pressing again is");
});
