// Keyboard, controllers and touch, turned into the "pads" the match engine reads.
//
// A pad is: stick x (screen right is +) and z (screen down is +), sprint, and the four buttons as held
// states (`pass`) plus one-step edges (`passDown`, `shootUp`). Edges are caught from the key events
// themselves, so a tap that starts and ends between two frames is never lost.

const BUTTONS = ["pass", "shoot", "lob", "through"];

/** One player on the whole keyboard. */
const SOLO = {
  up: ["KeyW", "ArrowUp"], down: ["KeyS", "ArrowDown"], left: ["KeyA", "ArrowLeft"], right: ["KeyD", "ArrowRight"],
  sprint: ["ShiftLeft", "ShiftRight"], pass: ["KeyJ"], shoot: ["KeyK", "Space"], lob: ["KeyL"], through: ["KeyI"],
};

/** Two players sharing it: left hand side and right hand side. */
const SHARED = [
  {
    up: ["KeyW"], down: ["KeyS"], left: ["KeyA"], right: ["KeyD"],
    sprint: ["ShiftLeft"], pass: ["KeyF"], shoot: ["KeyG", "Space"], lob: ["KeyH"], through: ["KeyT"],
  },
  {
    up: ["ArrowUp"], down: ["ArrowDown"], left: ["ArrowLeft"], right: ["ArrowRight"],
    sprint: ["ShiftRight", "Slash"], pass: ["KeyK"], shoot: ["KeyL", "Enter"], lob: ["Semicolon"], through: ["KeyO"],
  },
];

// Standard controller layout: A pass, B shoot, X lob, Y through ball, either trigger or bumper sprints.
const PAD_BUTTONS = { pass: [0], shoot: [1], lob: [2], through: [3], sprint: [5, 7] };
const STICK_DEADZONE = 0.18;

const newPad = () => ({
  x: 0, z: 0, rx: 0, ry: 0, sprint: false, pass: false, shoot: false, lob: false, through: false,
  passDown: false, shootDown: false, shootUp: false, lobDown: false, throughDown: false,
});

