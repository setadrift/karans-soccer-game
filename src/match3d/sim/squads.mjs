// Turns cards into two teams of eleven.
import { ROLES_433 } from "../config.mjs";
import { clamp } from "../math.mjs";

// How well a card's position suits each role on the pitch, 0 to 1.
const FIT = {
  G: { G: 1 },
  LB: { LB: 1, RB: 0.75, CB: 0.7, LW: 0.5, CM: 0.45 },
  RB: { RB: 1, LB: 0.75, CB: 0.7, RW: 0.5, CM: 0.45 },
  CB: { CB: 1, RB: 0.65, LB: 0.65, CM: 0.45 },
  CM: { CM: 1, CAM: 0.85, CB: 0.5, LB: 0.45, RB: 0.45 },
  CDM: { CM: 1, CB: 0.75, CAM: 0.7, RB: 0.5, LB: 0.5 },
  CAM: { CAM: 1, CM: 0.9, ST: 0.7, LW: 0.7, RW: 0.7 },
  LW: { LW: 1, RW: 0.85, CAM: 0.7, ST: 0.7, LB: 0.5 },
  RW: { RW: 1, LW: 0.85, CAM: 0.7, ST: 0.7, RB: 0.5 },
  ST: { ST: 1, LW: 0.75, RW: 0.75, CAM: 0.7 },
};

const NUMBERS = { G: 1, LB: 3, CB: 4, RB: 2, CM: 8, CDM: 6, CAM: 10, LW: 11, ST: 9, RW: 7 };

export const HOME_KIT = Object.freeze({
  shirt: "#d6202f", sleeve: "#d6202f", trim: "#ffffff", pattern: "plain", patternColor: "#b3141f",
  shorts: "#ffffff", socks: "#d6202f", number: "#ffffff",
  keeper: { shirt: "#f2c81e", sleeve: "#f2c81e", trim: "#1b1b1b", pattern: "plain", patternColor: "#e0b50f", shorts: "#1b1b1b", socks: "#f2c81e", number: "#1b1b1b" },
});

/** The rival side changes with the difficulty, so moving up feels like meeting a bigger club. */
export const RIVALS = Object.freeze({
  easy: {
    name: "Sunday League XI",
    short: "SUN",
    kit: {
      shirt: "#2a5bd7", sleeve: "#2a5bd7", trim: "#ffffff", pattern: "plain", patternColor: "#1f47ad",
      shorts: "#16306f", socks: "#2a5bd7", number: "#ffffff",
      keeper: { shirt: "#1f9b61", sleeve: "#1f9b61", trim: "#0c3a25", pattern: "plain", patternColor: "#187a4c", shorts: "#0c3a25", socks: "#1f9b61", number: "#ffffff" },
    },
  },
  medium: {
    name: "Harbour City",
    short: "HAR",
    kit: {
      shirt: "#f4f4f0", sleeve: "#14161c", trim: "#14161c", pattern: "stripes", patternColor: "#14161c",
      shorts: "#14161c", socks: "#14161c", number: "#e8b923",
      keeper: { shirt: "#e8641b", sleeve: "#e8641b", trim: "#2b1206", pattern: "plain", patternColor: "#c45212", shorts: "#2b1206", socks: "#e8641b", number: "#ffffff" },
    },
  },
  hard: {
    name: "Royal Athletic",
    short: "ROY",
    kit: {
      shirt: "#ffffff", sleeve: "#ffffff", trim: "#5b2a9d", pattern: "sash", patternColor: "#5b2a9d",
      shorts: "#ffffff", socks: "#ffffff", number: "#5b2a9d",
      keeper: { shirt: "#23262e", sleeve: "#23262e", trim: "#a8ff3e", pattern: "plain", patternColor: "#30343f", shorts: "#23262e", socks: "#23262e", number: "#a8ff3e" },
    },
  },
});

// What each rival can do, by position: role, speed, shot, dribble, defense. The same for every club;
// how well they use it is set by the difficulty.
const RIVAL_RATINGS = [
  ["G", 4, 2, 4, 7], ["LB", 5, 3, 4, 6], ["CB", 4, 3, 3, 8], ["CB", 5, 2, 3, 8], ["RB", 6, 3, 5, 5], ["CM", 6, 5, 6, 6],
  ["CDM", 6, 5, 6, 6], ["CAM", 7, 6, 7, 3], ["LW", 7, 6, 7, 3], ["ST", 6, 8, 5, 3], ["RW", 8, 6, 6, 3],
];

