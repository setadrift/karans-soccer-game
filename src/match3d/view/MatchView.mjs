// Everything you see: the scene, the light, the TV camera, the ball and the markers under players.
import * as THREE from "three";
import { BALL, PITCH } from "../config.mjs";
import { clamp, clamp01, damp, lerp, smooth01, smoothstep } from "../math.mjs";
import { buildPitch } from "./Pitch.mjs";
import { Players } from "./Players.mjs";
import { Replay } from "./Replay.mjs";
import { buildStadium } from "./Stadium.mjs";

const SUN = new THREE.Vector3(-34, 64, -30);
const HUMAN_COLORS = [0xffe14a, 0x59e0ff];
const CAMERA_HEIGHT = 25;
const INTRO = 2.8; // seconds the camera takes to settle from the opening view of the ground

/** A classic black-and-white football, painted onto a small texture. */
function ballTexture() {
  const w = 256;
  const h = 128;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  const image = g.createImageData(w, h);
  // Twelve dark patches, one at each corner of an icosahedron.
  const t = (1 + Math.sqrt(5)) / 2;
  const spots = [];
  for (const [a, b] of [[1, t], [-1, t], [1, -t], [-1, -t]]) spots.push([0, a, b], [a, b, 0], [b, 0, a]);
  for (const s of spots) {
    const n = Math.hypot(s[0], s[1], s[2]);
    s[0] /= n;
    s[1] /= n;
    s[2] /= n;
  }
  for (let y = 0; y < h; y += 1) {
    const lat = Math.PI * ((y + 0.5) / h);
    for (let x = 0; x < w; x += 1) {
      const lon = 2 * Math.PI * ((x + 0.5) / w);
      const dx = Math.sin(lat) * Math.cos(lon);
      const dy = Math.cos(lat);
      const dz = Math.sin(lat) * Math.sin(lon);
      let best = -1;
      for (const s of spots) best = Math.max(best, dx * s[0] + dy * s[1] + dz * s[2]);
      const edge = clamp01((best - 0.905) / 0.012);
      const seam = best > 0.82 && best < 0.84 ? 0.82 : 1;
      const v = Math.round(lerp(244 * seam, 28, edge));
      const o = (y * w + x) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = v;
      image.data[o + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export class MatchView {
  constructor(canvas, sim) {
    this.canvas = canvas;
    this.sim = sim;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = renderer;
    this.pixelRatio = 1;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x9ec7ed);
    scene.fog = new THREE.Fog(0x9ec7ed, 190, 560);
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, 2, 700);

    scene.add(new THREE.HemisphereLight(0xd6e8ff, 0x3f5d36, 1.25));
    const sun = new THREE.DirectionalLight(0xfff3dc, 2.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const reach = 40;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 20, far: 190 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    scene.add(sun, sun.target);
    this.sun = sun;

    scene.add(buildPitch());
    // Fans wear the shirt colour, or the colour of its stripes when the shirt itself is white.
    const fans = (kit) => {
      const c = new THREE.Color(kit.shirt);
      const pale = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b > 0.6;
      return pale && kit.pattern !== "plain" ? kit.patternColor : kit.shirt;
    };
    this.stadium = buildStadium({ home: fans(sim.teams[0].kit), away: fans(sim.teams[1].kit) });
    scene.add(this.stadium.group);
    this.cheer = [0.1, 0.1];
    this.flashed = null;
    this.players = new Players(sim);
    scene.add(this.players.group);

    this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL.r, 20, 14), new THREE.MeshLambertMaterial({ map: ballTexture() }));
    this.ball.castShadow = true;
    scene.add(this.ball);
    // A soft dark spot under the ball: the quickest way to read how high it is.
    this.ballShade = new THREE.Mesh(
      new THREE.CircleGeometry(1, 20),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }),
    );
    this.ballShade.rotation.x = -Math.PI / 2;
    this.ballShade.renderOrder = 2;
    scene.add(this.ballShade);
    this.spin = new THREE.Quaternion();
    this.axis = new THREE.Vector3();
    this.lastBall = new THREE.Vector3();

    // Who each person is controlling: a ring on the grass and an arrow over the head.
    this.markers = sim.humans.map((h, i) => {
      const color = HUMAN_COLORS[i % HUMAN_COLORS.length];
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.5, 0.64, 32),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.renderOrder = 3;
      const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.3, 4), new THREE.MeshBasicMaterial({ color }));
      arrow.rotation.x = Math.PI;
      scene.add(ring, arrow);
      return { ring, arrow };
    });
    this.aim = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.75, 28),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    this.aim.rotation.x = -Math.PI / 2;
    this.aim.renderOrder = 3;
    this.aim.visible = false;
    scene.add(this.aim);

    this.focus = new THREE.Vector3(0, 0, 0);
    this.look = new THREE.Vector3();
    this.width = 1;
    this.height = 1;
    this.maxPixelRatio = 2; // sharpness is capped here however dense the screen is
    this.time = 0;
    this.close = 0; // how far the camera has moved in on a goalscorer, 0 to 1
    this.closeAt = new THREE.Vector3();
    this.introLeft = INTRO;
    this.cut = true;
    this.replay = new Replay([...Object.values(this.players.parts), ...this.players.extraMeshes], this.ball);
    this.replayLook = new THREE.Vector3();
    this.replaySide = 1;
    this.replayZ = 0;
    this.replayFov = 30;
    this.placeCamera(0, true);
  }

  resize(width, height, devicePixelRatio = 1) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.devicePixelRatio = devicePixelRatio;
    this.setPixelRatio(Math.min(devicePixelRatio, this.maxPixelRatio));
    this.camera.aspect = this.width / this.height;
  }

  setPixelRatio(ratio) {
    if (ratio === this.pixelRatio && this.sized === `${this.width}x${this.height}`) return;
    this.pixelRatio = ratio;
    this.sized = `${this.width}x${this.height}`;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
  }

  /** Draw the match as it stands, `alpha` of the way from the engine's last step to its newest. */
  update(alpha, dt) {
    const sim = this.sim;
    this.time += dt;
    const b = sim.ball;
    const bx = lerp(b.px, b.x, alpha);
    const by = lerp(b.py, b.y, alpha);
    const bz = lerp(b.pz, b.z, alpha);

    this.players.update(sim, alpha, dt, this.time);
    // The opening shot hurries up once the ball has been kicked off.
    if (this.introLeft > 0) this.introLeft -= dt * (sim.phase === "play" ? 3 : 1);
    this.placeCamera(dt, this.cut, bx, by, bz);
    this.cut = false;

    // The crowd: quiet in midfield, livelier as their side gets near goal, on their feet when it scores.
    const scored = sim.phase === "goal" && sim.scorer ? sim.scorer.team : null;
    for (let t = 0; t < 2; t += 1) {
      let want = 0.08;
      if (sim.phase === "play" && sim.control === t) want += 0.34 * smoothstep(16, 44, sim.teams[t].dir * b.x);
      if (scored === t) want = 1;
      this.cheer[t] = damp(this.cheer[t], want, want > this.cheer[t] ? 7 : 0.8, dt);
    }
    this.stadium.update(this.time, this.cheer[0], this.cheer[1]);
    if (scored !== this.flashed) {
      this.flashed = scored;
      this.stadium.flash(scored);
    }

    // Ball: roll it by the distance covered, and never let it shrink to nothing on a small screen.
    const moved = this.axis.set(bz - this.lastBall.z, 0, -(bx - this.lastBall.x));
    const dist = moved.length();
    if (dist > 1e-5 && dist < 3) {
      this.spin.setFromAxisAngle(moved.multiplyScalar(1 / dist), dist / BALL.r);
      this.ball.quaternion.premultiply(this.spin);
    }
    this.lastBall.set(bx, by, bz);
    const away = this.camera.position.distanceTo(this.lastBall);
    const pixels = (2 * BALL.r * this.height) / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * away);
    const grow = clamp(6.5 / Math.max(0.5, pixels), 1, 2.2);
    this.ball.scale.setScalar(grow);
    this.ball.position.set(bx, by + (grow - 1) * BALL.r, bz);
    const up = Math.max(0, by - BALL.r);
    this.ballShade.position.set(bx, 0.015, bz);
    this.ballShade.scale.setScalar((0.15 + up * 0.035) * grow);
    this.ballShade.material.opacity = 0.34 * clamp(1 - up / 14, 0.25, 1);
    this.replay.record(dt, this.time);

    for (let i = 0; i < this.markers.length; i += 1) {
      const marker = this.markers[i];
      const id = sim.humans[i].id;
      const p = id >= 0 ? sim.players[id] : null;
      const show = Boolean(p) && !p.off && sim.phase !== "over";
      marker.ring.visible = marker.arrow.visible = show;
      if (!show) continue;
      const x = lerp(p.px, p.x, alpha);
      const z = lerp(p.pz, p.z, alpha);
      marker.ring.position.set(x, 0.02, z);
      marker.arrow.position.set(x, lerp(p.py, p.y, alpha) + 2.22 + Math.sin(this.time * 5) * 0.035, z);
      marker.arrow.rotation.y = this.time * 2.2;
    }

    const set = sim.set;
    const aiming = Boolean(set && set.human !== null && set.aim !== "none" && !set.taken);
    this.aim.visible = aiming;
    if (aiming) {
      this.aim.position.set(set.aimX, 0.02, set.aimZ);
      this.aim.scale.setScalar(1 + Math.sin(this.time * 6) * 0.08);
    }
  }

  /** The broadcast camera: high on one side, sliding along with play. */
  placeCamera(dt, snap, bx = 0, by = 0, bz = 0) {
    const sim = this.sim;
    // In a window taller than it is wide the camera sits higher and looks down more steeply, so the
    // height is filled with pitch and not with the far stand and the grass at your feet.
    const steep = clamp01((1.45 - this.camera.aspect) / 0.6);
    const viewWidth = lerp(31, 46, clamp01((this.width - 560) / 900)) * lerp(1, 0.86, steep);
    const lead = clamp(sim.ball.vx * 0.32, -5, 5);
    const limitX = Math.max(0, PITCH.halfL + 6 - viewWidth * 0.5);
    const tx = clamp(bx + lead, -limitX, limitX);
    const tz = clamp(bz, -PITCH.halfW + 4, PITCH.halfW - 8);
    if (snap) this.focus.set(tx, 0, tz);
    else {
      this.focus.x = damp(this.focus.x, tx, 3.6, dt);
      this.focus.z = damp(this.focus.z, tz, 2.8, dt);
    }
    const f = this.focus;
    const camera = this.camera;
    const cx = f.x * 0.9;
    const cy = lerp(CAMERA_HEIGHT, 33, steep);
    const cz = f.z * lerp(0.45, 0.8, steep) + lerp(57, 44, steep);
    const ground = cz - f.z; // how far in front of the camera the action is
    // Zoom so the same width of pitch is on screen wherever the ball is, at any window shape.
    const tall = Math.max(viewWidth / camera.aspect, 23);
    const half = clamp(Math.atan(tall / (2 * Math.hypot(cx - f.x, cy, ground))), 0.09, 0.54);
    // Tilt: the action sits just below the middle of the screen, unless that would show more than the
    // front rows of the far stand at the top or more than the boards on the near side at the bottom.
    const toFocus = Math.atan2(cy, ground);
    const want = toFocus - Math.atan(lerp(0.05, 0.3, steep) * Math.tan(half));
    const lo = Math.min(Math.atan2(cy - 7, cz + 45) + half, toFocus + Math.atan(0.34 * Math.tan(half)));
    const hi = Math.atan2(cy, cz - 41) - half;
    const tilt = lo <= hi ? clamp(want, lo, hi) : hi;
    const reach = (cy - 0.3) / Math.tan(tilt); // where the middle of the screen lands on the grass
    let px = cx;
    let py = cy;
    let pz = cz;
    let lx = cx + (f.x - cx) * (reach / ground);
    let ly = 0.3;
    let lz = cz - reach;
    let fov = (half * 360) / Math.PI;
    let shadeX = f.x;
    let shadeZ = (f.z + cz - reach) / 2 - 2;

    // A goal: move in on whoever scored while they celebrate.
    const scorer = sim.phase === "goal" && sim.scorer ? sim.players[sim.scorer.id] : null;
    if (snap) this.close = 0;
    else this.close = damp(this.close, scorer ? 1 : 0, scorer ? 1.7 : 6, dt);
    if (scorer) {
      if (this.close < 0.02) this.closeAt.set(scorer.x, 0, scorer.z);
      this.closeAt.x = damp(this.closeAt.x, scorer.x, 5, dt);
      this.closeAt.z = damp(this.closeAt.z, scorer.z, 5, dt);
    }
    if (this.close > 0.001) {
      const k = smooth01(this.close);
      const a = this.closeAt;
      const back = lerp(25, 21, steep);
      const high = lerp(8, 12, steep);
      const frame = Math.max(8.5, 10 / camera.aspect); // metres of height in shot round the scorer
      px = lerp(px, a.x * 0.95, k);
      py = lerp(py, high, k);
      pz = lerp(pz, a.z + back, k);
      lx = lerp(lx, a.x, k);
      ly = lerp(ly, 1, k);
      lz = lerp(lz, a.z, k);
      fov = lerp(fov, (Math.atan(frame / (2 * Math.hypot(high, back))) * 360) / Math.PI, k);
      shadeX = lerp(shadeX, a.x, k);
      shadeZ = lerp(shadeZ, a.z, k);
    }

    // The first seconds of the match: start with a look round the ground, then settle.
    if (this.introLeft > 0) {
      const k = smooth01(this.introLeft / INTRO);
      px = lerp(px, -34, k);
      py = lerp(py, 29, k);
      pz = lerp(pz, 60, k);
      lx = lerp(lx, 5, k);
      ly = lerp(ly, 3, k);
      lz = lerp(lz, -14, k);
      fov = lerp(fov, 54, k);
      shadeX = lerp(shadeX, 0, k);
      shadeZ = lerp(shadeZ, 0, k);
    }

    camera.position.set(px, py, pz);
    this.look.set(lx, ly, lz);
    camera.lookAt(this.look);
    camera.fov = fov;
    camera.updateProjectionMatrix();

    // The shadow follows the action so its detail is spent where the camera is looking.
    this.sun.target.position.set(shadeX, 0, shadeZ);
    this.sun.position.copy(this.sun.target.position).add(SUN);
  }

  /** A goal has just gone in: keep the last few seconds so they can be shown again. */
  catchReplay() {
    this.replay.catch(this.time);
  }

  /** Begin showing the goal again from behind the net. False if there is nothing kept to show. */
  startReplay() {
    const sim = this.sim;
    if (!sim.scorer || !this.replay.start()) return false;
    const from = this.replay.ballAtStart(this.replayLook);
    this.replaySide = sim.teams[sim.scorer.team].dir;
    this.replayZ = (from.z >= 0 ? -1 : 1) * 8.5; // across the goal from where the move began
    for (const marker of this.markers) marker.ring.visible = marker.arrow.visible = false;
    this.aim.visible = false;
    this.updateReplay(0);
    return true;
  }

  /** Move the replay on. False once it has finished. */
  updateReplay(dt) {
    this.time += dt;
    if (!this.replay.advance(dt) && dt > 0) return false;
    const ball = this.ball;
    const bx = ball.position.x;
    const by = ball.position.y - (ball.scale.x - 1) * BALL.r; // the height it was really at
    const bz = ball.position.z;
    const side = this.replaySide;
    const look = this.replayLook;
    // Keep both the ball and the goal mouth in the picture.
    const k = dt > 0 ? 1 - Math.exp(-5 * dt) : 1;
    look.x += (bx * 0.72 + side * PITCH.halfL * 0.28 - look.x) * k;
    look.y += (0.9 + by * 0.45 - look.y) * k;
    look.z += (bz * 0.8 - look.z) * k;
    const camera = this.camera;
    camera.position.set(side * (PITCH.halfL + 9.4), 6.4, this.replayZ);
    camera.lookAt(look);
    // A long lens while the ball is far away, wider as it arrives, so the move fills the picture throughout.
    const far = camera.position.distanceTo(look);
    const tall = lerp(13, 7.2, smooth01(this.replay.progress())) / Math.min(1, 0.55 + camera.aspect * 0.45);
    const fov = clamp((Math.atan(tall / (2 * far)) * 360) / Math.PI, 9, 42);
    this.replayFov = dt > 0 ? damp(this.replayFov, fov, 4, dt) : fov;
    camera.fov = this.replayFov;
    camera.updateProjectionMatrix();

    // The ball was sized for the TV camera when it was recorded; size it for this one.
    const away = camera.position.distanceTo(ball.position);
    const pixels = (2 * BALL.r * this.height) / (2 * Math.tan((camera.fov * Math.PI) / 360) * away);
    const grow = clamp(6.5 / Math.max(0.5, pixels), 1, 2.2);
    ball.scale.setScalar(grow);
    ball.position.y = by + (grow - 1) * BALL.r;
    const up = Math.max(0, by - BALL.r);
    this.ballShade.position.set(bx, 0.015, bz);
    this.ballShade.scale.setScalar((0.15 + up * 0.035) * grow);
    this.ballShade.material.opacity = 0.34 * clamp(1 - up / 14, 0.25, 1);
    this.sun.target.position.set(look.x, 0, look.z);
    this.sun.position.copy(this.sun.target.position).add(SUN);

    // The fans who scored settle from a roar to a buzz while it is shown again.
    const scored = this.sim.scorer ? this.sim.scorer.team : -1;
    for (let t = 0; t < 2; t += 1) this.cheer[t] = damp(this.cheer[t], t === scored ? 0.42 : 0.08, 0.9, dt);
    this.stadium.update(this.time, this.cheer[0], this.cheer[1]);
    return true;
  }

  /** Go back to the live match with a clean cut. */
  endReplay() {
    this.replay.release();
    this.cut = true;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.stadium.dispose();
    this.scene.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
      for (const material of materials) {
        if (material.map) material.map.dispose();
        material.dispose();
      }
    });
    this.renderer.dispose();
    // Hand the graphics memory back now: a browser only allows a handful of 3D pictures at once.
    this.renderer.forceContextLoss();
  }
}