export class Input {
  /**
   * `players` is how many people are playing here: 1 or 2. `onPause` is called for Escape or P, `onMute` for M.
   * A controller's Start button is listened for by the match itself, since it has to work while paused.
   */
  constructor({ players = 1, onPause = null, onMute = null, target = window } = {}) {
    this.target = target;
    this.onPause = onPause;
    this.onMute = onMute;
    this.layouts = players > 1 ? SHARED : [SOLO];
    this.pads = this.layouts.map(newPad);
    this.keys = new Set();
    this.codes = new Map(); // key code -> [player, action]
    this.layouts.forEach((layout, i) => {
      for (const [action, codes] of Object.entries(layout)) for (const code of codes) this.codes.set(code, [i, action]);
    });
    // Edges waiting to be handed to the engine, and the held state last seen from each controller.
    this.edges = this.layouts.map(() => ({ passDown: false, shootDown: false, shootUp: false, lobDown: false, throughDown: false }));
    this.padHeld = this.layouts.map(() => ({ pass: false, shoot: false, lob: false, through: false }));
    this.virtual = { x: 0, z: 0, sprint: false, pass: false, shoot: false, lob: false, through: false };
    this.enabled = true;
    // What each person last used ("keys", "pad" or "touch"), so the display can name the right buttons.
    const touchFirst = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    this.device = this.layouts.map((layout, i) => (i === 0 && touchFirst ? "touch" : "keys"));

    this.onKeyDown = (event) => {
      if (event.code === "Escape" || event.code === "KeyP") {
        if (!event.repeat && this.onPause) this.onPause();
        event.preventDefault();
        return;
      }
      if (event.code === "KeyM" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (!event.repeat && this.onMute) this.onMute();
        return;
      }
      const hit = this.codes.get(event.code);
      if (!hit || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      if (event.repeat || this.keys.has(event.code)) return;
      const [player, action] = hit;
      const was = this.held(player, action);
      this.keys.add(event.code);
      this.device[player] = "keys";
      if (!was) this.press(player, action);
    };
    this.onKeyUp = (event) => {
      const hit = this.codes.get(event.code);
      if (!hit || !this.keys.has(event.code)) return;
      this.keys.delete(event.code);
      const [player, action] = hit;
      if (!this.held(player, action)) this.release(player, action);
    };
    this.onBlur = () => {
      // Keys released while the window is elsewhere never send a key-up.
      for (const code of [...this.keys]) this.onKeyUp({ code });
    };
    target.addEventListener("keydown", this.onKeyDown);
    target.addEventListener("keyup", this.onKeyUp);
    target.addEventListener("blur", this.onBlur);
  }

  held(player, action) {
    for (const code of this.layouts[player][action]) if (this.keys.has(code)) return true;
    return false;
  }

  press(player, action) {
    const edge = `${action}Down`;
    if (edge in this.edges[player]) this.edges[player][edge] = true;
  }

  release(player, action) {
    if (action === "shoot") this.edges[player].shootUp = true;
  }

  // ---------------------------------------------------------------- touch screen

  setVirtualAxis(x, y) {
    this.virtual.x = x;
    this.virtual.z = y;
    if (Math.hypot(x, y) > 0.05) this.device[0] = "touch";
  }

  setVirtualSprint(on) {
    this.virtual.sprint = Boolean(on);
    if (on) this.device[0] = "touch";
  }

  setVirtualButton(action, down) {
    if (!BUTTONS.includes(action) || this.virtual[action] === Boolean(down)) return;
    this.virtual[action] = Boolean(down);
    if (down) this.device[0] = "touch";
    if (down) this.press(0, action);
    else this.release(0, action);
  }

  /** A quick tap from a button that only reports presses. */
  pressVirtualAction(name) {
    const action = name === "tackle" ? "shoot" : name;
    if (!BUTTONS.includes(action)) return;
    this.setVirtualButton(action, true);
    setTimeout(() => this.setVirtualButton(action, false), 90);
  }

  // ---------------------------------------------------------------- reading

  /** The pads as they stand now. Call `consumeEdges` once the engine has seen them. */
  read() {
    const gamepads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : [];
    let slot = 0;
    for (let i = 0; i < this.pads.length; i += 1) {
      const pad = this.pads[i];
      const key = (action) => this.held(i, action);
      let x = (key("right") ? 1 : 0) - (key("left") ? 1 : 0);
      let z = (key("down") ? 1 : 0) - (key("up") ? 1 : 0);
      let sprint = key("sprint");
      const buttons = { pass: key("pass"), shoot: key("shoot"), lob: key("lob"), through: key("through") };
      if (i === 0) {
        if (Math.hypot(this.virtual.x, this.virtual.z) > 0.05) {
          x = this.virtual.x;
          z = this.virtual.z;
        }
        sprint = sprint || this.virtual.sprint;
        for (const b of BUTTONS) buttons[b] = buttons[b] || this.virtual[b];
      }

      // Controllers are handed out in the order they are plugged in.
      let gp = null;
      while (slot < gamepads.length && !gp) {
        const candidate = gamepads[slot];
        slot += 1;
        if (candidate && candidate.connected && candidate.mapping === "standard") gp = candidate;
      }
      const heldBefore = this.padHeld[i];
      if (gp) {
        const sx = gp.axes[0] || 0;
        const sz = gp.axes[1] || 0;
        const dx = (gp.buttons[15]?.pressed ? 1 : 0) - (gp.buttons[14]?.pressed ? 1 : 0);
        const dz = (gp.buttons[13]?.pressed ? 1 : 0) - (gp.buttons[12]?.pressed ? 1 : 0);
        if (Math.hypot(sx, sz) > STICK_DEADZONE) {
          x = sx;
          z = sz;
          this.device[i] = "pad";
        } else if (dx || dz) {
          x = dx;
          z = dz;
          this.device[i] = "pad";
        }
        pad.rx = gp.axes[2] || 0;
        pad.ry = gp.axes[3] || 0;
        const down = (list) => list.some((b) => gp.buttons[b] && (gp.buttons[b].pressed || gp.buttons[b].value > 0.4));
        sprint = sprint || down(PAD_BUTTONS.sprint);
        for (const b of BUTTONS) {
          const now = down(PAD_BUTTONS[b]);
          if (now) this.device[i] = "pad";
          if (now && !heldBefore[b]) this.press(i, b);
          if (!now && heldBefore[b] && !buttons[b]) this.release(i, b);
          heldBefore[b] = now;
          buttons[b] = buttons[b] || now;
        }
      } else {
        pad.rx = 0;
        pad.ry = 0;
        // The controller has gone (unplugged, or asleep): let go of whatever it was holding.
        for (const b of BUTTONS) {
          if (heldBefore[b] && !buttons[b]) this.release(i, b);
          heldBefore[b] = false;
        }
      }

      const mag = Math.hypot(x, z);
      pad.x = mag > 1 ? x / mag : x;
      pad.z = mag > 1 ? z / mag : z;
      pad.sprint = sprint;
      pad.pass = buttons.pass;
      pad.shoot = buttons.shoot;
      pad.lob = buttons.lob;
      pad.through = buttons.through;
      Object.assign(pad, this.edges[i]);
      if (!this.enabled) Object.assign(pad, newPad());
    }
    return this.pads;
  }

  consumeEdges() {
    for (let i = 0; i < this.pads.length; i += 1) {
      for (const k of Object.keys(this.edges[i])) {
        this.edges[i][k] = false;
        this.pads[i][k] = false;
      }
    }
  }

  destroy() {
    this.target.removeEventListener("keydown", this.onKeyDown);
    this.target.removeEventListener("keyup", this.onKeyUp);
    this.target.removeEventListener("blur", this.onBlur);
  }
}