// Made-up players for each club: name, skin, hair colour, hair style, extras. In the order of the ratings above.
const RIVAL_PLAYERS = {
  easy: [
    ["Sunday League Stopper", "#e0b08a", "#3b2a1d", "short", { beard: true }],
    ["Back Post Bruno", "#c68b5f", "#17120f", "curly", {}],
    ["Header Harold", "#e6bd9b", "#a8552a", "buzz", {}],
    ["Slide Tackle Sam", "#7a4b32", "#0f0f0f", "flat", { beard: true }],
    ["Overlap Omar", "#a46a45", "#14100d", "tight-curls", {}],
    ["Pressing Pete", "#e3b691", "#d7a750", "side-part", {}],
    ["Box-to-Box Ben", "#6b4029", "#0f0f0f", "buzz", {}],
    ["Tricky Theo", "#d9a47a", "#2b1c12", "messy", {}],
    ["Cutback Kai", "#c9966b", "#161616", "topknot", {}],
    ["Poacher Paulo", "#b87a50", "#15110e", "mohawk", { beard: true }],
    ["Rocket Ryan", "#ecc6a6", "#c4642d", "short", {}],
  ],
  medium: [
    ["Lighthouse Leo", "#d8a67e", "#1c1512", "classic", {}],
    ["Dockside Dan", "#ecc9aa", "#b9762f", "messy", {}],
    ["Captain Crane", "#6f4530", "#0e0e0e", "buzz", { beard: true }],
    ["Iron Ivan", "#e7c2a2", "#d9c07a", "flat", {}],
    ["Ferry Femi", "#5c3a26", "#0d0d0d", "tight-curls", {}],
    ["Harbour Hugo", "#c99468", "#2a1b12", "side-part", { beard: true }],
    ["Tugboat Tariq", "#a8704a", "#141010", "short", { beard: true }],
    ["Seagull Sami", "#deb08a", "#3a2618", "curly", {}],
    ["Wavey Wes", "#8a5a3c", "#101010", "headband-curls", { headband: "#e8b923" }],
    ["Stormy Stefan", "#f0cfb2", "#8c4a22", "mohawk", {}],
    ["Jetski Jay", "#b57b52", "#17110d", "topknot", {}],
  ],
  hard: [
    ["Sir Savealot", "#e2b48f", "#4a3323", "side-part", { beard: true }],
    ["Duke Diego", "#c58d62", "#120e0c", "flat", {}],
    ["Baron Boris", "#efcdb0", "#c9a24e", "classic", {}],
    ["Count Kofi", "#56351f", "#0c0c0c", "buzz", {}],
    ["Lord Luca", "#d7a47c", "#241710", "messy", { beard: true }],
    ["Prince Pablo", "#bb8358", "#16100d", "curly", {}],
    ["Sir Nico Knight", "#e9c3a3", "#6b3d1e", "short", {}],
    ["Majestic Malik", "#774a31", "#0f0f0f", "tight-curls", { beard: true }],
    ["Earl Enzo", "#d2a074", "#1b1411", "topknot", {}],
    ["King Karim", "#9c6642", "#100d0b", "mohawk", { beard: true }],
    ["Regal Rafa", "#e5ba95", "#3b2516", "headband-curls", { headband: "#5b2a9d" }],
  ],
};

const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

function passRating(card, role) {
  const vision = role === "CM" || role === "CAM" || role === "CDM" ? 0.8 : role === "G" ? 1.2 : 0;
  return clamp(num(card.dribble, 5) * 0.6 + num(card.shot, 5) * 0.4 + vision, 0, 10);
}

