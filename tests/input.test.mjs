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
  return { input, frame, down: (code, extra) => send("keydown", code, extra), up: (code, extra) => send("keyup", code, extra) };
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

test("a key held when the pause starts is let go, and running carries on once play does", () => {
  const { input, frame, down } = setup();
  down("KeyD");
  assert.equal(frame()[0].x, 1);
  input.setLive(false);
  input.setLive(true);
  assert.equal(frame()[0].x, 0, "nothing is held after a pause");
  down("KeyD", { repeat: true }); // the key is still physically down and repeating
  assert.equal(frame()[0].x, 1, "the held key runs again");
  down("KeyJ", { repeat: true });
  assert.equal(frame()[0].passDown, false, "a button has to be pressed afresh");
});

test("a shot being wound up when the pause starts is struck when play carries on", () => {
  const { input, frame, down } = setup();
  down("KeyK");
  assert.equal(frame()[0].shootDown, true);
  input.setLive(false);
  input.setLive(true);
  const [pad] = frame();
  assert.equal(pad.shoot, false);
  assert.equal(pad.shootUp, true);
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
