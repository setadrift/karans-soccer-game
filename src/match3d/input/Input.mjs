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

const isCommand = (event) => event.key === "Meta" || event.code === "MetaLeft" || event.code === "MetaRight";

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
    // False while the match is paused or over: then the keyboard belongs to the page (see setLive).
    this.live = true;
    // Which controller each person has, by its place in the browser's list (see assignPads).
    this.padSlot = this.layouts.map(() => null);
    this.padSync = false;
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
      // macOS sends no key-up for a key let go of while Command is down, so nothing stays held through it.
      if (isCommand(event)) {
        this.releaseKeys();
        return;
      }
      // Paused or over: Enter and Space work the buttons on the page, and Tab moves between them.
      if (!this.live) {
        const held = this.codes.get(event.code);
        if (!held || event.metaKey || event.ctrlKey || event.altKey) return;
        if (BUTTONS.includes(held[1])) {
          // A button held since before the pause is still the match's. Its repeats do not press
          // whichever button on the page has the keyboard (a held Enter would resume the match there
          // and then). Pressed afresh it is the page's, and does nothing in the match.
          if (event.repeat && this.keys.has(event.code)) event.preventDefault();
        } else {
          // A direction or sprint key pressed now and still down when play carries on counts from
          // then: nothing more will be heard from it once the key that resumes the match is pressed.
          this.keys.add(event.code);
        }
        return;
      }
      if (event.code === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        // In play there is nothing on the page to tab to. The keyboard would go to the browser's own
        // toolbar and the game would stop answering.
        event.preventDefault();
        return;
      }
      const hit = this.codes.get(event.code);
      if (!hit || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      if (this.keys.has(event.code)) return;
      const [player, action] = hit;
      // A repeat of a key this page has as up: it was let go of on the player's behalf (the window lost
      // the keyboard, Command was pressed) while still held down. Running carries on; a button has to
      // be pressed again.
      if (event.repeat && BUTTONS.includes(action)) return;
      const was = this.held(player, action);
      this.keys.add(event.code);
      this.device[player] = "keys";
      if (!was) this.press(player, action);
    };
    this.onKeyUp = (event) => {
      if (isCommand(event)) {
        this.releaseKeys();
        return;
      }
      const hit = this.codes.get(event.code);
      if (!hit || !this.keys.has(event.code)) return;
      this.keys.delete(event.code);
      const [player, action] = hit;
      if (!this.held(player, action)) this.release(player, action);
    };
    // Keys released while the window is elsewhere never send a key-up.
    this.onBlur = () => this.releaseKeys();
    target.addEventListener("keydown", this.onKeyDown);
    target.addEventListener("keyup", this.onKeyUp);
    target.addEventListener("blur", this.onBlur);
  }

  /** Let go of every key that is down. */
  releaseKeys() {
    for (const code of [...this.keys]) this.onKeyUp({ code });
  }

  /**
   * Whether the match is taking input. While it is not (paused, or over) the keyboard belongs to the
   * page, and nothing pressed in that time is waiting for the match when it carries on. What was
   * already held when it stopped is still held when it carries on.
   */
  setLive(live) {
    if (this.live === Boolean(live)) return;
    this.live = Boolean(live);
    if (this.live) {
      // A controller button held down through the pause is not a new press.
      this.padSync = true;
      return;
    }
    // Keys that are down stay down. Whoever is running when the pause starts is still running when it
    // ends: a held key says nothing more once another key (the pause key) has been pressed, so letting
    // go of it here would leave the player standing still until the key was pressed again. A key let
    // go of during the pause still reports it, and a window that loses the keyboard lets go of them all.
    // A press from the same instant as the pause is dropped. Letting go of a shot still counts, so a
    // shot let go of during the pause is struck when play carries on.
    for (const edges of this.edges) for (const k of Object.keys(edges)) if (k !== "shootUp") edges[k] = false;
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
    if (down && !this.live) return;
    this.virtual[action] = Boolean(down);
    if (down) this.device[0] = "touch";
    if (down) this.press(0, action);
    else this.release(0, action);
  }

  // ---------------------------------------------------------------- reading

  /**
   * Which controller each person has. Once somebody has one it stays theirs: if it goes to sleep or is
   * unplugged, the other person's controller does not slide into its place. Somebody without one takes
   * the first controller that nobody is using.
   */
  assignPads(gamepads) {
    const usable = (slot) => {
      const gp = slot === null ? null : gamepads[slot];
      return gp && gp.connected && gp.mapping === "standard" ? gp : null;
    };
    const inUse = new Set(this.padSlot.filter((slot) => usable(slot)));
    return this.padSlot.map((slot, i) => {
      if (usable(slot)) return usable(slot);
      for (let s = 0; s < gamepads.length; s += 1) {
        if (!usable(s) || inUse.has(s)) continue;
        this.padSlot[i] = s;
        inUse.add(s);
        return usable(s);
      }
      return null;
    });
  }

  /** The pads as they stand now. Call `consumeEdges` once the engine has seen them. */
  read() {
    const gamepads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : [];
    const controllers = this.assignPads(gamepads);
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

      const gp = controllers[i];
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
          if (now && !heldBefore[b] && !this.padSync) this.press(i, b);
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
    this.padSync = false;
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
