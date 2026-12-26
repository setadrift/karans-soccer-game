// The footballers: a jointed body for each one, posed every frame from what the engine says they are doing.
//
// Bodies are built from a handful of shapes (thigh, shin, torso...) drawn once per player in a single
// batch each, so twenty-two players cost about a dozen draw calls. Local space: +y up, +z the way the
// player faces, +x their left. Angles are radians; a positive hip, shoulder or elbow angle swings the
// limb forward, a positive knee angle bends it back.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { angleDelta, clamp, clamp01, damp, headingOf, lerp, smooth01 } from "../math.mjs";
import { buildSkins, skinCell } from "./PlayerSkins.mjs";

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

// Body measurements in metres for a 1.80 m player.
const HIP_HALF = 0.095;
const THIGH = 0.42;
const SHIN = 0.415;
const ANKLE = 0.085;
const STAND = THIGH + SHIN + ANKLE;
const WAIST = 0.06;
const SHOULDER_Y = 0.47;
const SHOULDER_HALF = 0.185;
const NECK_Y = 0.53;
const HEAD_Y = 0.158;
const UPPER_ARM = 0.285;
const FOREARM = 0.25;
const HEAD_SCALE = 1.08; // a touch bigger than life, so faces read from the stands

// Joint angles through one full stride, sixteen samples from the moment the right foot lands.
const GAIT_DEG = {
  sprint: {
    hip: [42, 36, 20, 2, -10, -12, -2, 18, 42, 62, 76, 84, 84, 76, 62, 50],
    knee: [22, 32, 36, 28, 22, 44, 84, 112, 126, 122, 104, 80, 56, 36, 22, 17],
    ankle: [2, 14, 18, 4, -22, -26, -16, -6, 2, 6, 8, 8, 6, 4, 2, 0],
  },
  jog: {
    hip: [32, 30, 24, 14, 4, -6, -12, -8, 4, 18, 30, 40, 44, 44, 40, 35],
    knee: [14, 28, 38, 40, 34, 24, 22, 40, 66, 86, 94, 86, 66, 42, 22, 12],
    ankle: [4, 8, 18, 24, 22, 8, -16, -20, -12, -4, 2, 6, 8, 8, 6, 4],
  },
  walk: {
    hip: [28, 26, 21, 15, 9, 3, -3, -8, -10, -7, 2, 14, 24, 30, 31, 29],
    knee: [4, 12, 18, 16, 11, 7, 5, 8, 17, 33, 50, 61, 56, 38, 16, 4],
    ankle: [0, -5, -1, 4, 7, 9, 11, 10, 3, -10, -17, -9, -2, 1, 1, 0],
  },
};
const GAIT = {};
for (const [name, set] of Object.entries(GAIT_DEG)) {
  GAIT[name] = {};
  for (const [joint, list] of Object.entries(set)) GAIT[name][joint] = Float32Array.from(list, (v) => v * DEG);
  GAIT[name].hipMean = GAIT[name].hip.reduce((a, b) => a + b, 0) / 16;
}

function sample(table, phase) {
  const f = (phase - Math.floor(phase)) * 16;
  const i = Math.floor(f);
  const t = f - i;
  const p0 = table[(i + 15) & 15];
  const p1 = table[i & 15];
  const p2 = table[(i + 1) & 15];
  const p3 = table[(i + 2) & 15];
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}

