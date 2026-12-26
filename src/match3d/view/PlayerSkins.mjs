// Paints every player's shirt (colours, pattern, name and number) and face onto two shared textures,
// one square each, so all twenty-two can still be drawn in a single batch.
//
// Both kinds of square wrap once round the body, starting and ending under the player's right arm (or
// behind their right ear): the chest and the face are a quarter of the way across, the back and the
// back of the head three quarters.
import * as THREE from "three";

export const SKIN_COLS = 8;
export const SKIN_ROWS = 3;
const SIZE = 256; // pixels per player
const PAD = 2 / SIZE; // kept clear at each edge so neighbours never bleed in
const SQUEEZE = 0.59; // a square wraps a body that is wider round than it is tall, so text is drawn narrow

/** Where player `i`'s square sits in the texture, as [u offset, v offset, u scale, v scale]. */
export function skinCell(i) {
  const col = i % SKIN_COLS;
  const row = Math.floor(i / SKIN_COLS);
  return [
    (col + PAD) / SKIN_COLS,
    1 - (row + 1 - PAD) / SKIN_ROWS,
    (1 - 2 * PAD) / SKIN_COLS,
    (1 - 2 * PAD) / SKIN_ROWS,
  ];
}

function shade(hex, amount) {
  const c = new THREE.Color(hex);
  if (amount < 0) c.multiplyScalar(1 + amount);
  else c.lerp(new THREE.Color(0xffffff), amount);
  return `#${c.getHexString()}`;
}