function toSquadPlayer(card, slot, number, captain) {
  const role = ROLES_433[slot].role;
  const portrait = card.portrait || {};
  const words = String(card.name || "Player").trim().split(/\s+/);
  return {
    cardId: card.id,
    name: card.name,
    // Shirt and commentary name: last word, unless that is a suffix or tiny.
    shortName: words.length > 1 && words[words.length - 1].length > 2 ? words.slice(1).join(" ") : card.name,
    shirtName: (words.length > 1 && words[words.length - 1].length > 2 ? words.slice(1).join(" ") : String(card.name || "")).toUpperCase(),
    role,
    slot,
    number,
    captain,
    photoUrl: card.photoUrl || null,
    grade: num(card.grade, 50),
    rate: {
      speed: num(card.speed, 5),
      shot: num(card.shot, 5),
      dribble: num(card.dribble, 5),
      defense: num(card.defense, 5),
      pass: passRating(card, role),
      keep: role === "G" ? clamp(num(card.defense, 5) * 0.8 + 1.4, 0, 10) : 1,
    },
    look: {
      skin: portrait.skin || "#c68b5f",
      hair: portrait.hair || "#1d1512",
      hairStyle: portrait.hairStyle || "short",
      beard: Boolean(portrait.beard),
      headband: portrait.headband || null,
      height: 1,
    },
  };
}

/** Pick the best eleven from the unlocked cards, with the captain always in the side. */
export function buildHomeSquad(cards, captain) {
  const pool = [];
  const seen = new Set();
  for (const card of [captain, ...(cards || [])]) {
    if (card && !seen.has(card.id)) {
      seen.add(card.id);
      pool.push(card);
    }
  }
  const lead = captain || pool[0];
  const slots = Array(11).fill(null);
  const used = new Set();
  const fit = (card, role) => FIT[role][card.position] || 0;
  const worth = (card, role) => (role === "G") !== (card.position === "G") ? -100 : fit(card, role) * 60 + num(card.grade, 50) * 0.9;

  if (lead) {
    let slot = 0;
    for (let i = 1; i < 11; i += 1) if (worth(lead, ROLES_433[i].role) > worth(lead, ROLES_433[slot].role)) slot = i;
    slots[slot] = lead;
    used.add(lead.id);
  }
  // Take the strongest remaining card-and-role pairing each time, so a star is never left out for a filler.
  for (;;) {
    let best = null;
    for (let i = 0; i < 11; i += 1) {
      if (slots[i]) continue;
      for (const card of pool) {
        if (used.has(card.id)) continue;
        const score = worth(card, ROLES_433[i].role);
        if (!best || score > best.score) best = { i, card, score };
      }
    }
    if (!best || best.score < -50) break;
    slots[best.i] = best.card;
    used.add(best.card.id);
  }
  for (let i = 0; i < 11; i += 1) {
    if (!slots[i]) {
      slots[i] = { id: `bench-${i}`, name: `Bench Player ${i + 1}`, position: ROLES_433[i].role, grade: 45, speed: 4, shot: 3, dribble: 3, defense: 4 };
    }
  }
  const taken = new Set();
  return slots.map((card, i) => {
    let number = NUMBERS[ROLES_433[i].role];
    if (taken.has(number)) number = 5;
    while (taken.has(number)) number += 1;
    taken.add(number);
    return toSquadPlayer(card, i, number, lead ? card.id === lead.id : i === 9);
  });
}

/**
 * The rival eleven for a club ("easy" | "medium" | "hard"). Give `mirror` (a home squad) for a friendly
 * between two people: the rivals then get exactly the same abilities, position for position.
 */
export function buildRivalSquad(tier = "easy", mirror = null) {
  const names = RIVAL_PLAYERS[tier] || RIVAL_PLAYERS.easy;
  return RIVAL_RATINGS.map(([, speed, shot, dribble, defense], i) => {
    const [name, skin, hair, hairStyle, extra] = names[i];
    const role = ROLES_433[i].role;
    const card = { id: `rival-${i}`, name, position: role, grade: 82, speed, shot, dribble, defense, portrait: { skin, hair, hairStyle, ...extra } };
    const player = toSquadPlayer(card, i, i === 3 ? 5 : NUMBERS[role], i === 2);
    player.shortName = name;
    player.shirtName = name.split(" ").pop().toUpperCase();
    if (mirror && mirror[i]) {
      player.rate = { ...mirror[i].rate };
      player.grade = mirror[i].grade;
    }
    return player;
  });
}
