// Ball flight, bounce, roll, and collisions with the goals, nets and ad boards.
import { BALL, PITCH } from "../config.mjs";

const R = BALL.r;
const POST_X = PITCH.halfL - PITCH.postR;
const BAR_Y = PITCH.goalH + PITCH.postR;
const POST_Z = PITCH.goalHalfW + PITCH.postR;
const FRAME_HIT = R + PITCH.postR;

export function createBall() {
  return {
    x: 0, y: R, z: 0,
    px: 0, py: R, pz: 0,
    vx: 0, vy: 0, vz: 0,
    wx: 0, wy: 0, wz: 0,
    decel: BALL.roll,
  };
}

export function placeBall(b, x, z, y = R) {
  b.x = b.px = x;
  b.y = b.py = y;
  b.z = b.pz = z;
  b.vx = b.vy = b.vz = 0;
  b.wx = b.wy = b.wz = 0;
  b.decel = BALL.roll;
}

/** Gravity, drag and the sideways or upward pull from spin. */
export function flyStep(b, h) {
  const k = BALL.drag * Math.hypot(b.vx, b.vy, b.vz);
  const m = BALL.magnus;
  const ax = -k * b.vx + m * (b.wy * b.vz - b.wz * b.vy);
  const ay = -k * b.vy + m * (b.wz * b.vx - b.wx * b.vz) - BALL.gravity;
  const az = -k * b.vz + m * (b.wx * b.vy - b.wy * b.vx);
  b.x += (b.vx + ax * h * 0.5) * h;
  b.y += (b.vy + ay * h * 0.5) * h;
  b.z += (b.vz + az * h * 0.5) * h;
  b.vx += ax * h;
  b.vy += ay * h;
  b.vz += az * h;
  const spin = 1 - 0.3 * h;
  b.wx *= spin;
  b.wy *= spin;
  b.wz *= spin;
}

function rollStep(b, h) {
  const sp = Math.hypot(b.vx, b.vz);
  b.y = R;
  b.vy = 0;
  if (sp < 1e-4) {
    b.vx = b.vz = 0;
    b.wx = b.wy = b.wz = 0;
    return;
  }
  const next = Math.max(0, sp - (b.decel + BALL.drag * sp * sp) * h);
  const s = next / sp;
  // Sidespin still bends a rolling ball a little.
  const bend = b.wy * 0.0011 * h;
  const vx = (b.vx + b.vz * bend) * s;
  const vz = (b.vz - b.vx * bend) * s;
  b.x += (b.vx + vx) * 0.5 * h;
  b.z += (b.vz + vz) * 0.5 * h;
  b.vx = vx;
  b.vz = vz;
  b.wx = vz / R;
  b.wz = -vx / R;
  b.wy *= 1 - 1.6 * h;
}

function bounce(b, emit) {
  const impact = -b.vy;
  b.y = R;
  const e = impact > 1 ? BALL.bounce : BALL.bounce * 0.7;
  const ux = b.vx + b.wz * R;
  const uz = b.vz - b.wx * R;
  const u = Math.hypot(ux, uz);
  if (u > 1e-4) {
    const grip = Math.min(0.4, (BALL.friction * (1 + e) * impact) / u);
    const dx = -ux * grip;
    const dz = -uz * grip;
    b.vx += dx;
    b.vz += dz;
    b.wz += dx / (0.667 * R);
    b.wx -= dz / (0.667 * R);
  }
  b.vy = impact * e < 0.45 ? 0 : impact * e;
  if (emit && impact > 1.6) emit("bounce", b.x, b.y, b.z, impact);
}

function hitFrame(b, nx, ny, nz, depth, emit) {
  const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  b.x += nx * depth;
  b.y += ny * depth;
  b.z += nz * depth;
  if (vn >= 0) return;
  const j = -(1 + 0.62) * vn;
  b.vx += nx * j;
  b.vy += ny * j;
  b.vz += nz * j;
  if (emit && vn < -1.5) emit("post", b.x, b.y, b.z, -vn);
}

