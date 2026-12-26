// The grass, its markings, the goals, the boards round the edge and the corner flags.
import * as THREE from "three";
import { PITCH } from "../config.mjs";

const L = PITCH.halfL;
const W = PITCH.halfW;
const EDGE_X = L + PITCH.runoffX;
const EDGE_Z = W + PITCH.runoffZ;

// The markings are worked out per pixel from the real dimensions, so they stay sharp at any zoom.
const GRASS_GLSL = /* glsl */ `
  float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }

  vec3 pitchColor(vec2 p) {
    const float L = ${L.toFixed(2)};
    const float W = ${W.toFixed(2)};
    vec2 q = abs(p);
    float px = max(fwidth(p.x), fwidth(p.y));

    // Mown stripes, twenty across the length of the pitch.
    float s = (p.x + L) / 5.25;
    float tri = abs(fract(s * 0.5) * 2.0 - 1.0);
    float e = clamp(px / 5.25, 0.0005, 0.5);
    float band = smoothstep(0.5 - e, 0.5 + e, tri);
    float crossBand = abs(fract((p.y + W) / 8.5) * 2.0 - 1.0);
    vec3 grass = mix(toLinear(vec3(0.165, 0.42, 0.155)), toLinear(vec3(0.215, 0.49, 0.185)), band);
    grass *= 1.0 + (smoothstep(0.45, 0.55, crossBand) - 0.5) * 0.045;
    float fine = clamp(1.0 - px * 2.2, 0.0, 1.0);
    grass *= 1.0 + (vnoise(p * 2.3) - 0.5) * 0.16 * fine + (vnoise(p * 0.21) - 0.5) * 0.10;

    // Every line on a football pitch, as a distance in metres from this point.
    float d = abs(sdBox(p, vec2(L, W)));
    if (q.y <= W) d = min(d, abs(p.x));
    d = min(d, abs(length(p) - ${PITCH.circleR.toFixed(2)}));
    d = min(d, max(length(p) - 0.12, 0.0));
    vec2 box = vec2(q.x - (L - ${(PITCH.penDepth / 2).toFixed(3)}), p.y);
    d = min(d, abs(sdBox(box, vec2(${(PITCH.penDepth / 2).toFixed(3)}, ${PITCH.penHalfW.toFixed(2)}))));
    vec2 six = vec2(q.x - (L - ${(PITCH.sixDepth / 2).toFixed(3)}), p.y);
    d = min(d, abs(sdBox(six, vec2(${(PITCH.sixDepth / 2).toFixed(3)}, ${PITCH.sixHalfW.toFixed(2)}))));
    vec2 spot = vec2(q.x - (L - ${PITCH.spot.toFixed(2)}), p.y);
    d = min(d, max(length(spot) - 0.12, 0.0));
    if (q.x < L - ${PITCH.penDepth.toFixed(2)}) d = min(d, abs(length(spot) - ${PITCH.circleR.toFixed(2)}));
    if (q.x < L && q.y < W) d = min(d, abs(length(q - vec2(L, W)) - 1.0));

    float aa = max(fwidth(d), 0.0008);
    float w = 0.06;
    float line = clamp((w - d) / aa + 0.5, 0.0, 1.0) - clamp((-w - d) / aa + 0.5, 0.0, 1.0);
    vec3 col = mix(grass, toLinear(vec3(0.93, 0.95, 0.92)), line * 0.92);

    // Past the boards: the track round the outside.
    float beyond = max(q.x - ${EDGE_X.toFixed(2)}, q.y - ${EDGE_Z.toFixed(2)});
    vec3 track = toLinear(vec3(0.20, 0.215, 0.235)) * (0.92 + vnoise(p * 0.8) * 0.16);
    return mix(col, track, smoothstep(0.0, 0.25, beyond));
  }
`;

