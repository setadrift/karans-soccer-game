export class InputController {
  constructor(target = window) {
    this.target = target;
    this.keys = new Set();
    this.justPressed = new Set();
    this.justReleased = new Set();
    this.virtualAxis = { x: 0, y: 0, moving: false };
    this.virtualSprint = false;
    this.virtualJustPressed = new Set();
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
    target.addEventListener("keydown", this.handleKeyDown);
    target.addEventListener("keyup", this.handleKeyUp);
  }

  handleKeyDown(event) {
    if (!this.keys.has(event.key)) this.justPressed.add(event.key);
    this.keys.add(event.key);
  }

  handleKeyUp(event) {
    if (this.keys.has(event.key)) this.justReleased.add(event.key);
    this.keys.delete(event.key);
  }

  axis() {
    const left = this.keys.has("a") || this.keys.has("A") || this.keys.has("ArrowLeft");
    const right = this.keys.has("d") || this.keys.has("D") || this.keys.has("ArrowRight");
    const up = this.keys.has("w") || this.keys.has("W") || this.keys.has("ArrowUp");
    const down = this.keys.has("s") || this.keys.has("S") || this.keys.has("ArrowDown");
    const x = (right ? 1 : 0) - (left ? 1 : 0) + this.virtualAxis.x;
    const y = (down ? 1 : 0) - (up ? 1 : 0) + this.virtualAxis.y;
    const length = Math.hypot(x, y) || 1;
    return { x: x / length, y: y / length, moving: x !== 0 || y !== 0 };
  }

  snapshot() {
    const shootPressed = this.consume(" ") || this.consume("k") || this.consume("K") || this.consumeVirtual("shoot");
    const shootHeld = this.keys.has(" ") || this.keys.has("k") || this.keys.has("K");
    const shootReleased = this.consumeReleased(" ") || this.consumeReleased("k") || this.consumeReleased("K");
    return {
      axis: this.axis(),
      sprint: this.keys.has("Shift") || this.virtualSprint,
      pass: this.consume("j") || this.consume("J") || this.consumeVirtual("pass"),
      shoot: shootPressed,
      shootPressed,
      shootHeld,
      shootReleased,
      tackle: this.consume("l") || this.consume("L") || this.consumeVirtual("tackle"),
      debugToggle: this.consume("p") || this.consume("P"),
    };
  }

  consume(key) {
    if (!this.justPressed.has(key)) return false;
    this.justPressed.delete(key);
    return true;
  }

  consumeReleased(key) {
    if (!this.justReleased.has(key)) return false;
    this.justReleased.delete(key);
    return true;
  }

  consumeVirtual(action) {
    if (!this.virtualJustPressed.has(action)) return false;
    this.virtualJustPressed.delete(action);
    return true;
  }

  setVirtualAxis(x, y) {
    const length = Math.hypot(x, y) || 1;
    this.virtualAxis = { x: x / length, y: y / length, moving: x !== 0 || y !== 0 };
  }

  setVirtualSprint(active) {
    this.virtualSprint = Boolean(active);
  }

  pressVirtualAction(action) {
    this.virtualJustPressed.add(action);
  }

  endFrame() {
    this.justPressed.clear();
    this.justReleased.clear();
    this.virtualJustPressed.clear();
  }

  destroy() {
    this.target.removeEventListener("keydown", this.handleKeyDown);
    this.target.removeEventListener("keyup", this.handleKeyUp);
    this.keys.clear();
    this.justPressed.clear();
    this.justReleased.clear();
    this.virtualJustPressed.clear();
    this.virtualAxis = { x: 0, y: 0, moving: false };
    this.virtualSprint = false;
  }
}