function collideGoal(b, side, emit) {
  const lx = b.x * side;
  if (lx < PITCH.halfL - 0.6 || lx > PITCH.halfL + PITCH.goalDepth + 0.6) return;
  if (Math.abs(b.z) > PITCH.goalHalfW + 0.6 || b.y > PITCH.goalH + 0.6) return;

  const gx = POST_X * side;
  if (b.y < BAR_Y) {
    for (let s = -1; s <= 1; s += 2) {
      const dx = b.x - gx;
      const dz = b.z - s * POST_Z;
      const d = Math.hypot(dx, dz);
      if (d < FRAME_HIT && d > 1e-6) hitFrame(b, dx / d, 0, dz / d, FRAME_HIT - d, emit);
    }
  }
  if (Math.abs(b.z) < POST_Z) {
    const dx = b.x - gx;
    const dy = b.y - BAR_Y;
    const d = Math.hypot(dx, dy);
    if (d < FRAME_HIT && d > 1e-6) hitFrame(b, dx / d, dy / d, 0, FRAME_HIT - d, emit);
  }

  // Netting: soft walls that swallow most of the ball's speed from either side.
  const depth = b.x * side - PITCH.halfL;
  const was = b.px * side - PITCH.halfL;
  if (depth <= 0.02) return;
  const W = PITCH.goalHalfW;
  const H = PITCH.goalH;
  const D = PITCH.goalDepth;
  const speed = Math.hypot(b.vx, b.vy, b.vz);
  let hit = false;
  if (Math.abs(b.z) < W + R && b.y < H + R) {
    const inside = was < D - R * 0.5;
    if (inside && depth > D - R) {
      b.x = side * (PITCH.halfL + D - R);
      b.vx *= -0.06;
      hit = true;
    } else if (!inside && depth < D + R && b.vx * side < 0) {
      b.x = side * (PITCH.halfL + D + R);
      b.vx *= -0.1;
      hit = true;
    }
  }
  if (depth < D && b.y < H + R) {
    const az = Math.abs(b.z);
    const wz = Math.abs(b.pz);
    const s = Math.sign(b.z) || 1;
    if (wz <= W - R * 0.5 && az > W - R) {
      b.z = s * (W - R);
      b.vz *= -0.06;
      hit = true;
    } else if (wz >= W + R * 0.5 && az < W + R) {
      b.z = s * (W + R);
      b.vz *= -0.12;
      hit = true;
    }
  }
  if (depth < D && Math.abs(b.z) < W) {
    if (b.py <= H - R * 0.5 && b.y > H - R) {
      b.y = H - R;
      b.vy *= -0.06;
      hit = true;
    } else if (b.py >= H + R * 0.5 && b.y < H + R) {
      b.y = H + R;
      b.vy *= -0.15;
      hit = true;
    }
  }
  if (hit) {
    b.vx *= 0.55;
    b.vz *= 0.55;
    if (b.vy > 0) b.vy *= 0.4;
    if (emit && speed > 1.5) emit("net", b.x, b.y, b.z, speed);
  }
}

function collideBoards(b, emit) {
  const lx = PITCH.halfL + PITCH.runoffX - R;
  const lz = PITCH.halfW + PITCH.runoffZ - R;
  const far = 3.2;
  if (Math.abs(b.x) > lx) {
    const s = Math.sign(b.x);
    const low = b.y < 1.05 && Math.abs(b.px) <= lx + 0.4;
    if (low && b.vx * s > 0) {
      b.x = s * lx;
      if (emit && Math.abs(b.vx) > 2) emit("board", b.x, b.y, b.z, Math.abs(b.vx));
      b.vx *= -0.42;
    } else if (Math.abs(b.x) > lx + far) {
      b.x = s * (lx + far);
      b.vx *= -0.2;
    }
  }
  if (Math.abs(b.z) > lz) {
    const s = Math.sign(b.z);
    const low = b.y < 1.05 && Math.abs(b.pz) <= lz + 0.4;
    if (low && b.vz * s > 0) {
      b.z = s * lz;
      if (emit && Math.abs(b.vz) > 2) emit("board", b.x, b.y, b.z, Math.abs(b.vz));
      b.vz *= -0.42;
    } else if (Math.abs(b.z) > lz + far) {
      b.z = s * (lz + far);
      b.vz *= -0.2;
    }
  }
}

/** Advance the ball by dt. `emit(type, x, y, z, strength)` reports bounces, post hits and net hits. */
export function stepBall(b, dt, emit) {
  b.px = b.x;
  b.py = b.y;
  b.pz = b.z;
  const speed = Math.hypot(b.vx, b.vy, b.vz);
  const n = Math.max(1, Math.ceil((speed * dt) / 0.075));
  const h = dt / n;
  for (let i = 0; i < n; i += 1) {
    if (b.y <= R + 0.002 && Math.abs(b.vy) < 0.12) rollStep(b, h);
    else {
      flyStep(b, h);
      if (b.y < R && b.vy < 0) bounce(b, emit);
    }
    if (b.x > PITCH.halfL - 0.6) collideGoal(b, 1, emit);
    else if (b.x < -PITCH.halfL + 0.6) collideGoal(b, -1, emit);
    collideBoards(b, emit);
  }
}

const ghost = createBall();

/** Where a free ball will be over the next few seconds. Used by everyone who wants to reach it. */
export class BallPath {
  constructor(samples = 72, spacing = 0.05) {
    this.n = samples;
    this.dt = spacing;
    this.x = new Float32Array(samples);
    this.y = new Float32Array(samples);
    this.z = new Float32Array(samples);
    this.speed = new Float32Array(samples);
  }

  compute(ball) {
    Object.assign(ghost, ball);
    const h = this.dt / 3;
    for (let i = 0; i < this.n; i += 1) {
      this.x[i] = ghost.x;
      this.y[i] = ghost.y;
      this.z[i] = ghost.z;
      this.speed[i] = Math.hypot(ghost.vx, ghost.vz);
      for (let k = 0; k < 3; k += 1) {
        if (ghost.y <= R + 0.002 && Math.abs(ghost.vy) < 0.12) rollStep(ghost, h);
        else {
          flyStep(ghost, h);
          if (ghost.y < R && ghost.vy < 0) bounce(ghost, null);
        }
      }
    }
  }
}