function grassMaterial() {
  const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vPitch;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPitch = (modelMatrix * vec4(transformed, 1.0)).xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vPitch;\n${GRASS_GLSL}`)
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= pitchColor(vPitch);");
  };
  material.customProgramCacheKey = () => "pitch-grass-1";
  return material;
}

function netTexture() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, size, size);
  g.strokeStyle = "rgba(255,255,255,0.95)";
  g.lineWidth = 5;
  g.strokeRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function buildGoal(side, frameMaterial, netMap) {
  const group = new THREE.Group();
  const r = PITCH.postR;
  const H = PITCH.goalH;
  const HW = PITCH.goalHalfW;
  const D = PITCH.goalDepth;
  const post = new THREE.CylinderGeometry(r, r, H + r, 12);
  for (const z of [-HW - r, HW + r]) {
    const mesh = new THREE.Mesh(post, frameMaterial);
    mesh.position.set(0, (H + r) / 2, z);
    mesh.castShadow = true;
    group.add(mesh);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, HW * 2 + r * 4, 12), frameMaterial);
  bar.rotation.x = Math.PI / 2;
  bar.position.set(0, H + r, 0);
  bar.castShadow = true;
  group.add(bar);
  // Thin stanchions holding the net out at the back.
  const thin = new THREE.CylinderGeometry(0.025, 0.025, 1, 6);
  const stay = (ax, ay, az, bx, by, bz) => {
    const mesh = new THREE.Mesh(thin, frameMaterial);
    const a = new THREE.Vector3(ax, ay, az);
    const b = new THREE.Vector3(bx, by, bz);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.scale.y = a.distanceTo(b);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    group.add(mesh);
  };
  for (const z of [-HW, HW]) {
    stay(0, H, z, D, H, z);
    stay(D, H, z, D, 0, z);
  }
  stay(D, H, -HW, D, H, HW);

  const net = (w, h, repeatX, repeatY) => {
    const map = netMap.clone();
    map.needsUpdate = true;
    map.repeat.set(repeatX, repeatY);
    const material = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  };
  const cell = 0.14;
  const back = net(HW * 2, H, (HW * 2) / cell, H / cell);
  back.rotation.y = Math.PI / 2;
  back.position.set(D, H / 2, 0);
  group.add(back);
  const top = net(D, HW * 2, D / cell, (HW * 2) / cell);
  top.rotation.x = -Math.PI / 2;
  top.position.set(D / 2, H, 0);
  group.add(top);
  for (const z of [-HW, HW]) {
    const sideNet = net(D, H, D / cell, H / cell);
    sideNet.position.set(D / 2, H / 2, z);
    group.add(sideNet);
  }
  group.position.x = side * L;
  group.scale.x = side;
  return group;
}

/** A sloping bank of seats with a speckle of people on it. Stands in for the stadium until that is built. */
function crowdTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const g = canvas.getContext("2d");
  g.fillStyle = "#1c222b";
  g.fillRect(0, 0, 512, 256);
  const shirts = ["#c53a3a", "#e8e4da", "#2f5fc4", "#e0b23a", "#3a8f5a", "#22252b", "#8a8f98", "#b5532e", "#d9d2c4"];
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let row = 0; row < 32; row += 1) {
    for (let col = 0; col < 128; col += 1) {
      if (rand() < 0.12) continue;
      const x = col * 4 + (row % 2) * 2;
      const y = row * 8;
      g.fillStyle = shirts[Math.floor(rand() * shirts.length)];
      g.fillRect(x, y + 3, 3, 4);
      g.fillStyle = rand() < 0.5 ? "#d9a57e" : "#8c5a3c";
      g.fillRect(x + 0.5, y + 0.5, 2, 2.5);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function buildStands() {
  const group = new THREE.Group();
  const map = crowdTexture();
  const bank = (width, depth, rise) => {
    const geometry = new THREE.PlaneGeometry(width, Math.hypot(depth, rise));
    const texture = map.clone();
    texture.needsUpdate = true;
    texture.repeat.set(width / 30, Math.hypot(depth, rise) / 14);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map: texture }));
    mesh.rotation.x = -Math.atan2(depth, rise);
    return mesh;
  };
  const wall = new THREE.MeshLambertMaterial({ color: 0x232a35 });
  const roof = new THREE.MeshLambertMaterial({ color: 0x161b23 });
  const add = (width, depth, rise, x, z, turn) => {
    const holder = new THREE.Group();
    const seats = bank(width, depth, rise);
    seats.position.set(0, 2.2 + rise / 2, -depth / 2);
    holder.add(seats);
    const front = new THREE.Mesh(new THREE.BoxGeometry(width, 2.2, 0.4), wall);
    front.position.set(0, 1.1, 0);
    holder.add(front);
    const back = new THREE.Mesh(new THREE.BoxGeometry(width, rise + 9, 1), wall);
    back.position.set(0, (rise + 9) / 2, -depth - 0.5);
    holder.add(back);
    const top = new THREE.Mesh(new THREE.BoxGeometry(width, 0.8, depth * 0.75), roof);
    top.position.set(0, rise + 8.6, -depth * 0.62);
    holder.add(top);
    holder.position.set(x, 0, z);
    holder.rotation.y = turn;
    group.add(holder);
  };
  add(150, 34, 19, 0, -(EDGE_Z + 5.5), 0);
  add(96, 30, 17, -(EDGE_X + 6.5), 0, Math.PI / 2);
  add(96, 30, 17, EDGE_X + 6.5, 0, -Math.PI / 2);
  return group;
}

export function buildPitch() {
  const group = new THREE.Group();

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 300), grassMaterial());
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  const frame = new THREE.MeshLambertMaterial({ color: 0xf4f4f1 });
  const netMap = netTexture();
  group.add(buildGoal(1, frame, netMap), buildGoal(-1, frame, netMap));

  // Advertising boards: the ball bounces off these, so they sit exactly where the engine has them.
  const boardMaterial = new THREE.MeshLambertMaterial({ color: 0x1a4fd0, emissive: 0x0b2a7a, emissiveIntensity: 0.6 });
  const cap = new THREE.MeshLambertMaterial({ color: 0xe9edf2 });
  const board = (w, x, z, turn) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.95, 0.12), boardMaterial);
    mesh.position.set(x, 0.475, z);
    mesh.rotation.y = turn;
    group.add(mesh);
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, 0.16), cap);
    top.position.set(x, 0.99, z);
    top.rotation.y = turn;
    group.add(top);
  };
  board(EDGE_X * 2, 0, -EDGE_Z, 0);
  board(EDGE_X * 2, 0, EDGE_Z, 0);
  board(EDGE_Z * 2, -EDGE_X, 0, Math.PI / 2);
  board(EDGE_Z * 2, EDGE_X, 0, Math.PI / 2);

  const pole = new THREE.CylinderGeometry(0.018, 0.018, 1.5, 6);
  const poleMaterial = new THREE.MeshLambertMaterial({ color: 0xf2f2f2 });
  const flagMaterial = new THREE.MeshLambertMaterial({ color: 0xf2c81e, side: THREE.DoubleSide });
  const flagShape = new THREE.BufferGeometry();
  flagShape.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0.36, -0.11, 0, 0, -0.22, 0], 3));
  flagShape.computeVertexNormals();
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const p = new THREE.Mesh(pole, poleMaterial);
      p.position.set(sx * L, 0.75, sz * W);
      p.castShadow = true;
      group.add(p);
      const f = new THREE.Mesh(flagShape, flagMaterial);
      f.position.set(sx * L, 1.5, sz * W);
      f.rotation.y = sx > 0 ? Math.PI * 0.75 : Math.PI * 0.25;
      group.add(f);
    }
  }

  group.add(buildStands());
  return group;
}
