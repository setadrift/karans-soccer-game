// The ground the match is played in: two tiers of seats all the way round with a crowd that moves,
// a roof with floodlights, the lit boards at the edge of the pitch, the benches and the sky.
// Everything is made here in code; nothing is downloaded.
import * as THREE from "three";
import { PITCH } from "../config.mjs";

const EDGE_X = PITCH.halfL + PITCH.runoffX;
const EDGE_Z = PITCH.halfW + PITCH.runoffZ;
const WALL_X = EDGE_X + 6; // where the front wall of the stands is
const WALL_Z = EDGE_Z + 6;
const CORNER = 16; // how round the corners of the bowl are, in metres at the front wall
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- the ring the stands follow

/** Points round the front wall, anticlockwise from the near right corner, each with the way out. */
function ringPath() {
  const cx = WALL_X - CORNER;
  const cz = WALL_Z - CORNER;
  const corners = [[cx, cz], [-cx, cz], [-cx, -cz], [cx, -cz]];
  const points = [];
  const steps = 8;
  corners.forEach(([bx, bz], k) => {
    for (let i = 0; i <= steps; i += 1) {
      const a = (k + i / steps) * (Math.PI / 2);
      points.push({ bx, bz, nx: Math.cos(a), nz: Math.sin(a) });
    }
  });
  points.push({ ...points[0] });
  return points;
}

/** Distance round the ring to each point, measured `d` metres out from the front wall. */
function ringDistances(path, d) {
  const out = [0];
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1];
    const b = path[i];
    const same = a.bx === b.bx && a.bz === b.bz;
    const step = same ? (CORNER + d) * Math.acos(Math.min(1, a.nx * b.nx + a.nz * b.nz)) : Math.hypot(b.bx - a.bx, b.bz - a.bz);
    out.push(out[i - 1] + step);
  }
  return out;
}

/** Where you are `along` metres round the ring (measured at the wall) and `d` metres out from it. */
function ringAt(path, wallDistances, along, d) {
  const total = wallDistances[wallDistances.length - 1];
  const s = ((along % total) + total) % total;
  let i = 1;
  while (i < path.length - 1 && wallDistances[i] < s) i += 1;
  const a = path[i - 1];
  const b = path[i];
  const t = (s - wallDistances[i - 1]) / Math.max(1e-6, wallDistances[i] - wallDistances[i - 1]);
  const ax = a.bx + a.nx * (CORNER + d);
  const az = a.bz + a.nz * (CORNER + d);
  const bx = b.bx + b.nx * (CORNER + d);
  const bz = b.bz + b.nz * (CORNER + d);
  let nx = a.nx + (b.nx - a.nx) * t;
  let nz = a.nz + (b.nz - a.nz) * t;
  const n = Math.hypot(nx, nz) || 1;
  nx /= n;
  nz /= n;
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, nx, nz };
}

/**
 * A band that runs all the way round: from `from` to `to`, each [metres out from the wall, height].
 * Texture coordinates are in metres: x round the ring, y up the band.
 */