function luminance(hex) {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function sheet() {
  const canvas = document.createElement("canvas");
  canvas.width = SKIN_COLS * SIZE;
  canvas.height = SKIN_ROWS * SIZE;
  return canvas;
}

function finish(canvas) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Run `draw` inside player `i`'s square, in pixels from its top-left corner. */
function inCell(g, i, draw) {
  g.save();
  g.translate((i % SKIN_COLS) * SIZE, Math.floor(i / SKIN_COLS) * SIZE);
  g.beginPath();
  g.rect(0, 0, SIZE, SIZE);
  g.clip();
  draw();
  g.restore();
}

/** Lettering for a shirt, centred on (x, y) and no wider than `width` pixels of the square. */
function shirtText(g, text, x, y, height, width, color, outline) {
  g.save();
  g.translate(x, y);
  g.scale(SQUEEZE, 1);
  g.font = `700 ${height}px "DIN Condensed", "Arial Narrow", "Roboto Condensed", Impact, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  if (outline) {
    g.lineWidth = Math.max(2, height * 0.08);
    g.strokeStyle = outline;
    g.lineJoin = "round";
    g.strokeText(text, 0, 0, width / SQUEEZE);
  }
  g.fillStyle = color;
  g.fillText(text, 0, 0, width / SQUEEZE);
  g.restore();
}

function drawShirt(g, kit, info, skin) {
  const S = SIZE;
  const FRONT = 0.25 * S;
  const BACK = 0.75 * S;
  // Height up the shirt in metres above the hips (it runs from -0.04 to 0.535) to pixels down the square.
  const Y = (metres) => (1 - (metres + 0.04) / 0.575) * S;
  const tall = (metres) => (metres / 0.575) * S;
  g.fillStyle = kit.shirt;
  g.fillRect(0, 0, S, S);

  if (kit.pattern === "stripes") {
    g.fillStyle = kit.patternColor;
    for (let k = 0; k <= 8; k += 1) g.fillRect((k / 8 - 1 / 32) * S, 0, S / 16, S);
  } else if (kit.pattern === "hoops") {
    g.fillStyle = kit.patternColor;
    for (let k = 0; k < 5; k += 1) g.fillRect(0, Y(0.13 + k * 0.08), S, tall(0.04));
  } else if (kit.pattern === "sash") {
    // Shoulder to hip across the chest.
    g.fillStyle = kit.patternColor;
    g.beginPath();
    g.moveTo(0.09 * S, Y(0.48));
    g.lineTo(0.19 * S, Y(0.48));
    g.lineTo(0.41 * S, Y(0.06));
    g.lineTo(0.31 * S, Y(0.06));
    g.closePath();
    g.fill();
  } else {
    // A plain shirt still gets darker panels under the arms so it does not read as a flat tube.
    g.fillStyle = kit.patternColor;
    g.globalAlpha = 0.55;
    g.fillRect(0, Y(0.4), 0.035 * S, tall(0.4));
    g.fillRect(0.965 * S, Y(0.4), 0.035 * S, tall(0.4));
    g.fillRect(0.465 * S, Y(0.4), 0.07 * S, tall(0.4));
    g.globalAlpha = 1;
  }

  // Collar, and the skin of the neck inside it.
  g.fillStyle = kit.trim;
  g.fillRect(0, 0, S, Y(0.519));
  g.fillStyle = skin;
  g.fillRect(0, 0, S, Y(0.5305));

  // Back: name over number, on a plain panel when the shirt is busy.
  if (kit.pattern === "stripes" || kit.pattern === "hoops") {
    g.fillStyle = kit.shirt;
    g.beginPath();
    g.roundRect(BACK - 0.14 * S, Y(0.445), 0.28 * S, tall(0.29), 8);
    g.fill();
  }
  const edge = luminance(kit.number) > 0.5 ? shade(kit.shirt, -0.45) : shade(kit.shirt, 0.5);
  const outline = Math.abs(luminance(kit.number) - luminance(kit.shirt)) < 0.35 ? edge : null;
  shirtText(g, String(info.number), BACK, Y(0.265), tall(0.2), 0.24 * S, kit.number, outline);
  shirtText(g, info.shirtName || "", BACK, Y(0.412), tall(0.046), 0.27 * S, kit.number, outline);

  // Front: a small number on the right of the chest and a badge over the heart.
  shirtText(g, String(info.number), FRONT - 0.095 * S, Y(0.365), tall(0.055), 0.08 * S, kit.number, outline);
  const bx = FRONT + 0.095 * S;
  const by = Y(0.375);
  g.fillStyle = kit.trim;
  g.beginPath();
  g.moveTo(bx - 7, by - 10);
  g.lineTo(bx + 7, by - 10);
  g.lineTo(bx + 7, by + 3);
  g.quadraticCurveTo(bx + 6, by + 12, bx, by + 15);
  g.quadraticCurveTo(bx - 6, by + 12, bx - 7, by + 3);
  g.closePath();
  g.fill();
  g.fillStyle = kit.shirt;
  g.fillRect(bx - 4, by - 5, 8, 4);
}

/** Height of the hairline (0 chin to 1 crown) at `u` round the head; the face is at 0.25. */
function hairline(u, style) {
  const fromFace = Math.min(Math.abs(u - 0.25), Math.abs(u - 1.25));
  const front = style === "side-part" ? 0.75 : style === "flat" ? 0.76 : 0.74;
  if (fromFace < 0.1) return front - fromFace * 0.6;
  if (fromFace < 0.19) return front - 0.06 - (fromFace - 0.1) * 2.2; // temple down to the sideburn
  if (fromFace < 0.26) return 0.5; // above the ear
  return 0.5 - Math.min(1, (fromFace - 0.26) / 0.12) * 0.2; // round the back to the nape
}

function drawFace(g, look) {
  const S = SIZE;
  const X = (u) => u * S;
  const Y = (v) => (1 - v) * S;
  const skin = look.skin;
  const dark = shade(skin, -0.28);
  const style = look.hairStyle;
  g.fillStyle = skin;
  g.fillRect(0, 0, S, S);

  // Shade under the jaw and the ears.
  g.fillStyle = shade(skin, -0.14);
  g.fillRect(0, Y(0.16), S, 0.16 * S);
  g.fillStyle = shade(skin, -0.1);
  for (const u of [0.02, 0.48]) {
    g.beginPath();
    g.ellipse(X(u), Y(0.5), 0.022 * S, 0.055 * S, 0, 0, Math.PI * 2);
    g.fill();
  }

  // Beard and moustache, before the features so the mouth sits on top.
  if (look.beard) {
    g.fillStyle = look.hair;
    g.globalAlpha = 0.9;
    g.beginPath();
    g.moveTo(X(0.06), Y(0.5));
    g.lineTo(X(0.1), Y(0.5));
    g.quadraticCurveTo(X(0.14), Y(0.36), X(0.2), Y(0.385));
    g.lineTo(X(0.25), Y(0.4));
    g.lineTo(X(0.3), Y(0.385));
    g.quadraticCurveTo(X(0.36), Y(0.36), X(0.4), Y(0.5));
    g.lineTo(X(0.44), Y(0.5));
    g.quadraticCurveTo(X(0.42), Y(0.14), X(0.25), Y(0.1));
    g.quadraticCurveTo(X(0.08), Y(0.14), X(0.06), Y(0.5));
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
  }

  // Eyes.
  for (const side of [-1, 1]) {
    const ex = X(0.25 + side * 0.058);
    const ey = Y(0.535);
    g.fillStyle = "#f4f1ea";
    g.beginPath();
    g.ellipse(ex, ey, 0.027 * S, 0.016 * S, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#2a1c12";
    g.beginPath();
    g.arc(ex, ey, 0.014 * S, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = dark;
    g.lineWidth = 0.012 * S;
    g.beginPath();
    g.moveTo(ex - 0.03 * S, ey - 0.014 * S);
    g.quadraticCurveTo(ex, ey - 0.03 * S, ex + 0.03 * S, ey - 0.014 * S);
    g.stroke();
    // Brow.
    g.strokeStyle = shade(look.hair, luminance(look.hair) > 0.5 ? -0.35 : 0);
    g.lineWidth = 0.02 * S;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(ex - side * 0.03 * S, ey - 0.052 * S);
    g.quadraticCurveTo(ex, ey - 0.066 * S, ex + side * 0.034 * S, ey - 0.048 * S);
    g.stroke();
  }

  // Nose and mouth.
  g.strokeStyle = dark;
  g.lineWidth = 0.012 * S;
  g.beginPath();
  g.moveTo(X(0.243), Y(0.5));
  g.quadraticCurveTo(X(0.228), Y(0.43), X(0.238), Y(0.415));
  g.lineTo(X(0.262), Y(0.415));
  g.stroke();
  g.strokeStyle = shade(skin, -0.42);
  g.lineWidth = 0.014 * S;
  g.beginPath();
  g.moveTo(X(0.215), Y(0.335));
  g.quadraticCurveTo(X(0.25), Y(0.318), X(0.285), Y(0.335));
  g.stroke();

  // Hair painted on the scalp, so the hairline is right whatever shape of hair sits on top.
  g.fillStyle = look.hair;
  g.globalAlpha = style === "buzz" || style === "mohawk" ? 0.72 : 1;
  g.beginPath();
  g.moveTo(0, 0);
  for (let k = 0; k <= 64; k += 1) g.lineTo((k / 64) * S, Y(hairline(k / 64, style)));
  g.lineTo(S, 0);
  g.closePath();
  g.fill();
  g.globalAlpha = 1;
}

/** Shirt and face textures for everyone in the match. */
export function buildSkins(sim) {
  const shirts = sheet();
  const faces = sheet();
  const gs = shirts.getContext("2d");
  const gf = faces.getContext("2d");
  sim.players.forEach((p, i) => {
    const team = sim.teams[p.team];
    const kit = p.role === "G" ? team.kit.keeper : team.kit;
    inCell(gs, i, () => drawShirt(gs, kit, p.info, p.info.look.skin));
    inCell(gf, i, () => drawFace(gf, p.info.look));
  });
  return { shirts: finish(shirts), faces: finish(faces), shirtCanvas: shirts, faceCanvas: faces };
}