/** Value at `t` on a curve given as [time, value] pairs, eased between them. */
function curve(t, keys) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i += 1) {
    if (t <= keys[i][0]) {
      const [t0, v0] = keys[i - 1];
      const [t1, v1] = keys[i];
      return v0 + (v1 - v0) * smooth01((t - t0) / (t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}

// ---------------------------------------------------------------- poses

const POSE_KEYS = [
  "yaw", "pitch", "roll", "spine", "twist", "bend", "headYaw", "headPitch",
  "hipR", "hipL", "abdR", "abdL", "kneeR", "kneeL", "ankR", "ankL",
  "shR", "shL", "outR", "outL", "elbR", "elbL",
  "ground", "height", "air", "lift",
];

function newPose() {
  const pose = {};
  for (const k of POSE_KEYS) pose[k] = 0;
  return rest(pose);
}

/** Standing still. `ground` 1 keeps the lowest foot on the grass; 0 puts the hips at `height` instead. */
function rest(pose) {
  for (const k of POSE_KEYS) pose[k] = 0;
  pose.hipR = pose.hipL = 3 * DEG;
  pose.kneeR = pose.kneeL = 7 * DEG;
  pose.ankR = pose.ankL = 3 * DEG;
  pose.shR = pose.shL = 3 * DEG;
  pose.outR = pose.outL = 9 * DEG;
  pose.elbR = pose.elbL = 16 * DEG;
  pose.ground = 1;
  pose.height = STAND;
  return pose;
}

function mix(out, a, b, w) {
  for (const k of POSE_KEYS) out[k] = a[k] + (b[k] - a[k]) * w;
  return out;
}

const KICK_HIP = [[0, 4], [0.5, -34], [1, 24], [1.4, 66], [2, 10]];
const KICK_KNEE = [[0, 12], [0.5, 98], [1, 30], [1.4, 12], [2, 14]];
const KICK_STAND_HIP = [[0, 6], [1, -8], [2, 2]];
const KICK_STAND_KNEE = [[0, 14], [1, 24], [2, 10]];
const KICK_SPINE = [[0, 3], [0.5, -7], [1, 5], [1.4, 15], [2, 4]];
const KICK_TWIST = [[0, 0], [0.5, -14], [1, 4], [1.4, 16], [2, 0]];
const KICK_SIZE = { pass: 0.5, through: 0.58, lob: 0.85, cross: 0.92, clear: 1, shot: 1, punt: 1.05 };

const TACKLE_HIP = [[0, 12], [0.25, 62], [0.6, 46], [1, 10]];
const TACKLE_KNEE = [[0, 30], [0.25, 8], [0.6, 16], [1, 10]];

function runPose(P, gait, speed, forward, sideways) {
  rest(P);
  const along = speed > 0.3 ? forward / speed : 1;
  const across = speed > 0.3 ? Math.abs(sideways) / speed : 0;
  let walk = 0;
  let jog = 0;
  let sprint = 0;
  let amp = 1;
  if (speed < 1.7) {
    walk = 1;
    amp = speed / 1.7;
  } else if (speed < 4.3) {
    jog = (speed - 1.7) / 2.6;
    walk = 1 - jog;
  } else {
    sprint = clamp01((speed - 4.3) / 3.7);
    jog = 1 - sprint;
  }
  // Going backwards plays the stride in reverse; going sideways swaps the swing for a shuffle.
  const phase = along >= 0 ? gait : -gait;
  const swing = Math.abs(along);
  const lift = lerp(0.5, 1, swing);
  const blend = (joint, ph) => walk * sample(GAIT.walk[joint], ph) + jog * sample(GAIT.jog[joint], ph) + sprint * sample(GAIT.sprint[joint], ph);
  const mean = walk * GAIT.walk.hipMean + jog * GAIT.jog.hipMean + sprint * GAIT.sprint.hipMean;
  const hipR = blend("hip", phase);
  const hipL = blend("hip", phase + 0.5);
  P.hipR = lerp(P.hipR, mean + (hipR - mean) * swing, amp);
  P.hipL = lerp(P.hipL, mean + (hipL - mean) * swing, amp);
  P.kneeR = lerp(P.kneeR, blend("knee", phase) * lift, amp);
  P.kneeL = lerp(P.kneeL, blend("knee", phase + 0.5) * lift, amp);
  P.ankR = lerp(P.ankR, blend("ankle", phase) * swing, amp);
  P.ankL = lerp(P.ankL, blend("ankle", phase + 0.5) * swing, amp);
  const step = Math.sin(gait * TAU);
  P.abdR = P.abdL = across * amp * (7 + 13 * step) * DEG;

  // Arms swing against the legs; the faster the run, the more the elbows bend.
  const arm = (walk * 0.85 + jog * 0.9 + sprint * 0.78) * amp * lerp(0.5, 1, swing);
  const elbow = (walk * 20 + jog * 84 + sprint * 96) * DEG;
  P.shR = 4 * DEG + (hipL - mean) * arm;
  P.shL = 4 * DEG + (hipR - mean) * arm;
  P.elbR = lerp(P.elbR, elbow + (hipL - mean) * 0.3, amp);
  P.elbL = lerp(P.elbL, elbow + (hipR - mean) * 0.3, amp);
  P.outR = P.outL = (9 + (jog + sprint) * 4) * DEG;
  P.spine = (walk * 3 + jog * 7 + sprint * 13) * DEG * amp * along;
  P.twist = -(hipR - hipL) * 0.13 * amp;
  P.headPitch = -P.spine * 0.55;

  // Runners leave the ground between steps; without this the hips would sink to keep a foot down.
  const run = jog + sprint;
  if (run > 0) {
    const base = (jog * 0.888 + sprint * 0.878) / run;
    const bounce = (jog * 0.034 + sprint * 0.03) / run;
    P.air = base + bounce * Math.cos(2 * TAU * (gait - 0.38)) - (1 - clamp01(run * 1.6)) * 0.09;
  } else P.air = 0;
  return P;
}

const A = newPose();
const B = newPose();

export class Players {
  constructor(sim) {
    this.count = sim.players.length;
    this.group = new THREE.Group();
    this.state = sim.players.map(() => ({ lean: 0, drive: 0, look: 0, spd: 0, cheer: Math.random() * 10 }));
    this.pose = sim.players.map(() => newPose());
    this.scale = sim.players.map((p) => clamp((p.info.look?.height || 1), 0.9, 1.1));
    this.hairSize = sim.players.map((p) => HAIR_SIZE[p.info.look?.hairStyle] ?? 1.07);
    this.keeper = sim.players.map((p) => p.role === "G");
    this.curly = sim.players.map((p) => CURLY.has(p.info.look?.hairStyle));
    this.extras = sim.players.map(() => []); // [mesh, index, kind] for buns, mohawks, headbands, armbands
    this.build(sim);
  }

  build(sim) {
    const plain = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const skins = buildSkins(sim);
    this.textures = [skins.shirts, skins.faces];
    this.materials = [plain, cellMaterial(skins.shirts), cellMaterial(skins.faces)];
    const n = this.count;
    const make = (geometry, copies, material = plain, count = n * copies) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceMatrix.array.fill(0);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    };
    const G = bodyGeometry();
    // Each player's shirt and face come from their own square of the shared textures.
    const cells = new Float32Array(n * 2);
    for (let i = 0; i < n; i += 1) cells.set(skinCell(i).slice(0, 2), i * 2);
    G.torso.setAttribute("cell", new THREE.InstancedBufferAttribute(cells, 2));
    G.head.setAttribute("cell", new THREE.InstancedBufferAttribute(cells, 2));
    this.parts = {
      pelvis: make(G.pelvis, 1), torso: make(G.torso, 1, this.materials[1]), head: make(G.head, 1, this.materials[2]),
      hair: make(G.hair, 1), curls: make(G.curls, 1),
      armU: make(G.armU, 2), sleeve: make(G.sleeve, 2), armL: make(G.armL, 2), hand: make(G.hand, 2),
      thigh: make(G.thigh, 2), shorts: make(G.shorts, 2),
      shin: make(G.shin, 2), foot: make(G.foot, 2),
    };
    const color = new THREE.Color();
    const paint = (mesh, index, hex) => mesh.setColorAt(index, color.set(hex));

    // Extras only some players have: one small batch per kind.
    const wearers = { bun: [], ridge: [], band: [], armband: [] };
    sim.players.forEach((p, i) => {
      const look = p.info.look;
      if (look.hairStyle === "topknot") wearers.bun.push([i, look.hair]);
      if (look.hairStyle === "mohawk") wearers.ridge.push([i, look.hair]);
      if (look.hairStyle === "headband-curls" || look.headband) wearers.band.push([i, look.headband || "#f4f4f0"]);
      if (p.info.captain) wearers.armband.push([i, "#ffd21f"]);
    });
    this.extraMeshes = [];
    for (const [kind, list] of Object.entries(wearers)) {
      if (!list.length) continue;
      const mesh = make(G[kind], 1, plain, list.length);
      list.forEach(([i, hex], k) => {
        this.extras[i].push([mesh, k, kind]);
        paint(mesh, k, hex);
      });
      mesh.instanceColor.needsUpdate = true;
      this.extraMeshes.push(mesh);
    }

    sim.players.forEach((p, i) => {
      const team = sim.teams[p.team];
      const keeper = p.role === "G";
      const kit = keeper ? team.kit.keeper : team.kit;
      const look = p.info.look;
      const boots = p.id % 4 === 1 ? "#f1f1ee" : p.id % 5 === 2 ? "#d8372c" : "#15171c";
      paint(this.parts.pelvis, i, kit.shorts);
      paint(this.parts.hair, i, look.hair);
      paint(this.parts.curls, i, look.hair);
      for (let s = 0; s < 2; s += 1) {
        // Keepers wear long sleeves and gloves.
        paint(this.parts.armU, i * 2 + s, keeper ? kit.sleeve : look.skin);
        paint(this.parts.sleeve, i * 2 + s, kit.sleeve);
        paint(this.parts.armL, i * 2 + s, keeper ? kit.sleeve : look.skin);
        paint(this.parts.hand, i * 2 + s, keeper ? "#f2f2ee" : look.skin);
        paint(this.parts.thigh, i * 2 + s, look.skin);
        paint(this.parts.shorts, i * 2 + s, kit.shorts);
        paint(this.parts.shin, i * 2 + s, kit.socks);
        paint(this.parts.foot, i * 2 + s, boots);
      }
    });
    for (const mesh of Object.values(this.parts)) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  /** Pose everyone. `alpha` is how far we are between the engine's last two steps. */
  update(sim, alpha, dt, time) {
    const ball = sim.ball;
    const bx = lerp(ball.px, ball.x, alpha);
    const bz = lerp(ball.pz, ball.z, alpha);
    for (let i = 0; i < this.count; i += 1) {
      const p = sim.players[i];
      if (p.off) {
        this.hide(i);
        continue;
      }
      const st = this.state[i];
      const x = lerp(p.px, p.x, alpha);
      const y = lerp(p.py, p.y, alpha);
      const z = lerp(p.pz, p.z, alpha);
      const heading = p.ph + angleDelta(p.ph, p.heading) * alpha;
      const gait = lerp(p.pg, p.gait, alpha);
      const sin = Math.sin(heading);
      const cos = Math.cos(heading);
      const forward = p.vx * sin + p.vz * cos;
      const sideways = p.vx * cos - p.vz * sin;

      const P = this.pose[i];
      runPose(P, gait, p.spd, forward, sideways);

      // Lean into turns and into hard acceleration.
      const act = p.act;
      const upright = !act || act.type === "kick" || act.type === "runup";
      st.lean = damp(st.lean, upright ? clamp(-p.turn * p.spd * 0.02, -0.3, 0.3) : 0, 9, dt);
      const accel = dt > 0 ? (p.spd - st.spd) / dt : 0;
      st.spd = p.spd;
      st.drive = damp(st.drive, upright ? clamp(accel * 0.014, -0.1, 0.2) : 0, 7, dt);
      P.roll += st.lean;
      P.spine += st.drive;

      // Eyes on the ball.
      const want = clamp(angleDelta(heading, headingOf(bx - x, bz - z)), -1.15, 1.15) * 0.8;
      st.look = damp(st.look, want, 8, dt);
      P.headYaw = st.look - P.twist;

      this.overlay(sim, p, P, st, heading, time);
      this.solve(i, P, x, y, z, heading, this.scale[i]);
    }
    for (const mesh of Object.values(this.parts)) mesh.instanceMatrix.needsUpdate = true;
    for (const mesh of this.extraMeshes) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Whatever the player is doing on top of running: kicking, sliding, diving, celebrating. */
  overlay(sim, p, P, st, heading, time) {
    const a = p.act;
    const right = (v) => (v >= 0 ? "R" : "L");
    const other = (side) => (side === "R" ? "L" : "R");

    if (!a) {
      if (sim.held === p.id) {
        // Keeper with the ball in both hands, or a thrower waiting with it over their head.
        const over = sim.set?.kind === "throw";
        rest(A);
        mix(A, P, A, 0);
        A.shR = A.shL = (over ? 168 : 22) * DEG;
        A.elbR = A.elbL = (over ? 28 : 76) * DEG;
        A.outR = A.outL = (over ? 4 : 2) * DEG;
        if (over) A.spine = -5 * DEG;
        mix(P, P, A, 1);
      } else if (sim.phase === "goal" && sim.scorer) {
        const happy = sim.scorer.team === p.team ? !sim.scorer.own : sim.scorer.own;
        const w = smooth01(sim.t / 0.5);
        if (happy && p.role !== "G") {
          const pump = Math.sin(time * 9 + st.cheer);
          P.shR = lerp(P.shR, (158 + pump * 12) * DEG, w);
          P.shL = lerp(P.shL, (158 - pump * 12) * DEG, w);
          P.outR = P.outL = lerp(P.outR, 24 * DEG, w);
          P.elbR = P.elbL = lerp(P.elbR, 14 * DEG, w);
          P.spine = lerp(P.spine, -4 * DEG, w);
        } else if (!happy) {
          P.headPitch = lerp(P.headPitch, 24 * DEG, w);
          P.spine = lerp(P.spine, 9 * DEG, w);
          P.headYaw *= 1 - w;
        }
      }
      return;
    }

    if (a.type === "kick") {
      const k = right(a.foot);
      const s = other(k);
      const tau = a.t < a.at ? a.t / a.at : 1 + clamp01((a.t - a.at) / (a.end - a.at));
      const size = (KICK_SIZE[a.kind] ?? 0.7) * lerp(0.8, 1.08, clamp01(a.power ?? 0.6));
      const side = k === "R" ? 1 : -1;
      mix(A, P, P, 0);
      A[`hip${k}`] = curve(tau, KICK_HIP) * DEG * size;
      A[`knee${k}`] = curve(tau, KICK_KNEE) * DEG * lerp(0.75, 1, size);
      A[`ank${k}`] = -14 * DEG;
      A[`hip${s}`] = curve(tau, KICK_STAND_HIP) * DEG;
      A[`knee${s}`] = curve(tau, KICK_STAND_KNEE) * DEG;
      A[`ank${s}`] = 6 * DEG;
      A.spine = curve(tau, KICK_SPINE) * DEG * size;
      A.twist = curve(tau, KICK_TWIST) * DEG * size * side;
      A[`out${s}`] = lerp(14, 58, size) * DEG;
      A[`sh${s}`] = lerp(0, -22, size) * DEG * (tau < 1 ? tau : 2 - tau) + 10 * DEG;
      A[`elb${s}`] = 22 * DEG;
      A[`sh${k}`] = -24 * DEG * size;
      A[`out${k}`] = 18 * DEG;
      A.air = 0;
      const w = Math.min(1, a.t / Math.max(0.03, a.at * 0.55)) * (1 - smooth01((tau - 1.5) / 0.5));
      mix(P, P, A, w);
      return;
    }

    if (a.type === "tackle") {
      const k = right(a.foot);
      const s = other(k);
      const tau = clamp01(a.t / a.end);
      mix(A, P, P, 0);
      A[`hip${k}`] = curve(tau, TACKLE_HIP) * DEG;
      A[`knee${k}`] = curve(tau, TACKLE_KNEE) * DEG;
      A[`hip${s}`] = -24 * DEG;
      A[`knee${s}`] = 42 * DEG;
      A.spine = 17 * DEG;
      A.outR = A.outL = 34 * DEG;
      A.air = 0;
      mix(P, P, A, Math.min(1, tau * 7) * (1 - smooth01((tau - 0.68) / 0.32)));
      return;
    }

    if (a.type === "slide") {
      const k = right(a.foot);
      const s = other(k);
      const down = smooth01(a.t / 0.17) * (1 - smooth01((a.t - (a.end - 0.38)) / 0.36));
      rest(A);
      A.ground = 0;
      A.height = 0.17;
      // Down on the hip of the trailing leg, leading leg stretched out, one hand to the grass behind.
      A.pitch = -68 * DEG;
      A.roll = -a.foot * 17 * DEG;
      A[`hip${k}`] = 30 * DEG;
      A[`knee${k}`] = 4 * DEG;
      A[`ank${k}`] = -24 * DEG;
      A[`hip${s}`] = 66 * DEG;
      A[`knee${s}`] = 112 * DEG;
      A.spine = 28 * DEG;
      A.bend = a.foot * 8 * DEG;
      A[`sh${s}`] = -64 * DEG;
      A[`out${s}`] = 30 * DEG;
      A[`elb${s}`] = 10 * DEG;
      A[`sh${k}`] = 18 * DEG;
      A[`out${k}`] = 58 * DEG;
      A[`elb${k}`] = 38 * DEG;
      A.headPitch = 14 * DEG;
      mix(P, P, A, down);
      return;
    }

    if (a.type === "fall") {
      const facing = a.dx * Math.sin(heading) + a.dz * Math.cos(heading) >= 0 ? 1 : -1;
      const down = smooth01(a.t / 0.3) * (1 - smooth01((a.t - (a.end - 0.5)) / 0.45));
      rest(A);
      A.ground = 0;
      A.height = 0.2;
      A.pitch = facing * 80 * DEG;
      A.hipR = 6 * DEG;
      A.hipL = 18 * DEG;
      A.kneeR = 14 * DEG;
      A.kneeL = 34 * DEG;
      A.shR = A.shL = (facing > 0 ? 142 : 30) * DEG;
      A.outR = A.outL = 28 * DEG;
      A.elbR = A.elbL = 34 * DEG;
      A.headPitch = -facing * 18 * DEG;
      mix(P, P, A, down);
      return;
    }

    if (a.type === "dive") {
      rest(A);
      if (a.standing) {
        // A save made on the feet: hands go to the ball.
        const reach = clamp01((a.y - 0.5) / 1.7);
        const lowSide = a.side > 0 ? "L" : "R";
        A.shR = A.shL = lerp(24, 168, reach) * DEG;
        A.elbR = A.elbL = lerp(40, 10, reach) * DEG;
        A[`out${lowSide}`] = lerp(40, 12, reach) * DEG;
        A.kneeR = A.kneeL = lerp(34, 8, reach) * DEG;
        A.hipR = A.hipL = lerp(26, 2, reach) * DEG;
        A.spine = lerp(16, -4, reach) * DEG;
        const w = Math.min(1, a.t / Math.max(0.05, a.at * 0.7)) * (1 - smooth01((a.t - a.at - 0.2) / 0.3));
        mix(P, P, A, w);
        return;
      }
      const go = smooth01(a.t / Math.max(0.08, a.at));
      const up = smooth01((a.t - (a.end - 0.42)) / 0.4);
      // Low shots are saved lying flat; for high ones the body stays more upright and the arms reach.
      const fallen = Math.max(0, a.t - a.at);
      const reach = lerp(84, 52, clamp01((a.y - 0.5) / 1.7));
      const tilt = lerp(reach, 86, smooth01(fallen / 0.4)) * DEG;
      const target = Math.max(0.24, a.y - 1.1 * Math.cos(reach * DEG));
      const height = a.t < a.at ? lerp(0.9, target, go) : Math.max(0.24, target - 4.4 * fallen * fallen);
      A.ground = 0;
      A.height = height;
      A.roll = -a.side * tilt;
      A.shR = A.shL = 166 * DEG;
      A.outR = A.outL = 8 * DEG;
      A.elbR = A.elbL = 8 * DEG;
      A.hipR = 6 * DEG;
      A.hipL = 16 * DEG;
      A.kneeR = 16 * DEG;
      A.kneeL = 34 * DEG;
      A.headYaw = 0;
      mix(P, P, A, Math.min(1, go * 1.4) * (1 - up));
      return;
    }

    if (a.type === "claim") {
      const w = Math.min(1, a.t / Math.max(0.05, a.at * 0.6)) * (1 - smooth01((a.t - a.at - 0.18) / 0.3));
      mix(A, P, P, 0);
      A.shR = A.shL = 166 * DEG;
      A.elbR = A.elbL = 12 * DEG;
      A.outR = A.outL = 6 * DEG;
      A.spine = -5 * DEG;
      A.kneeR = 26 * DEG;
      A.hipR = 22 * DEG;
      mix(P, P, A, w);
      return;
    }

    if (a.type === "throw") {
      const u = clamp01(a.t / a.at);
      const v = clamp01((a.t - a.at) / Math.max(0.05, a.end - a.at));
      rest(A);
      if (a.kind === "throwin") {
        A.shR = A.shL = (a.t < a.at ? lerp(172, 118, u * u) : lerp(118, 40, v)) * DEG;
        A.elbR = A.elbL = (a.t < a.at ? lerp(46, 8, u) : 12) * DEG;
        A.outR = A.outL = 3 * DEG;
        A.spine = (a.t < a.at ? lerp(-16, 12, u * u) : 12) * DEG;
        A.kneeR = A.kneeL = 16 * DEG;
        A.hipR = A.hipL = 10 * DEG;
      } else if (a.kind === "roll") {
        A.hipR = 64 * DEG;
        A.kneeR = 78 * DEG;
        A.hipL = 10 * DEG;
        A.kneeL = 62 * DEG;
        A.spine = 44 * DEG;
        A.shR = (a.t < a.at ? lerp(-40, 30, u) : 44) * DEG;
        A.elbR = 6 * DEG;
        A.shL = 20 * DEG;
        A.elbL = 50 * DEG;
        A.headPitch = -30 * DEG;
      } else {
        A.shR = (a.t < a.at ? lerp(205, 120, u * u) : lerp(120, 30, v)) * DEG;
        A.elbR = 10 * DEG;
        A.outR = 12 * DEG;
        A.shL = (a.t < a.at ? lerp(80, 30, u) : 10) * DEG;
        A.elbL = 20 * DEG;
        A.twist = (a.t < a.at ? lerp(-24, 14, u) : 14) * DEG;
        A.spine = (a.t < a.at ? lerp(-8, 10, u) : 10) * DEG;
        A.hipL = 18 * DEG;
        A.hipR = -14 * DEG;
        A.kneeR = 22 * DEG;
      }
      mix(P, P, A, Math.min(1, a.t / 0.12) * (1 - smooth01((v - 0.55) / 0.45)));
      return;
    }

    if (a.type === "header") {
      const d = a.t - a.at;
      const w = smooth01((d + 0.36) / 0.2) * (1 - smooth01((d - 0.12) / 0.26));
      mix(A, P, P, 0);
      const snap = smooth01((d + 0.07) / 0.09);
      A.spine = lerp(-15, 19, snap) * DEG;
      A.headPitch = lerp(-10, 22, snap) * DEG;
      A.headYaw = 0;
      A.shR = A.shL = 34 * DEG;
      A.outR = A.outL = 48 * DEG;
      A.elbR = A.elbL = 64 * DEG;
      if (a.jump > 0.1) {
        A.hipR = 22 * DEG;
        A.kneeR = 52 * DEG;
        A.hipL = 6 * DEG;
        A.kneeL = 38 * DEG;
      }
      A.air = 0;
      mix(P, P, A, w);
    }
  }

  hide(i) {
    for (const [name, mesh] of Object.entries(this.parts)) {
      const copies = COPIES[name];
      const arr = mesh.instanceMatrix.array;
      for (let s = 0; s < copies; s += 1) arr.fill(0, (i * copies + s) * 16, (i * copies + s + 1) * 16);
    }
    for (const [mesh, k] of this.extras[i]) mesh.instanceMatrix.array.fill(0, k * 16, (k + 1) * 16);
  }

  /** Turn a pose into where every body part is, and put it at (x, y, z) facing `heading`. */
  solve(i, P, x, y, z, heading, scale) {
    const parts = this.parts;
    const m = M;
    identity(m);
    rotY(m, heading + P.yaw);
    rotZ(m, P.roll);
    rotX(m, P.pitch);
    if (scale !== 1) for (let k = 0; k < 11; k += 1) m[k] *= scale;
    put(parts.pelvis, i, m);

    let low = Infinity;
    for (let s = 0; s < 2; s += 1) {
      const sx = s === 0 ? -1 : 1;
      copy(L, m);
      translate(L, sx * HIP_HALF, 0, 0);
      rotZ(L, sx * (s === 0 ? P.abdR : P.abdL));
      rotX(L, -(s === 0 ? P.hipR : P.hipL));
      put(parts.thigh, i * 2 + s, L);
      put(parts.shorts, i * 2 + s, L);
      translate(L, 0, -THIGH, 0);
      rotX(L, s === 0 ? P.kneeR : P.kneeL);
      put(parts.shin, i * 2 + s, L);
      translate(L, 0, -SHIN, 0);
      if (L[13] < low) low = L[13];
      rotX(L, -(s === 0 ? P.ankR : P.ankL));
      put(parts.foot, i * 2 + s, L);
    }

    copy(T, m);
    translate(T, 0, WAIST, 0);
    rotY(T, P.twist);
    rotX(T, P.spine);
    rotZ(T, P.bend);
    put(parts.torso, i, T);

    copy(L, T);
    translate(L, 0, NECK_Y, 0);
    rotY(L, P.headYaw);
    rotX(L, P.headPitch);
    for (let k = 0; k < 11; k += 1) L[k] *= HEAD_SCALE;
    put(parts.head, i, L);
    translate(L, 0, HEAD_Y, 0);
    for (const [mesh, k, kind] of this.extras[i]) if (kind !== "armband") put(mesh, k, L);
    const hair = this.hairSize[i];
    for (let k = 0; k < 11; k += 1) L[k] *= hair;
    put(this.curly[i] ? parts.curls : parts.hair, i, L);

    for (let s = 0; s < 2; s += 1) {
      const sx = s === 0 ? -1 : 1;
      copy(L, T);
      translate(L, sx * SHOULDER_HALF, SHOULDER_Y, 0);
      rotZ(L, sx * (s === 0 ? P.outR : P.outL));
      rotX(L, -(s === 0 ? P.shR : P.shL));
      put(parts.armU, i * 2 + s, L);
      put(parts.sleeve, i * 2 + s, L);
      if (s === 1) for (const [mesh, k, kind] of this.extras[i]) if (kind === "armband") put(mesh, k, L);
      translate(L, 0, -UPPER_ARM, 0);
      rotX(L, -(s === 0 ? P.elbR : P.elbL));
      put(parts.armL, i * 2 + s, L);
      translate(L, 0, -FOREARM - 0.035, 0);
      if (this.keeper[i]) for (let k = 0; k < 11; k += 1) L[k] *= 1.45;
      put(parts.hand, i * 2 + s, L);
    }

    // Height of the hips: on the lowest foot, or carried through the air between running steps.
    let planted = ANKLE * scale - low;
    const flight = P.air * scale;
    if (flight > 0) {
      const gap = Math.abs(flight - planted);
      planted = Math.max(planted, flight) + (gap < 0.03 ? ((0.03 - gap) ** 2) / 0.12 : 0);
    }
    const h = lerp(P.height * scale, planted, P.ground) + P.lift;
    this.shift(i, x, y + h, z);
  }

  shift(i, x, y, z) {
    for (const [name, mesh] of Object.entries(this.parts)) {
      const copies = COPIES[name];
      const arr = mesh.instanceMatrix.array;
      for (let s = 0; s < copies; s += 1) {
        const o = (i * copies + s) * 16;
        arr[o + 12] += x;
        arr[o + 13] += y;
        arr[o + 14] += z;
      }
    }
    for (const [mesh, k] of this.extras[i]) {
      const arr = mesh.instanceMatrix.array;
      arr[k * 16 + 12] += x;
      arr[k * 16 + 13] += y;
      arr[k * 16 + 14] += z;
    }
  }

  dispose() {
    for (const mesh of [...Object.values(this.parts), ...this.extraMeshes]) mesh.geometry.dispose();
    for (const material of this.materials) material.dispose();
    for (const texture of this.textures) texture.dispose();
  }
}

const COPIES = { pelvis: 1, torso: 1, head: 1, hair: 1, curls: 1, armU: 2, sleeve: 2, armL: 2, hand: 2, thigh: 2, shorts: 2, shin: 2, foot: 2 };
const CURLY = new Set(["curly", "tight-curls", "messy", "headband-curls"]);

/** A lit material whose texture is a grid of squares, one per player, picked by the `cell` attribute. */
function cellMaterial(texture) {
  const material = new THREE.MeshLambertMaterial({ color: 0xffffff, map: texture });
  const [, , su, sv] = skinCell(0);
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 cell;")
      .replace("#include <uv_vertex>", `#include <uv_vertex>\n\tvMapUv = vMapUv * vec2(${su.toFixed(6)}, ${sv.toFixed(6)}) + cell;`);
  };
  return material;
}

const HAIR_SIZE = {
  buzz: 1.025, short: 1.06, flat: 1.07, "side-part": 1.08, classic: 1.08, messy: 1.12, curly: 1.17,
  "tight-curls": 1.1, mohawk: 1.07, topknot: 1.08, "headband-curls": 1.17,
};

// ---------------------------------------------------------------- shapes

/** A rounded limb hanging down from its joint at the origin, `r0` thick at the top and `r1` at the bottom. */
function limb(r0, r1, length, { flat = 1, radial = 10, top = r0, bottom = r1 } = {}) {
  const geometry = new THREE.CapsuleGeometry(1, length, 3, radial, 1);
  const pos = geometry.attributes.position;
  const half = length / 2;
  for (let i = 0; i < pos.count; i += 1) {
    let y = pos.getY(i);
    const r = lerp(r0, r1, clamp01((half - y) / length));
    if (y > half) y = half + (y - half) * top;
    else if (y < -half) y = -half + (y + half) * bottom;
    pos.setXYZ(i, pos.getX(i) * r, y - half, pos.getZ(i) * r * flat);
  }
  // Texture height runs evenly from the bottom of the shape to the top.
  const uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i += 1) uv.setY(i, (pos.getY(i) + length + bottom) / (length + top + bottom));
  geometry.computeVertexNormals();
  return geometry;
}

function bodyGeometry() {
  // Hips: kept shallower front to back than the legs of the shorts, so it never bulges out between them.
  const pelvis = new THREE.SphereGeometry(1, 12, 8);
  pelvis.scale(0.172, 0.125, 0.1);
  pelvis.translate(0, 0.015, 0);

  // Chest to waist, with a shallow slope up from the shoulders to the neck. PlayerSkins paints onto it.
  const torso = limb(0.172, 0.14, 0.4, { flat: 0.62, radial: 14, top: 0.075, bottom: 0.1 });
  torso.translate(0, 0.46, 0);

  // Head: a skull that narrows to the chin, with ears and a nose. PlayerSkins paints the face onto it.
  const skull = new THREE.SphereGeometry(0.105, 20, 14);
  skull.scale(0.94, 1.12, 1);
  const hp = skull.attributes.position;
  for (let i = 0; i < hp.count; i += 1) {
    const y = hp.getY(i);
    const low = clamp01(-y / 0.118);
    const jaw = 1 - 0.24 * low * low;
    const front = hp.getZ(i) > 0 ? 1 - 0.1 * (1 - low) : 1.05; // flatter face, fuller back of the head
    hp.setX(i, hp.getX(i) * jaw);
    hp.setZ(i, hp.getZ(i) * front * (1 - 0.1 * low));
  }
  skull.computeVertexNormals();
  skull.translate(0, HEAD_Y, 0.008);
  const neck = new THREE.CylinderGeometry(0.053, 0.06, 0.11, 10);
  neck.translate(0, 0.02, 0);
  // Plain skin for the neck, ears and nose comes from set spots on the painted head.
  const skin = (geometry, u, v) => {
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, u, v);
    return geometry;
  };
  skin(neck, 0.75, 0.04);
  const features = [neck];
  for (const side of [-1, 1]) {
    const ear = new THREE.SphereGeometry(1, 8, 6);
    ear.scale(0.012, 0.027, 0.017);
    ear.translate(side * 0.096, HEAD_Y - 0.004, 0.004);
    features.push(skin(ear, 0.25, 0.64));
  }
  const nose = new THREE.SphereGeometry(1, 8, 6);
  nose.scale(0.0125, 0.021, 0.016);
  nose.rotateX(-0.3);
  nose.translate(0, HEAD_Y - 0.014, 0.099);
  features.push(skin(nose, 0.25, 0.64));
  const head = mergeGeometries([skull, ...features]);

  const cap = () => {
    const g = new THREE.SphereGeometry(0.108, 16, 9, 0, TAU, 0, Math.PI * 0.52);
    g.scale(0.94, 1.12, 1);
    g.rotateX(-0.42);
    g.translate(0, 0, 0.008);
    return g;
  };
  const hair = cap();
  // Curls: the same cap, lumpy. Points that share a place must move together or the surface tears.
  const curls = cap();
  const cp = curls.attributes.position;
  for (let i = 0; i < cp.count; i += 1) {
    const x = cp.getX(i);
    const y = cp.getY(i);
    const z = cp.getZ(i);
    const lump = 1 + 0.07 * Math.sin(x * 96) * Math.sin(y * 88 + 1.3) * Math.sin(z * 92 + 0.6) + 0.035 * Math.sin(x * 190 + z * 170);
    cp.setXYZ(i, x * lump, y * lump, z * lump);
  }
  curls.computeVertexNormals();

  const bun = new THREE.SphereGeometry(0.042, 10, 8);
  bun.translate(0, 0.118, -0.052);
  const ridge = new THREE.SphereGeometry(1, 10, 8);
  ridge.scale(0.02, 0.045, 0.115);
  ridge.translate(0, 0.108, -0.012);
  const band = new THREE.TorusGeometry(0.104, 0.013, 6, 20);
  band.rotateX(Math.PI / 2 - 0.28);
  band.scale(0.95, 1, 1.02);
  band.translate(0, 0.045, 0.004);
  const armband = new THREE.CylinderGeometry(0.066, 0.064, 0.045, 12, 1, true);
  armband.translate(0, -0.085, 0);

  const armU = limb(0.052, 0.042, UPPER_ARM);
  const armL = limb(0.04, 0.032, FOREARM);
  // A short sleeve, open at the cuff, worn over the bare upper arm.
  const sleeve = limb(0.062, 0.056, 0.125, { bottom: 0.008 });
  const hand = new THREE.SphereGeometry(0.04, 8, 6);
  hand.scale(0.75, 1.25, 1);

  const thigh = limb(0.092, 0.061, THIGH, { top: 0.03 }); // flat on top so it never pokes out of the shorts
  // One leg of the shorts: a wide tube with a flat hem that the thigh comes out of.
  const shorts = limb(0.107, 0.104, 0.235, { top: 0.095, bottom: 0.008 });
  // A sock over a calf: thickest a third of the way down.
  const shin = limb(0.055, 0.043, SHIN);
  const sp = shin.attributes.position;
  for (let i = 0; i < sp.count; i += 1) {
    const t = clamp01(-sp.getY(i) / SHIN);
    const calf = 1 + 0.22 * Math.exp(-(((t - 0.3) / 0.22) ** 2));
    sp.setX(i, sp.getX(i) * calf);
    sp.setZ(i, sp.getZ(i) * calf - (calf - 1) * 0.03);
  }
  shin.computeVertexNormals();
  // A boot: a rounded shape, flat underneath, longer in front of the ankle than behind it.
  const foot = new THREE.SphereGeometry(1, 10, 8);
  foot.scale(0.05, 0.05, 0.13);
  const sole = foot.attributes.position;
  for (let i = 0; i < sole.count; i += 1) if (sole.getY(i) < -0.028) sole.setY(i, -0.028);
  foot.computeVertexNormals();
  foot.translate(0, -0.052, 0.062);
  return { pelvis, torso, head, hair, curls, bun, ridge, band, armband, armU, armL, sleeve, hand, thigh, shorts, shin, foot };
}

// ---------------------------------------------------------------- small matrix kit
// Column-major 4x4, the layout three.js uses. Each call applies its move after what is already there.

const M = new Float64Array(16);
const L = new Float64Array(16);
const T = new Float64Array(16);

function identity(m) {
  m.fill(0);
  m[0] = m[5] = m[10] = m[15] = 1;
}

function copy(out, m) {
  for (let i = 0; i < 16; i += 1) out[i] = m[i];
}

function translate(m, x, y, z) {
  m[12] += m[0] * x + m[4] * y + m[8] * z;
  m[13] += m[1] * x + m[5] * y + m[9] * z;
  m[14] += m[2] * x + m[6] * y + m[10] * z;
}

function rotX(m, a) {
  if (a === 0) return;
  const c = Math.cos(a);
  const s = Math.sin(a);
  for (let i = 0; i < 3; i += 1) {
    const y = m[4 + i];
    const z = m[8 + i];
    m[4 + i] = y * c + z * s;
    m[8 + i] = z * c - y * s;
  }
}

function rotY(m, a) {
  if (a === 0) return;
  const c = Math.cos(a);
  const s = Math.sin(a);
  for (let i = 0; i < 3; i += 1) {
    const x = m[i];
    const z = m[8 + i];
    m[i] = x * c - z * s;
    m[8 + i] = x * s + z * c;
  }
}

function rotZ(m, a) {
  if (a === 0) return;
  const c = Math.cos(a);
  const s = Math.sin(a);
  for (let i = 0; i < 3; i += 1) {
    const x = m[i];
    const y = m[4 + i];
    m[i] = x * c + y * s;
    m[4 + i] = y * c - x * s;
  }
}

function put(mesh, index, m) {
  const arr = mesh.instanceMatrix.array;
  const o = index * 16;
  for (let k = 0; k < 16; k += 1) arr[o + k] = m[k];
}