function band(path, from, to) {
  const dMid = (from[0] + to[0]) / 2;
  const along = ringDistances(path, dMid);
  const total = along[along.length - 1];
  const rise = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const position = [];
  const uv = [];
  const fraction = [];
  const index = [];
  path.forEach((p, i) => {
    for (const [end, [d, y]] of [[0, from], [1, to]]) {
      position.push(p.bx + p.nx * (CORNER + d), y, p.bz + p.nz * (CORNER + d));
      uv.push(along[i], end * rise);
      fraction.push(along[i] / total);
    }
    if (i > 0) {
      const a = (i - 1) * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); // faces the pitch
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute("ringAt", new THREE.Float32BufferAttribute(fraction, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// ---------------------------------------------------------------- the crowd

const CROWD_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec2 uCheer;      // how excited the home and the away fans are, 0 to 1
  uniform vec3 uHome;
  uniform vec3 uAway;
  uniform vec2 uAwayEnd;    // the stretch of the ring the away fans have, as fractions of the way round
  varying vec2 vSeat;
  varying float vRing;

  float h21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  // One person per seat, drawn from where they are in the stand: shoulder to shoulder, each row
  // half hidden by the one in front, the way a full stand looks.
  vec3 crowd(vec2 uv, float shadeFront, float shadeBack, float rows) {
    vec2 size = vec2(0.5, 0.6);
    vec2 c = uv / size;
    vec2 id = floor(c);
    vec2 f = fract(c);
    float blur = max(fwidth(c.x), fwidth(c.y));
    float r1 = h21(id);
    float r2 = h21(id + 31.7);
    float r3 = h21(id + 67.1);
    float r4 = h21(id * 1.7 + 5.3);

    float away = step(uAwayEnd.x, vRing) * step(vRing, uAwayEnd.y);
    vec3 team = mix(uHome, uAway, away);
    vec3 seat = vec3(0.05, 0.08, 0.2);

    vec3 shirt = team * (0.78 + 0.4 * r1);
    shirt = mix(shirt, vec3(0.84, 0.84, 0.82), step(0.64, r2));
    shirt = mix(shirt, vec3(0.08, 0.09, 0.12), step(0.76, r2));
    shirt = mix(shirt, 0.2 + 0.55 * vec3(h21(id + 3.1), h21(id + 9.7), h21(id + 15.3)), step(0.87, r2));
    vec3 skin = mix(vec3(0.80, 0.60, 0.46), vec3(0.36, 0.23, 0.16), smoothstep(0.3, 0.95, r3));
    vec3 hair = mix(vec3(0.07, 0.05, 0.04), vec3(0.45, 0.32, 0.18), step(0.8, r4));

    float cheer = mix(uCheer.x, uCheer.y, away);
    float lively = step(r4, 0.05 + 0.9 * cheer);
    float hop = lively * max(0.0, sin(uTime * (6.5 + 3.0 * r1) + r3 * 6.2832)) * (0.03 + 0.11 * cheer);
    float here = step(r1, 0.96);

    // Measured in metres within the seat: shoulders, a head with hair, and arms up when there is
    // something to shout about.
    vec2 m = vec2((f.x - 0.5) * size.x, f.y * size.y - hop);
    float e = clamp(blur * 0.4, 0.008, 0.2);
    float body = (1.0 - smoothstep(0.225 - e, 0.225 + e, abs(m.x))) * (1.0 - smoothstep(0.27 - e, 0.27 + e, m.y + m.x * m.x * 1.6));
    float headAt = length(m - vec2(0.0, 0.365));
    float head = 1.0 - smoothstep(0.1 - e, 0.1 + e, headAt);
    float top = head * smoothstep(0.375 - e, 0.375 + e, m.y + 0.03 * r2);
    float arms = lively * step(0.35, cheer) * (1.0 - smoothstep(0.035 - e, 0.035 + e, abs(abs(m.x) - 0.19)))
      * step(0.2, m.y) * (1.0 - step(0.52, m.y));

    vec3 col = seat * (0.6 + 0.4 * f.y);
    col = mix(col, shirt * (0.66 + 0.5 * f.y), body * here);
    col = mix(col, skin, max(head, arms) * here);
    col = mix(col, hair, top * here);

    // Far away a seat is smaller than a dot on the screen, so settle to the stand's overall colour.
    vec3 mean = mix(seat, mix(team, vec3(0.42), 0.42), 0.8) * (0.86 + 0.28 * h21(floor(id / vec2(4.0, 2.0))));
    col = mix(col, mean, smoothstep(0.5, 1.3, blur));

    // Stairs every fourteen metres.
    float fromAisle = abs(fract(uv.x / 14.0) - 0.5) * 14.0;
    vec3 stairs = vec3(0.30, 0.31, 0.34) * (0.82 + 0.18 * step(0.5, f.y));
    col = mix(col, stairs, 1.0 - smoothstep(0.5, 0.62, fromAisle));

    // The roof keeps the sun off the rows at the back.
    return col * mix(shadeFront, shadeBack, smoothstep(0.1, 0.75, uv.y / rows));
  }
`;

function crowdMaterial(shared, shadeFront, shadeBack, rows) {
  const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float ringAt;\nvarying vec2 vSeat;\nvarying float vRing;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSeat = uv;\nvRing = ringAt;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${CROWD_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>\ndiffuseColor.rgb *= crowd(vSeat, ${shadeFront.toFixed(2)}, ${shadeBack.toFixed(2)}, ${rows.toFixed(2)});`,
      );
  };
  material.customProgramCacheKey = () => `crowd-${shadeFront}-${shadeBack}-${rows}`;
  return material;
}

// ---------------------------------------------------------------- painted strips

function strip(width, height, paint) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d"), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function label(g, text, x, y, size, color, weight = 800) {
  g.font = `${weight} ${size}px "Avenir Next Condensed", "DIN Condensed", "Arial Narrow", "Helvetica Neue", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = color;
  g.fillText(text, x, y);
}

/** The lit boards round the pitch: three made-up adverts, each eight metres long. */
function boardTexture(home) {
  const panels = [
    ["BENCH TO BALLON D'OR", "#0b1d4d", "#ffffff"],
    ["OPEN A PACK", home, "#ffffff"],
    ["WIN  =  125 COINS", "#f4c21c", "#11151c"],
    ["LEGENDS WANTED", "#0e7a4a", "#ffffff"],
  ];
  return strip(2048, 64, (g, w, h) => {
    const each = w / panels.length;
    panels.forEach(([text, back, ink], i) => {
      g.fillStyle = back;
      g.fillRect(i * each, 0, each, h);
      g.fillStyle = "rgba(255,255,255,0.14)";
      g.fillRect(i * each, 0, each, 5);
      label(g, text, (i + 0.5) * each, h / 2 + 2, 40, ink);
    });
  });
}

function goalBoardTexture(color) {
  return strip(1024, 64, (g, w, h) => {
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2; i += 1) label(g, "GOAL!", (i + 0.5) * (w / 2), h / 2 + 2, 48, "#ffffff", 900);
  });
}

/** The band of light along the front of the upper tier. */
function ribbonTexture(home) {
  return strip(2048, 32, (g, w, h) => {
    g.fillStyle = "#070b14";
    g.fillRect(0, 0, w, h);
    const words = ["BENCH FC", "·", "COME ON YOU BENCH", "·", "FROM THE BENCH TO THE BALLON D'OR", "·"];
    let x = 30;
    g.textBaseline = "middle";
    g.textAlign = "left";
    g.font = '800 22px "Avenir Next Condensed", "DIN Condensed", "Arial Narrow", sans-serif';
    for (let k = 0; k < 2; k += 1) {
      for (const word of words) {
        g.fillStyle = word === "·" ? home : "#f2f4f8";
        g.fillText(word, x, h / 2 + 1);
        x += g.measureText(word).width + 36;
      }
    }
  });
}

/** The wall in front of the first row: club colours with the name painted along it. */
function wallTexture(home) {
  return strip(1024, 64, (g, w, h) => {
    g.fillStyle = "#101826";
    g.fillRect(0, 0, w, h);
    g.fillStyle = home;
    g.fillRect(0, h - 12, w, 12);
    g.fillStyle = "#e9edf2";
    g.fillRect(0, 0, w, 4);
    label(g, "BENCH FC", w * 0.25, h / 2 - 3, 30, "#e9edf2");
    label(g, "EST. ON THE BENCH", w * 0.75, h / 2 - 3, 22, "#8fa0bb", 700);
  });
}

function roofTexture() {
  return strip(256, 64, (g, w, h) => {
    g.fillStyle = "#c9d0d8";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#8f98a3";
    g.fillRect(0, 0, 10, h); // a truss
    g.fillStyle = "rgba(0,0,0,0.08)";
    for (let y = 8; y < h; y += 16) g.fillRect(0, y, w, 2);
  });
}

function glowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d");
  const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, "rgba(255,255,255,1)");
  fade.addColorStop(0.25, "rgba(255,250,235,0.55)");
  fade.addColorStop(1, "rgba(255,245,220,0)");
  g.fillStyle = fade;
  g.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// ---------------------------------------------------------------- sky

function buildSky() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vDir;
      float h21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        vec3 d = normalize(vDir);
        float up = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(vec3(0.62, 0.78, 0.93), vec3(0.13, 0.36, 0.74), pow(up, 0.6));
        // A few soft clouds drifting over.
        vec2 p = d.xz / (d.y + 0.25) * 2.2 + vec2(uTime * 0.004, 0.0);
        float c = vnoise(p) * 0.55 + vnoise(p * 2.1 + 3.7) * 0.3 + vnoise(p * 4.3 + 9.1) * 0.15;
        col = mix(col, vec3(0.97, 0.98, 1.0), smoothstep(0.56, 0.78, c) * smoothstep(0.02, 0.2, d.y) * 0.85);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(620, 24, 12), material);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

// ---------------------------------------------------------------- benches

function buildBench(x, kit, skinTones) {
  const group = new THREE.Group();
  const frame = new THREE.MeshLambertMaterial({ color: 0x1b2230 });
  const glass = new THREE.MeshLambertMaterial({ color: 0x9fc4e8, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
  const width = 8.4;
  const back = new THREE.Mesh(new THREE.BoxGeometry(width, 1.9, 0.08), glass);
  back.position.set(0, 0.95, -0.75);
  const top = new THREE.Mesh(new THREE.BoxGeometry(width + 0.2, 0.08, 1.5), frame);
  top.position.set(0, 1.95, -0.1);
  top.rotation.x = 0.12;
  const seat = new THREE.Mesh(new THREE.BoxGeometry(width, 0.45, 0.5), frame);
  seat.position.set(0, 0.225, -0.35);
  group.add(back, top, seat);
  for (const side of [-1, 1]) {
    const end = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.9, 1.5), glass);
    end.position.set((side * width) / 2, 0.95, -0.05);
    group.add(end);
  }
  // Seven people sitting down: the manager's staff and the substitutes.
  const body = new THREE.CapsuleGeometry(0.19, 0.34, 3, 8);
  const head = new THREE.SphereGeometry(0.115, 10, 8);
  const legs = new THREE.BoxGeometry(0.36, 0.16, 0.5);
  for (let i = 0; i < 7; i += 1) {
    const px = -width / 2 + 0.9 + i * 1.1;
    const coat = new THREE.MeshLambertMaterial({ color: i === 0 ? 0x161a22 : kit });
    const skin = new THREE.MeshLambertMaterial({ color: skinTones[i % skinTones.length] });
    const b = new THREE.Mesh(body, coat);
    b.position.set(px, 0.82, -0.36);
    const h = new THREE.Mesh(head, skin);
    h.position.set(px, 1.32, -0.34);
    const l = new THREE.Mesh(legs, new THREE.MeshLambertMaterial({ color: 0x14171d }));
    l.position.set(px, 0.5, -0.05);
    group.add(b, h, l);
  }
  group.position.set(x, 0, -(EDGE_Z + 2.3));
  return group;
}

// ---------------------------------------------------------------- the whole ground

/**
 * @param {{ home: string, away: string }} colors the two shirt colours, as "#rrggbb"
 * @returns {{ group: THREE.Group, update(time: number, cheerHome: number, cheerAway: number): void,
 *   flash(team: 0 | 1 | null): void, dispose(): void }}
 */
export function buildStadium({ home, away }) {
  const group = new THREE.Group();
  const path = ringPath();
  const wall = ringDistances(path, 0);
  const round = wall[wall.length - 1];
  const disposables = [];
  const keep = (thing) => {
    disposables.push(thing);
    return thing;
  };

  // The away fans get the far right corner: from the end of the far side to a third of the way along that end.
  const cornerStart = wall[27] / round; // the fourth corner starts at point 27
  const shared = {
    uTime: { value: 0 },
    uCheer: { value: new THREE.Vector2(0.1, 0.1) },
    uHome: { value: new THREE.Color(home) },
    uAway: { value: new THREE.Color(away) },
    uAwayEnd: { value: new THREE.Vector2(cornerStart - 16 / round, cornerStart + 46 / round) },
  };

  const add = (geometry, material, shadow = false) => {
    const mesh = new THREE.Mesh(keep(geometry), material);
    mesh.receiveShadow = shadow;
    group.add(mesh);
    return mesh;
  };

  // Front wall, lower tier, the dark gap behind it, the front of the upper tier, upper tier, back wall.
  const LOWER = [[0.5, 2.6], [19, 11.2]];
  const UPPER = [[17.4, 14.6], [37, 30]];
  const rowsOf = (t) => Math.hypot(t[1][0] - t[0][0], t[1][1] - t[0][1]);
  const dark = keep(new THREE.MeshLambertMaterial({ color: 0x0b0f17 }));
  const concrete = keep(new THREE.MeshLambertMaterial({ color: 0x566070 }));

  const wallMap = keep(wallTexture(home));
  wallMap.repeat.set(1 / 28, 1);
  add(band(path, [0, 0], [0, 2.6]), keep(new THREE.MeshLambertMaterial({ map: wallMap })));
  add(band(path, [0, 2.6], [0.5, 2.6]), concrete);
  add(band(path, LOWER[0], LOWER[1]), keep(crowdMaterial(shared, 1, 0.58, rowsOf(LOWER))));
  add(band(path, [19, 11.2], [19, 12.9]), dark);
  add(band(path, [17.4, 12.9], [19, 12.9]), dark);
  const ribbonMap = keep(ribbonTexture(home));
  ribbonMap.repeat.set(1 / 52, 1);
  const ribbon = keep(new THREE.MeshBasicMaterial({ map: ribbonMap }));
  add(band(path, [17.4, 12.9], [17.4, 14.6]), ribbon);
  add(band(path, UPPER[0], UPPER[1]), keep(crowdMaterial(shared, 0.62, 0.42, rowsOf(UPPER))));
  add(band(path, [37, 30], [37, 34.2]), dark);

  // Roof: out over the seats, lighter at the front where it lets the sky through.
  const roofMap = keep(roofTexture());
  roofMap.repeat.set(1 / 9, 1);
  const roof = keep(new THREE.MeshLambertMaterial({ map: roofMap, side: THREE.DoubleSide }));
  add(band(path, [39, 33.6], [14, 36.4]), roof);
  const clear = keep(new THREE.MeshBasicMaterial({ color: 0xdfeaf5, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false }));
  add(band(path, [14, 36.4], [8, 37.1]), clear);
  add(band(path, [39, 33.6], [39, 30]), dark);

  // Floodlights under the front edge of the roof, in banks, each with a soft glow.
  const lampGeometry = keep(new THREE.BoxGeometry(1.5, 0.5, 0.25));
  const lampMaterial = keep(new THREE.MeshBasicMaterial({ color: 0xfffbf0 }));
  const spots = [];
  for (let s = 6; s < round; s += 2.1) if (Math.floor(s / 2.1) % 12 < 7) spots.push(s);
  const lamps = new THREE.InstancedMesh(lampGeometry, lampMaterial, spots.length);
  const dummy = new THREE.Object3D();
  const glowMap = keep(glowTexture());
  const glow = keep(new THREE.SpriteMaterial({ map: glowMap, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6 }));
  spots.forEach((s, i) => {
    const at = ringAt(path, wall, s, 13.4);
    dummy.position.set(at.x, 35.7, at.z);
    dummy.rotation.set(0, 0, 0);
    dummy.lookAt(at.x - at.nx * 30, 0, at.z - at.nz * 30);
    dummy.updateMatrix();
    lamps.setMatrixAt(i, dummy.matrix);
    if (Math.floor(s / 2.1) % 12 === 3) {
      const sprite = new THREE.Sprite(glow);
      sprite.position.set(at.x - at.nx * 0.6, 35.5, at.z - at.nz * 0.6);
      sprite.scale.set(18, 9, 1);
      group.add(sprite);
    }
  });
  lamps.frustumCulled = false;
  group.add(lamps);

  // The lit boards: the ball bounces off these, so they stand exactly where the match has them.
  const boardMap = keep(boardTexture(home));
  boardMap.repeat.set(1 / 32, 1);
  const goalMaps = [keep(goalBoardTexture(home)), keep(goalBoardTexture(away))];
  for (const map of goalMaps) map.repeat.set(1 / 12, 1);
  const boardFace = keep(new THREE.MeshBasicMaterial({ map: boardMap }));
  const boardBack = keep(new THREE.MeshLambertMaterial({ color: 0x11161f }));
  const cap = keep(new THREE.MeshLambertMaterial({ color: 0xe9edf2 }));
  const board = (w, x, z, turn) => {
    const face = keep(new THREE.PlaneGeometry(w, 0.9));
    const uv = face.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) uv.setX(i, uv.getX(i) * w);
    const front = new THREE.Mesh(face, boardFace);
    front.position.set(x, 0.47, z);
    front.rotation.y = turn;
    front.translateZ(0.065);
    const body = new THREE.Mesh(keep(new THREE.BoxGeometry(w, 0.95, 0.12)), boardBack);
    body.position.set(x, 0.475, z);
    body.rotation.y = turn;
    const top = new THREE.Mesh(keep(new THREE.BoxGeometry(w, 0.06, 0.16)), cap);
    top.position.set(x, 0.98, z);
    top.rotation.y = turn;
    group.add(front, body, top);
  };
  board(EDGE_X * 2, 0, -EDGE_Z, 0);
  board(EDGE_X * 2, 0, EDGE_Z, Math.PI);
  board(EDGE_Z * 2, -EDGE_X, 0, Math.PI / 2);
  board(EDGE_Z * 2, EDGE_X, 0, -Math.PI / 2);

  group.add(buildBench(-11, new THREE.Color(home), [0xd9a57e, 0x8c5a3c, 0xe7bb98, 0x6b4630]));
  group.add(buildBench(11, new THREE.Color(away), [0x8c5a3c, 0xe7bb98, 0xd9a57e, 0x6b4630]));

  const sky = buildSky();
  keep(sky.geometry);
  keep(sky.material);
  group.add(sky);

  let flashing = null;
  return {
    group,
    /** Call every frame. Cheer is 0 (sitting quietly) to 1 (a goal has just gone in). */
    update(time, cheerHome, cheerAway) {
      shared.uTime.value = time;
      shared.uCheer.value.set(cheerHome, cheerAway);
      sky.material.uniforms.uTime.value = time;
      boardMap.offset.x = time * 0.011;
      ribbonMap.offset.x = time * 0.006;
      if (flashing) flashing.offset.x = -time * 0.09;
    },
    /** Turn every board to GOAL! in a team's colour (0 home, 1 away), or back to the adverts with null. */
    flash(team) {
      flashing = team === null || team === undefined ? null : goalMaps[team];
      boardFace.map = flashing || boardMap;
      boardFace.needsUpdate = true;
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      lamps.dispose();
    },
  };
}
