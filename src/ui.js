// The menus: home, squad, collection, packs and the match screen shell.
import { careerLine, careerSheet } from "./careerSheet.mjs";
import { ROLES_433 } from "./match3d/config.mjs";
import { HOME_KIT, RIVALS, buildHomeSquad } from "./match3d/sim/squads.mjs";

(function () {
  // Filled in when the game is built; empty while developing.
  const BUILD_STAMP = typeof __BUILD_STAMP__ !== "undefined" ? __BUILD_STAMP__ : "";

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function rarityClass(rarity) {
    return `rarity-${rarity.toLowerCase()}`;
  }

  function hexToRgb(hex) {
    const normalized = String(hex || "").replace("#", "");
    if (!/^[0-9a-f]{6}$/i.test(normalized)) {
      return { r: 217, g: 161, b: 122 };
    }

    return {
      r: parseInt(normalized.slice(0, 2), 16),
      g: parseInt(normalized.slice(2, 4), 16),
      b: parseInt(normalized.slice(4, 6), 16),
    };
  }

  function rgbToHex({ r, g, b }) {
    return `#${[r, g, b]
      .map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0"))
      .join("")}`;
  }

  function mixColor(color, target, amount) {
    const base = hexToRgb(color);
    const mix = hexToRgb(target);
    return rgbToHex({
      r: base.r + (mix.r - base.r) * amount,
      g: base.g + (mix.g - base.g) * amount,
      b: base.b + (mix.b - base.b) * amount,
    });
  }

  function hairSvg(portrait) {
    const hair = portrait.hair || "#222222";
    const headband = portrait.headband;
    const hairShadow = mixColor(hair, "#000000", 0.28);

    if (portrait.hairStyle === "buzz") {
      return `
        <ellipse cx="80" cy="50" rx="33" ry="22" fill="${hair}" />
        <path d="M49 57c14-15 49-19 65-2-5-20-20-31-36-31-17 0-28 12-29 33Z" fill="${hairShadow}" opacity=".35" />
      `;
    }

    if (portrait.hairStyle === "mohawk") {
      return `
        <path d="M52 53c8-29 27-32 39-28 13 4 19 18 18 30-11-8-25-10-57-2Z" fill="${hair}" />
        <path d="M72 18c11 9 20 19 24 35-10-9-19-11-29-8 1-12 2-20 5-27Z" fill="${hair}" opacity=".9" />
      `;
    }

    if (portrait.hairStyle === "topknot") {
      return `
        <circle cx="83" cy="20" r="13" fill="${hairShadow}" />
        <circle cx="82" cy="17" r="11" fill="${hair}" />
        <path d="M49 56c6-33 30-39 50-26 10 7 14 17 12 29-13-13-42-17-62-3Z" fill="${hair}" />
        <path d="M55 54c16-10 38-11 55 4-6-19-20-28-36-27-12 1-20 8-19 23Z" fill="${hairShadow}" opacity=".38" />
      `;
    }

    if (portrait.hairStyle === "ponytail") {
      return `
        <path d="M50 55c8-31 32-38 51-24 10 8 14 21 10 34-10-16-38-21-61-10Z" fill="${hair}" />
        <path d="M104 49c24 6 25 33 6 45-1-18-6-31-20-38Z" fill="${hair}" opacity=".92" />
      `;
    }

    if (portrait.hairStyle === "curly" || portrait.hairStyle === "tight-curls") {
      const scale = portrait.hairStyle === "tight-curls" ? 0.82 : 1;
      return `
        <circle cx="54" cy="48" r="${13 * scale}" fill="${hair}" />
        <circle cx="67" cy="35" r="${14 * scale}" fill="${hair}" />
        <circle cx="84" cy="31" r="${15 * scale}" fill="${hair}" />
        <circle cx="101" cy="43" r="${14 * scale}" fill="${hair}" />
        <circle cx="109" cy="58" r="${12 * scale}" fill="${hair}" />
        <path d="M52 62c14-20 65-20 76 3-18-5-48-8-76-3Z" fill="${hair}" />
        <path d="M58 63c20-8 39-8 58 1-11-13-49-15-58-1Z" fill="${hairShadow}" opacity=".42" />
      `;
    }

    if (portrait.hairStyle === "headband-curls") {
      return `
        <circle cx="52" cy="50" r="15" fill="${hair}" />
        <circle cx="67" cy="35" r="15" fill="${hair}" />
        <circle cx="86" cy="31" r="17" fill="${hair}" />
        <circle cx="105" cy="42" r="16" fill="${hair}" />
        <circle cx="114" cy="60" r="14" fill="${hair}" />
        <rect x="47" y="53" width="69" height="10" rx="5" fill="${headband || "#ffffff"}" />
      `;
    }

    if (portrait.hairStyle === "messy") {
      return `
        <path d="M48 57c4-31 24-40 43-35 13 3 24 16 21 36-18-9-42-13-64-1Z" fill="${hair}" />
        <path d="M54 57c15-9 36-11 56 2-5-20-19-30-37-29-12 1-20 9-19 27Z" fill="${hairShadow}" opacity=".35" />
        <path d="M58 34 48 16l24 16 6-22 13 24 20-15-7 24Z" fill="${hair}" />
      `;
    }

    if (portrait.hairStyle === "flat") {
      return `
        <path d="M49 55c5-26 21-34 42-32 15 1 25 13 25 31-22-7-43-8-67 1Z" fill="${hair}" />
        <path d="M55 54c18-5 34-5 55 1-8-13-22-19-38-16-9 1-15 6-17 15Z" fill="${hairShadow}" opacity=".34" />
      `;
    }

    if (portrait.hairStyle === "classic") {
      return `
        <path d="M51 53c6-26 25-34 45-28 12 4 19 16 18 31-18-12-43-13-63-3Z" fill="${hair}" />
        <path d="M59 51c13-7 31-10 51 4-5-15-15-23-29-23-12 0-20 7-22 19Z" fill="${hairShadow}" opacity=".36" />
      `;
    }

    return `<path d="M50 57c7-29 27-38 48-28 9 5 15 16 14 29-18-12-40-14-62-1Z" fill="${hair}" />`;
  }

  function headshotSvg(player, locked = false) {
    const portrait = player.portrait || {};
    const gradientId = `portrait-bg-${player.id}`;
    const skin = portrait.skin || "#d9a17a";
    const skinLight = mixColor(skin, "#ffffff", 0.22);
    const skinShadow = mixColor(skin, "#6b2f1f", 0.34);
    const skinDeep = mixColor(skin, "#3f1f16", 0.48);
    const shirt = portrait.shirt || "#2563eb";
    const shirtShadow = mixColor(shirt, "#000000", 0.22);
    const shirtLight = mixColor(shirt, "#ffffff", 0.18);
    const eyeColor = portrait.eye || "#1f2937";
    const mouthColor = mixColor(skin, "#7f1d1d", 0.46);

    if (locked) {
      return `
        <svg class="headshot is-silhouette" viewBox="0 0 160 190" role="img" aria-label="Locked player silhouette">
          <defs>
            <linearGradient id="${gradientId}" x1="0" x2="1" y1="0" y2="1">
              <stop offset="0%" stop-color="#f8fafc" />
              <stop offset="100%" stop-color="#cbd5e1" />
            </linearGradient>
          </defs>
          <rect width="160" height="190" rx="18" fill="url(#${gradientId})" />
          <circle cx="80" cy="72" r="34" fill="#94a3b8" />
          <path d="M31 170c8-38 31-57 49-57s41 19 49 57Z" fill="#64748b" />
          <text x="80" y="86" text-anchor="middle" font-size="38" font-weight="900" fill="#f8fafc">?</text>
        </svg>
      `;
    }

    return `
      <svg class="headshot" viewBox="0 0 160 190" role="img" aria-label="${escapeHtml(player.name)} headshot">
        <defs>
          <linearGradient id="${gradientId}" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stop-color="${portrait.background || "#f8fafc"}" />
            <stop offset="100%" stop-color="${portrait.accent || "#cbd5e1"}" />
          </linearGradient>
          <radialGradient id="${gradientId}-skin" cx="39%" cy="30%" r="75%">
            <stop offset="0%" stop-color="${skinLight}" />
            <stop offset="58%" stop-color="${skin}" />
            <stop offset="100%" stop-color="${skinShadow}" />
          </radialGradient>
          <linearGradient id="${gradientId}-shirt" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stop-color="${shirtLight}" />
            <stop offset="62%" stop-color="${shirt}" />
            <stop offset="100%" stop-color="${shirtShadow}" />
          </linearGradient>
          <filter id="${gradientId}-shadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="8" stdDeviation="6" flood-color="#0f172a" flood-opacity=".22" />
          </filter>
        </defs>
        <rect width="160" height="190" rx="18" fill="url(#${gradientId})" />
        <ellipse cx="80" cy="175" rx="60" ry="13" fill="#0f172a" opacity=".12" />
        <g filter="url(#${gradientId}-shadow)">
          <path d="M51 118c7-13 18-20 29-20s22 7 29 20l9 63H42Z" fill="${skinShadow}" />
          <path d="M34 181c7-42 31-63 46-63s39 21 46 63Z" fill="url(#${gradientId}-shirt)" />
          <path d="M50 176c8-22 18-33 30-33s22 11 30 33Z" fill="${shirtShadow}" opacity=".22" />
          <path d="M58 126h44l-22 29Z" fill="${portrait.accent || "#ffffff"}" opacity=".94" />
          <path d="M68 116c5 8 19 8 24 0v26c-5 7-19 7-24 0Z" fill="${skin}" />
          <path d="M68 118c8 8 16 8 24 0v9c-8 5-16 5-24 0Z" fill="${skinDeep}" opacity=".22" />
          <circle cx="47" cy="76" r="10" fill="${skinShadow}" />
          <circle cx="113" cy="76" r="10" fill="${skinShadow}" />
          <circle cx="47" cy="75" r="7" fill="${skin}" />
          <circle cx="113" cy="75" r="7" fill="${skin}" />
          <path d="M46 77c2-4 5-6 8-4" stroke="${skinDeep}" stroke-width="2" stroke-linecap="round" fill="none" opacity=".35" />
          <path d="M114 77c-2-4-5-6-8-4" stroke="${skinDeep}" stroke-width="2" stroke-linecap="round" fill="none" opacity=".35" />
          <path d="M80 32c25 0 40 19 40 47 0 32-16 51-40 51S40 111 40 79c0-28 15-47 40-47Z" fill="url(#${gradientId}-skin)" />
          <path d="M45 78c4 28 18 44 37 44 15 0 27-9 34-28-2 26-17 41-37 41-23 0-37-20-34-57Z" fill="${skinDeep}" opacity=".13" />
          <path d="M81 63c-4 12-6 24-6 33 3 3 8 3 12 0" stroke="${skinDeep}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".34" />
          <path d="M56 69c6-4 15-4 21-1" stroke="${portrait.hair || "#222222"}" stroke-width="3.2" stroke-linecap="round" fill="none" opacity=".7" />
          <path d="M86 68c6-3 15-3 21 1" stroke="${portrait.hair || "#222222"}" stroke-width="3.2" stroke-linecap="round" fill="none" opacity=".7" />
          <path d="M59 78c4-4 11-4 16 0" stroke="#f8fafc" stroke-width="5.2" stroke-linecap="round" opacity=".9" />
          <path d="M87 78c5-4 12-4 16 0" stroke="#f8fafc" stroke-width="5.2" stroke-linecap="round" opacity=".9" />
          <circle cx="67" cy="78" r="2.5" fill="${eyeColor}" />
          <circle cx="95" cy="78" r="2.5" fill="${eyeColor}" />
          <circle cx="66.2" cy="77.2" r=".75" fill="#ffffff" opacity=".82" />
          <circle cx="94.2" cy="77.2" r=".75" fill="#ffffff" opacity=".82" />
          <path d="M66 104c8 4 20 4 28 0" stroke="${mouthColor}" stroke-width="3" stroke-linecap="round" fill="none" opacity=".78" />
          <path d="M62 101c10 12 27 12 37 0-2 14-9 21-19 21s-16-7-18-21Z" fill="${portrait.hair || "#222222"}" opacity="${portrait.beard ? ".64" : "0"}" />
          <path d="M68 93c7 3 17 3 24 0" stroke="${portrait.hair || "#222222"}" stroke-width="3" stroke-linecap="round" opacity="${portrait.beard ? ".46" : "0"}" />
          ${hairSvg(portrait)}
        </g>
        <path d="M18 22c28-13 83-14 124 10" stroke="#ffffff" stroke-width="13" stroke-linecap="round" opacity=".15" />
      </svg>
    `;
  }

  function playerPhoto(player) {
    if (!player.photoUrl) {
      return headshotSvg(player);
    }

    return `
      <span class="photo-shell">
        <span class="photo-fallback">${headshotSvg(player)}</span>
        <img
          class="headshot headshot-photo"
          src="${escapeHtml(player.photoUrl)}"
          alt="${escapeHtml(player.name)} photo"
          loading="eager"
          decoding="async"
          onload="this.previousElementSibling.style.display='none'; this.style.opacity='1';"
          onerror="this.style.display='none';"
        />
      </span>
    `;
  }


  const data = () => window.GAME_DATA;
  const careerOf = (id) => (window.PLAYER_CAREERS || {})[id] || null;
  const ROLE_ORDER = ROLES_433.map((slot) => slot.role);

  // ---------------------------------------------------------------- cards

  function attributes(player) {
    const cell = (value, label) => `<span><b>${escapeHtml(value)}</b>${label}</span>`;
    return `<span class="card-attrs">${cell(player.speed, "SPD")}${cell(player.shot, "SHO")}${cell(player.dribble, "DRI")}${cell(player.defense, "DEF")}</span>`;
  }

  /**
   * One collectible card, with a button under it that opens the player's real career record.
   * Options: `locked` (not yet won from a pack), `selectable` + `selected` (choosing a captain),
   * `tag` (a short note such as "Starts · LW"), `career: false` to leave the button off.
   */
  function playerCard(player, options = {}) {
    const { locked = false, selectable = false, selected = false, tag = "", career = true } = options;
    const classes = ["player-card", rarityClass(player.rarity), locked ? "is-locked" : "", selected ? "is-selected" : ""].filter(Boolean).join(" ");
    const grade = player.grade || Math.round((player.speed + player.shot + player.dribble + player.defense) * 2.5);
    const flag = selected ? `<span class="card-flag">Captain${tag ? ` · ${escapeHtml(tag)}` : ""}</span>` : tag ? `<span class="card-flag is-quiet">${escapeHtml(tag)}</span>` : "";
    const body = `
      <span class="card-top" aria-label="${escapeHtml(grade)} rated ${escapeHtml(player.position || "ST")}"><b>${escapeHtml(grade)}</b><i>${escapeHtml(player.position || "ST")}</i></span>
      <span class="card-photo">${locked ? headshotSvg(player, true) : playerPhoto(player)}</span>
      <span class="card-name">${escapeHtml(player.name)}</span>
      ${locked ? `<span class="card-locked">In a pack somewhere</span>` : attributes(player)}
      <span class="card-career">${escapeHtml(careerLine(player, careerOf(player.id)))}</span>
      ${flag}`;
    const main =
      selectable && !locked
        ? `<button class="${classes}" type="button" data-action="select-player" data-player-id="${escapeHtml(player.id)}" aria-pressed="${selected}">${body}</button>`
        : `<article class="${classes}">${body}</article>`;
    const more = career
      ? `<button class="card-more" type="button" data-action="career" data-player-id="${escapeHtml(player.id)}">Career stats</button>`
      : "";
    return `<div class="card-slot">${main}${more}</div>`;
  }

  function specialCard(card, locked = false) {
    return `
      <article class="special-card ${locked ? "is-locked" : ""}">
        <span>${escapeHtml(card.type)}</span>
        <strong>${locked ? "Locked special" : escapeHtml(card.name)}</strong>
        <p>${locked ? "Open Special Packs to reveal this card." : escapeHtml(card.bonus)}</p>
      </article>
    `;
  }

  // ---------------------------------------------------------------- the career sheet

  function closeCareer() {
    const open = document.querySelector("dialog.sheet");
    if (open) open.remove();
  }

  /** Open a player's real career record over the page. */
  function openCareer(app, playerId) {
    closeCareer();
    const player = data().allPlayers.find((p) => p.id === playerId);
    if (!player) return;
    const locked = !app.isUnlocked(player.id);
    const dialog = document.createElement("dialog");
    dialog.className = `sheet ${rarityClass(player.rarity)}`;
    dialog.setAttribute("aria-labelledby", "sheet-title");
    dialog.innerHTML = `
      <div class="sheet-body">
        <button class="sheet-close" type="button" data-close>Close</button>
        ${careerSheet(player, careerOf(player.id), {
          photo: locked ? headshotSvg(player, true) : playerPhoto(player),
          asOf: window.PLAYER_CAREERS_AS_OF || "",
          today: new Date().toISOString().slice(0, 10),
        })}
      </div>`;
    // A click on the dimmed page behind the sheet lands on the dialog itself.
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog || event.target.closest("[data-close]")) dialog.close();
    });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  // ---------------------------------------------------------------- the match playing behind the home screen

  let backdrop = null;

  function startBackdrop(app) {
    if (backdrop) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const host = document.createElement("div");
    host.id = "backdrop";
    host.setAttribute("aria-hidden", "true");
    document.body.prepend(host);
    const entry = { host, game: null };
    backdrop = entry;
    window.__backdrop = entry;
    const begin = (MatchGame) => {
      if (backdrop !== entry) return;
      if (entry.game) entry.game.destroy();
      entry.game = new MatchGame(host, {
        attract: true,
        captain: app.getSelectedPlayer(),
        cards: data().allPlayers.filter((player) => app.isUnlocked(player.id)),
        tier: app.getDifficultyTier().id,
        onEnd: () => setTimeout(() => begin(MatchGame), 1500),
      });
      host.classList.add("is-live");
    };
    import("./match3d/MatchGame.mjs")
      .then(({ MatchGame }) => begin(MatchGame))
      .catch((error) => console.warn("The match behind the menu could not start.", error));
  }

  function stopBackdrop() {
    if (!backdrop) return;
    if (backdrop.game) backdrop.game.destroy();
    backdrop.host.remove();
    backdrop = null;
    window.__backdrop = null;
  }

  // ---------------------------------------------------------------- shared pieces

  function topBar(app) {
    const screen = app.state.screen;
    const packs = app.getPackCount();
    const tab = (action, label, on) =>
      `<button class="tab ${on ? "is-current" : ""}" type="button" data-action="${action}" ${on ? 'aria-current="page"' : ""}>${label}</button>`;
    return `
      <header class="topbar">
        <button class="brand" type="button" data-action="start"><i class="brand-ball" aria-hidden="true"></i>Bench to Ballon d'Or</button>
        <nav class="tabs" aria-label="Main">
          ${tab("start", "Home", screen === "start")}
          ${tab("lineup", "Squad", screen === "lineup")}
          ${tab("collection", "Collection", screen === "collection")}
          ${tab("packs", `Packs${packs ? ` <b class="tab-count">${packs}</b>` : ""}`, screen === "pack")}
        </nav>
        <div class="wallet">
          <span><b>${app.state.coins}</b> coins</span>
          <span><b>${app.state.wins}</b> ${app.state.wins === 1 ? "win" : "wins"}</span>
        </div>
      </header>`;
  }

  function pageHeader(title, copy, actions = "") {
    return `
      <header class="page-header">
        <div>
          <h1>${escapeHtml(title)}</h1>
          ${copy ? `<p>${escapeHtml(copy)}</p>` : ""}
        </div>
        ${actions ? `<div class="header-actions">${actions}</div>` : ""}
      </header>
    `;
  }

  function confettiMarkup() {
    return Array.from({ length: 18 })
      .map((_, index) => `<span class="confetti-piece piece-${index + 1}"></span>`)
      .join("");
  }

  function meter(done, total) {
    const share = total > 0 ? Math.round((done / total) * 100) : 0;
    return `<span class="meter" aria-hidden="true"><i style="width:${share}%"></i></span>`;
  }

  function draftPicker(app) {
    return `
      <div class="draft-options">
        ${data().drafts
          .map((draft) => {
            const cards = draft.ids.length;
            const unlocked = draft.ids.filter((id) => app.isUnlocked(id)).length;
            const on = draft.name === app.state.selectedDraft;
            return `
              <button class="draft-option ${on ? "is-selected" : ""}" type="button" data-action="select-draft"
                data-draft-name="${escapeHtml(draft.name)}" aria-pressed="${on}">
                <strong>${escapeHtml(draft.name)}</strong>
                <span>${unlocked} / ${cards} cards</span>
                ${meter(unlocked, cards)}
              </button>`;
          })
          .join("")}
      </div>`;
  }

  function packShop(app) {
    return `
      <div class="pack-shop">
        ${data().packTypes
          .map((packType) => {
            // Nothing new left in it: not for sale, so coins are never spent on an empty pack.
            const soldOut = app.getPackStock(packType.id) < 1;
            return `
              <div class="pack-shop-item ${soldOut ? "is-sold-out" : ""}">
                <div>
                  <strong>${escapeHtml(packType.name)}</strong>
                  <span>${soldOut ? "You have every card this pack can give." : escapeHtml(packType.description)}</span>
                </div>
                <button class="secondary-btn" type="button" data-action="buy-pack" data-pack-type="${escapeHtml(packType.id)}"
                  ${soldOut || app.state.coins < packType.cost ? "disabled" : ""}>
                  ${soldOut ? "All collected" : `${packType.cost} coins`}
                </button>
              </div>`;
          })
          .join("")}
      </div>`;
  }

  function kitSwatch(kit) {
    const second = kit.pattern === "plain" ? kit.shirt : kit.patternColor;
    return `<i class="kit" style="--a:${kit.shirt};--b:${second}" aria-hidden="true"></i>`;
  }

  function versus(app) {
    const rival = RIVALS[app.getDifficultyTier().id] || RIVALS.easy;
    return `
      <div class="versus">
        <span>${kitSwatch(HOME_KIT)}Bench FC</span>
        <b>v</b>
        <span>${kitSwatch(rival.kit)}${escapeHtml(rival.name)}</span>
      </div>`;
  }

  /** What to do with your winnings: shown on the squad screen when there is something to open or buy. */
  function news(app) {
    const packs = app.getPackCount();
    // A pack they can pay for that still has something new in it.
    const canBuy = data().packTypes.some((pack) => app.state.coins >= pack.cost && app.getPackStock(pack.id) > 0);
    const milestone = app.state.lastMilestone ? `<strong>${escapeHtml(app.state.lastMilestone)}</strong>` : "";
    let line = "";
    if (packs > 0) line = `${packs === 1 ? "A pack is" : `${packs} packs are`} waiting to be opened.`;
    else if (canBuy) line = `You have ${app.state.coins} coins: enough for a pack.`;
    if (!milestone && !line) return "";
    return `
      <div class="news">
        <div>${milestone}${line ? `<span>${line}</span>` : ""}</div>
        ${line ? `<button class="secondary-btn" type="button" data-action="packs">${packs > 0 ? "Open packs" : "Go to the pack shop"}</button>` : ""}
      </div>`;
  }

  // ---------------------------------------------------------------- screens

  function renderStart(app) {
    const unlockedCount = app.getUnlockedLegendCount();
    const legendTotal = data().legendCards.length;
    const difficulty = app.getDifficultyTier();
    const packs = app.getPackCount();
    app.root.innerHTML = `
      ${topBar(app)}
      <section class="home">
        <div class="home-hero">
          <p class="game-label">Win matches · open packs · collect legends</p>
          <h1>Bench to Ballon d'Or</h1>
          <p class="lead">You start with fourteen of the unluckiest players ever to sit on a bench. Beat the rival, earn coins, and open packs until the legends are yours.</p>
          <div class="button-row">
            <button class="primary-btn is-big" type="button" data-action="play">Play</button>
            <button class="ghost-btn is-big" type="button" data-action="start-friendly">2 players</button>
          </div>
          <div class="next-match difficulty-${difficulty.id}">
            <span class="mini-label">Next match · ${escapeHtml(difficulty.label)}</span>
            ${versus(app)}
            <p>${escapeHtml(difficulty.description)}</p>
            <p class="milestone">${escapeHtml(app.getNextMilestone())}</p>
          </div>
        </div>
        <aside class="home-side">
          <div class="panel">
            <div class="panel-head">
              <h2>Legends</h2>
              <span><b>${unlockedCount}</b> / ${legendTotal} collected</span>
            </div>
            ${meter(unlockedCount, legendTotal)}
            <p class="panel-note">Pick the draft your Target Draft Packs pull from.</p>
            ${draftPicker(app)}
          </div>
          <div class="panel">
            <div class="panel-head">
              <h2>Pack shop</h2>
              ${packs ? `<button class="link-btn" type="button" data-action="packs">Open ${packs} waiting</button>` : `<span><b>${app.state.coins}</b> coins to spend</span>`}
            </div>
            ${packShop(app)}
          </div>
        </aside>
      </section>
    `;
  }

  function renderLineup(app) {
    const captain = app.getSelectedPlayer();
    const difficulty = app.getDifficultyTier();
    const rival = RIVALS[difficulty.id] || RIVALS.easy;
    const available = data().allPlayers.filter((player) => app.isUnlocked(player.id));
    // Who actually starts: the captain, then the best of the other cards, position by position.
    const eleven = buildHomeSquad(available, captain);
    const roleOf = new Map(eleven.map((player) => [player.cardId, player.role]));
    const order = (player) => (roleOf.has(player.id) ? ROLE_ORDER.indexOf(roleOf.get(player.id)) : 100 - (player.grade || 0) / 1000);
    const sorted = [...available].sort((a, b) => order(a) - order(b));
    const offside = app.state.offside !== false;

    app.root.innerHTML = `
      ${topBar(app)}
      <section class="screen">
        ${pageHeader(
          "Pick your captain",
          "Your captain always starts. The best of your other cards fill the rest of the eleven, and you control whoever is nearest the ball.",
        )}
        <div class="match-bar">
          <div class="match-bar-info">
            <span class="mini-label">Next match · ${escapeHtml(difficulty.label)}</span>
            <div class="versus">
              <span>${kitSwatch(HOME_KIT)}Bench FC</span>
              <b>v</b>
              <span>${kitSwatch(rival.kit)}${escapeHtml(rival.name)}</span>
            </div>
            <span class="match-bar-note">Captain: <b>${escapeHtml(captain.name)}</b> · ${escapeHtml(app.getNextMilestone())}</span>
          </div>
          <div class="match-bar-actions">
            <button class="toggle ${offside ? "is-on" : ""}" type="button" data-action="toggle-offside" aria-pressed="${offside}"
              title="Turn the offside rule on or off">Offside rule: ${offside ? "on" : "off"}</button>
            <button class="ghost-btn" type="button" data-action="start-friendly" title="Two people on one keyboard. Equal teams. No coins or wins change.">2-player friendly</button>
            <button class="primary-btn is-big" type="button" data-action="start-match">Start Match</button>
          </div>
        </div>
        ${news(app)}
        <div class="card-grid">
          ${sorted
            .map((player) =>
              playerCard(player, {
                selectable: true,
                selected: player.id === app.state.selectedPlayerId,
                tag: roleOf.has(player.id) ? `Starts · ${roleOf.get(player.id)}` : "",
              }),
            )
            .join("")}
        </div>
      </section>
    `;
  }

  function renderCollection(app) {
    const unlockedCount = app.getUnlockedLegendCount();
    const legendTotal = data().legendCards.length;
    const specialUnlocked = data().specialCards.filter((card) => app.isSpecialUnlocked(card.id)).length;
    const complete = app.isCollectionComplete();
    app.root.innerHTML = `
      ${topBar(app)}
      <section class="screen">
        ${pageHeader("Collection", `${unlockedCount} of ${legendTotal} legends collected. Every card has the player's real career record: press Career stats.`)}
        ${
          complete
            ? `<div class="complete-banner"><strong>Collection complete</strong><span>All ${legendTotal} legends are yours. Keep playing for coins and bragging rights.</span></div>`
            : ""
        }
        ${data()
          .drafts.map((draft) => {
            const cards = draft.ids.map((id) => data().getPlayerById(id));
            const have = cards.filter((card) => app.isUnlocked(card.id)).length;
            return `
              <div class="collection-section">
                <div class="panel-head">
                  <h2>${escapeHtml(draft.name)}</h2>
                  <span><b>${have}</b> / ${cards.length}</span>
                </div>
                <div class="card-grid">
                  ${cards.map((card) => playerCard(card, { locked: !app.isUnlocked(card.id) })).join("")}
                </div>
              </div>`;
          })
          .join("")}
        <div class="collection-section">
          <div class="panel-head">
            <h2>Special cards</h2>
            <span><b>${specialUnlocked}</b> / ${data().specialCards.length}</span>
          </div>
          <div class="special-grid">
            ${data()
              .specialCards.map((card) => specialCard(card, !app.isSpecialUnlocked(card.id)))
              .join("")}
          </div>
        </div>
        <div class="danger-zone">
          <span>Start again from nothing: this wipes your cards, coins, wins and losses.</span>
          <button class="danger-btn" type="button" data-action="reset-save">Reset Save</button>
        </div>
      </section>
    `;
  }

  function renderPack(app) {
    const result = app.state.lastPackResult;
    const resultPlayer = result && result.playerId ? data().getPlayerById(result.playerId) : null;
    const resultSpecial = result && result.specialCardId ? data().getSpecialCardById(result.specialCardId) : null;
    const packCount = app.getPackCount();
    const nextPackType = app.state.packQueue[0] ? data().getPackTypeById(app.state.packQueue[0]) : null;
    const resultPackType = result && result.packTypeId ? data().getPackTypeById(result.packTypeId) : null;
    const packTitle = resultPackType ? resultPackType.name : nextPackType ? nextPackType.name : "Pack";
    const opened = Boolean(result && result.type && result.type !== "empty");
    const waiting = packCount === 1 ? "1 pack is waiting" : `${packCount} packs are waiting`;
    const again = packCount > 0 ? `<button class="secondary-btn" type="button" data-action="open-pack">Open the next pack</button>` : "";
    const done = (strong, text) => `<div class="complete-banner"><strong>${strong}</strong><span>${text}</span></div>`;

    let reveal = "";
    if (resultPlayer) {
      reveal = `
        <div class="confetti" aria-hidden="true">${confettiMarkup()}</div>
        <p class="game-label">New card unlocked!</p>
        ${app.state.lastMilestone ? `<div class="milestone-callout">${escapeHtml(app.state.lastMilestone)}</div>` : ""}
        ${playerCard(resultPlayer)}
        ${result.complete ? done("Collection complete", `All ${data().legendCards.length} legends are now yours.`) : ""}
        <div class="button-row">
          <button class="primary-btn" type="button" data-action="use-player" data-player-id="${escapeHtml(resultPlayer.id)}">Make captain</button>
          ${again}
        </div>`;
    } else if (resultSpecial) {
      reveal = `
        <div class="confetti" aria-hidden="true">${confettiMarkup()}</div>
        <p class="game-label">Special card unlocked!</p>
        ${specialCard(resultSpecial)}
        ${result.complete ? done("Special set complete", "All special cards are now yours.") : ""}
        <div class="button-row">
          <button class="primary-btn" type="button" data-action="collection">View collection</button>
          ${again}
        </div>`;
    } else if (result && result.type === "complete") {
      reveal = `
        <p class="game-label">Collection complete</p>
        <h2>You already have every legend, so here are 50 coins instead.</h2>
        <div class="button-row"><button class="primary-btn" type="button" data-action="lineup">Back to squad</button>${again}</div>`;
    } else if (result && result.type === "special-complete") {
      reveal = `
        <p class="game-label">Special set complete</p>
        <h2>You already have every special card, so here are 75 coins instead.</h2>
        <div class="button-row"><button class="primary-btn" type="button" data-action="collection">View collection</button>${again}</div>`;
    } else if (packCount > 0) {
      reveal = `
        <h2>Ready?</h2>
        <p class="pack-note">${waiting}. Next up: ${escapeHtml(nextPackType.name)}.</p>
        <button class="primary-btn is-big" type="button" data-action="open-pack">Open Pack</button>`;
    }

    app.root.innerHTML = `
      ${topBar(app)}
      <section class="screen pack-screen ${opened ? "has-reveal" : ""}">
        ${pageHeader(
          "Packs",
          opened
            ? `You opened ${/^[aeiou]/i.test(packTitle) ? "an" : "a"} ${packTitle}.`
            : packCount > 0
              ? `${waiting}.`
              : "No packs waiting. Buy one with the coins you win in matches.",
        )}
        <div class="pack-layout">
          <div class="pack-visual ${opened ? "is-open" : ""}">
            <div class="pack-shine"></div>
            <strong>BTB</strong>
            <span>${escapeHtml(packTitle)}</span>
          </div>
          <div class="pack-result">
            ${reveal}
            <div class="pack-buy">
              <div class="panel-head">
                <h2>Pack shop</h2>
                <span><b>${app.state.coins}</b> coins to spend</span>
              </div>
              ${packShop(app)}
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderMatch(app) {
    const selectedPlayer = app.getSelectedPlayer();
    const difficulty = app.getDifficultyTier();
    const friendly = app.matchMode === "friendly";

    app.root.innerHTML = `
      <section class="match-screen m3d-screen">
        <div class="m3d-stage" id="match-stage">
          <div id="match-result" class="match-result" aria-live="polite"></div>
          <div class="touch-controls" aria-label="Touch controls">
            <div class="touch-stick" data-touch-stick aria-label="Move">
              <span class="touch-stick-ring" aria-hidden="true"></span>
              <span class="touch-stick-knob" aria-hidden="true"></span>
            </div>
            <div class="touch-actions" aria-label="Actions">
              <button type="button" data-touch-button="pass" aria-label="Pass or switch player">Pass</button>
              <button type="button" data-touch-button="shoot" aria-label="Shoot or tackle">Shoot</button>
              <button type="button" data-touch-button="lob" aria-label="Lob or slide">Lob</button>
              <button type="button" data-touch-button="through" aria-label="Through ball">Thru</button>
              <button type="button" data-touch-sprint aria-label="Sprint">Sprint</button>
            </div>
          </div>
        </div>
      </section>
    `;

    const stage = app.root.querySelector("#match-stage");
    const resultOverlay = app.root.querySelector("#match-result");

    // A career match is banked once, the moment it is decided: at the final whistle, or at the goal that
    // wins next-goal-wins. Closing the page during the celebration or on the result screen loses nothing.
    let banked = null;
    const bank = (result) => {
      if (banked || friendly) return;
      banked = result;
      app.recordMatch(result);
    };
    // Quitting once the match is decided (during the celebration of the winning goal, say) leaves the
    // same way the result screen does, so what the win brought is still announced on the squad screen.
    const onQuit = () => {
      if (banked) app.finishMatch(banked);
      else app.setScreen("lineup");
    };

    const onEnd = (result) => {
      const { home, away } = result.stats;
      const share = Math.round(home.possessionShare * 100);
      const minute = (goal) => (goal.minute.extra ? `${goal.minute.base}+${goal.minute.extra}'` : `${goal.minute.base}'`);
      const goals = result.goals
        .map(
          (goal) =>
            `<li class="${goal.team === 0 ? "for" : "against"}">${escapeHtml(goal.name)}${goal.own ? " (own goal)" : ""} <span>${minute(goal)}</span></li>`,
        )
        .join("");
      // A friendly changes nothing in the save. A career match was banked the moment it was decided
      // (see `bank`); this is the same match, so it is marked as already counted.
      bank(result);
      result.recorded = true;
      app.pendingMatchResult = friendly ? null : result;
      app.friendlyOver = friendly;
      app.resultShownAt = performance.now();
      stage.classList.add("is-over");
      const heading = friendly
        ? result.drawn
          ? "It's a draw"
          : `${result.won ? "Player 1" : "Player 2"} wins`
        : result.drawn
          ? "Match drawn"
          : result.won
            ? "Match won"
            : "Match lost";
      const reward = friendly
        ? "A friendly: no coins or wins change."
        : result.drawn
          ? "Nobody could find a winner. You earned 40 coins."
          : result.won
            ? "You earned 125 coins."
            : "You earned 10 coins.";
      // Five red cards for one side: fewer than seven players, and the match cannot go on.
      const abandoned = result.abandoned >= 0
        ? friendly
          ? `Abandoned: Player ${result.abandoned + 1} had five players sent off, and a side needs seven to carry on.`
          : result.abandoned === 0
            ? "Abandoned: five of your players were sent off, and a side needs seven to carry on. The match goes to the other side."
            : `Abandoned: ${escapeHtml(result.teams[1])} had five players sent off, so the match is yours.`
        : "";
      const party = friendly ? !result.drawn : result.won;
      resultOverlay.classList.add("is-visible");
      resultOverlay.innerHTML = `
        <div class="result-panel">
          ${party ? `<div class="confetti match-confetti" aria-hidden="true">${confettiMarkup()}</div>` : ""}
          <p class="game-label">${heading}</p>
          <h2>${result.playerScore} - ${result.aiScore}</h2>
          <p class="result-teams">${escapeHtml(result.teams[0])} v ${escapeHtml(result.teams[1])}</p>
          ${abandoned ? `<p class="result-note">${abandoned}</p>` : ""}
          ${goals ? `<ul class="result-goals ${friendly ? "is-friendly" : ""}" aria-label="Goals">${goals}</ul>` : ""}
          <div class="match-stat-grid" aria-label="Match stats">
            <span>Shots <strong>${home.shots} - ${away.shots}</strong></span>
            <span>On target <strong>${home.onTarget} - ${away.onTarget}</strong></span>
            <span>Passes <strong>${home.passesCompleted}/${home.passes} - ${away.passesCompleted}/${away.passes}</strong></span>
            <span>Tackles won <strong>${home.tacklesWon} - ${away.tacklesWon}</strong></span>
            <span>Saves <strong>${home.saves} - ${away.saves}</strong></span>
            <span>Possession <strong>${share}% - ${100 - share}%</strong></span>
          </div>
          <p>${reward}</p>
          <button class="primary-btn is-big" type="button" data-action="${friendly ? "lineup" : "finish-match"}">Continue</button>
        </div>
      `;
    };

    // The match broke and stopped itself. Say so, and offer the way back. A match that was already
    // decided leaves the way the result screen does, so what the win brought is still announced.
    const onError = () => {
      app.pendingMatchResult = banked;
      app.friendlyOver = !banked; // nothing to record: Enter goes back to the squad
      app.resultShownAt = performance.now();
      stage.classList.add("is-over");
      resultOverlay.classList.add("is-visible");
      resultOverlay.innerHTML = `
        <div class="result-panel">
          <p class="game-label">Match stopped</p>
          <h2 class="is-words">Something went wrong</h2>
          <p>The match could not carry on.${friendly ? "" : banked ? " The result had already been counted, so it is safe." : " Nothing was lost: your coins, wins and cards are as they were."}</p>
          <button class="primary-btn is-big" type="button" data-action="${banked ? "finish-match" : "lineup"}">Back to squad</button>
        </div>
      `;
    };

    // Enter (or A on a controller) leaves the result screen. Enter is also a shoot key in a two-player
    // match, so a press in the first second, while people are still mashing buttons, is ignored.
    const leaveResult = () => {
      if (!app.pendingMatchResult && !app.friendlyOver) return false;
      if (performance.now() - app.resultShownAt < 1000) return true;
      if (app.pendingMatchResult) app.finishMatch(app.pendingMatchResult);
      else app.setScreen("lineup");
      return true;
    };

    // Some browsers only let sound start from inside a press or a click. This runs inside the one that
    // started the match; by the time the match itself has loaded, that moment has passed.
    let audio = null;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) audio = new AudioContextClass({ latencyHint: "interactive" });
    } catch (error) {
      audio = null;
    }
    const dropAudio = () => {
      if (audio) audio.close().catch(() => {});
      audio = null;
    };

    import("./match3d/MatchGame.mjs")
      .then(({ MatchGame }) => {
        if (!app.root.contains(stage)) {
          dropAudio();
          return;
        }
        app.currentGame = new MatchGame(stage, {
          audio,
          captain: selectedPlayer,
          cards: data().allPlayers.filter((player) => app.isUnlocked(player.id)),
          wins: app.state.wins,
          tier: difficulty.id,
          players: friendly ? 2 : 1,
          friendly,
          offside: app.state.offside !== false,
          onEnd,
          onError,
          onDecided: bank,
          onQuit,
          onContinue: leaveResult,
        });
        audio = null; // the match owns it now, and closes it when it is taken down
        window.__game = app.currentGame;
        bindTouchControls(app);
      })
      .catch((error) => {
        dropAudio();
        console.error("The match could not start.", error);
        stage.insertAdjacentHTML(
          "beforeend",
          `<div class="match-result is-visible"><div class="result-panel"><h2 class="is-words">The match could not start</h2><p>${escapeHtml(error && error.message ? error.message : error)}</p><button class="primary-btn" type="button" data-action="lineup">Back to squad</button></div></div>`,
        );
      });

    app.currentMatchKeyHandler = function (event) {
      if (event.key !== "Enter" || event.repeat) return;
      if (leaveResult()) event.preventDefault();
    };
    window.addEventListener("keydown", app.currentMatchKeyHandler);
  }

  function bindTouchControls(app) {
    const controls = app.root.querySelector(".touch-controls");
    const input = app.currentGame && app.currentGame.input;
    if (!controls || !input || app.currentTouchCleanup) return;

    const stick = controls.querySelector("[data-touch-stick]");
    const stickKnob = controls.querySelector(".touch-stick-knob");
    let stickPointerId = null;
    const setStickAxis = (event) => {
      const rect = stick.getBoundingClientRect();
      const radius = Math.max(1, Math.min(rect.width, rect.height) / 2);
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const rawX = event.clientX - centerX;
      const rawY = event.clientY - centerY;
      const distance = Math.hypot(rawX, rawY);
      const scale = Math.min(1, distance / radius);
      const x = distance > 0 ? (rawX / distance) * scale : 0;
      const y = distance > 0 ? (rawY / distance) * scale : 0;
      input.setVirtualAxis(x, y);
      if (stickKnob) {
        stickKnob.style.transform = `translate(${x * 28}px, ${y * 28}px)`;
      }
    };
    const resetStick = () => {
      stickPointerId = null;
      input.setVirtualAxis(0, 0);
      stick?.classList.remove("is-active");
      if (stickKnob) stickKnob.style.transform = "translate(0, 0)";
    };
    const releasePointer = (pointerId) => {
      if (stickPointerId === pointerId) resetStick();
      // Only what this finger was on lets go: the other thumb's stick or button is left as it is.
      controls.querySelectorAll(`[data-pointer-id="${pointerId}"]`).forEach((button) => {
        if (button.hasAttribute("data-touch-sprint")) input.setVirtualSprint(false);
        if (button.dataset.touchButton) input.setVirtualButton(button.dataset.touchButton, false);
        delete button.dataset.pointerId;
        button.classList.remove("is-active");
      });
    };
    const onPointerDown = (event) => {
      if (event.target.closest("[data-touch-stick]")) {
        event.preventDefault();
        stickPointerId = event.pointerId;
        stick.classList.add("is-active");
        try {
          stick.setPointerCapture?.(event.pointerId);
        } catch (error) {
          // Synthetic pointer events used in tests may not have an active pointer capture target.
        }
        setStickAxis(event);
        return;
      }

      const button = event.target.closest("button");
      if (!button) return;
      event.preventDefault();
      button.dataset.pointerId = String(event.pointerId);
      button.classList.add("is-active");
      try {
        button.setPointerCapture?.(event.pointerId);
      } catch (error) {
        // Synthetic pointer events used in tests may not have an active pointer capture target.
      }
      if (button.dataset.touchButton) input.setVirtualButton(button.dataset.touchButton, true);
      if (button.hasAttribute("data-touch-sprint")) input.setVirtualSprint(true);
    };
    const onPointerMove = (event) => {
      if (event.pointerId !== stickPointerId) return;
      event.preventDefault();
      setStickAxis(event);
    };
    const onPointerEnd = (event) => releasePointer(event.pointerId);

    controls.addEventListener("pointerdown", onPointerDown);
    controls.addEventListener("pointermove", onPointerMove);
    controls.addEventListener("pointerup", onPointerEnd);
    controls.addEventListener("pointercancel", onPointerEnd);
    controls.addEventListener("lostpointercapture", onPointerEnd);
    app.currentTouchCleanup = () => {
      controls.removeEventListener("pointerdown", onPointerDown);
      controls.removeEventListener("pointermove", onPointerMove);
      controls.removeEventListener("pointerup", onPointerEnd);
      controls.removeEventListener("pointercancel", onPointerEnd);
      controls.removeEventListener("lostpointercapture", onPointerEnd);
      input.setVirtualAxis(0, 0);
      input.setVirtualSprint(false);
    };
  }


  function cleanup(app) {
    if (app.currentGame) {
      app.currentGame.destroy();
      app.currentGame = null;
    }
    window.__game = null;
    app.friendlyOver = false;

    if (app.currentTouchCleanup) {
      app.currentTouchCleanup();
      app.currentTouchCleanup = null;
    }

    if (app.currentMatchKeyHandler) {
      window.removeEventListener("keydown", app.currentMatchKeyHandler);
      app.currentMatchKeyHandler = null;
    }
  }

  function bindActions(app) {
    app.root.onclick = function (event) {
      const target = event.target.closest("[data-action]");
      if (!target) return;

      const action = target.dataset.action;

      if (action === "play") app.setScreen("lineup");
      if (action === "start") app.setScreen("start");
      if (action === "collection") app.setScreen("collection");
      if (action === "lineup") app.setScreen("lineup");
      if (action === "packs") app.setScreen("pack");
      if (action === "start-match") app.startMatch("career");
      if (action === "start-friendly") app.startMatch("friendly");
      if (action === "toggle-offside") app.toggleOffside();
      if (action === "open-pack") app.openPack();
      if (action === "buy-pack") app.buyPack(target.dataset.packType);
      if (action === "finish-match") app.finishMatch(app.pendingMatchResult);
      if (action === "reset-save") app.resetSave();
      if (action === "select-player") app.selectPlayer(target.dataset.playerId);
      if (action === "select-draft") app.selectDraft(target.dataset.draftName);
      if (action === "career") openCareer(app, target.dataset.playerId);
      if (action === "use-player") {
        app.selectPlayer(target.dataset.playerId);
        app.setScreen("lineup");
      }
    };
  }

  const FOCUS_KEYS = { action: "data-action", playerId: "data-player-id", draftName: "data-draft-name", packType: "data-pack-type" };

  /**
   * Where the keyboard is, for somebody working the menus without a mouse: a redraw would otherwise
   * send them back to the top of the page after every press. Null for mouse and touch use.
   */
  function keyboardFocus(app) {
    const el = document.activeElement;
    if (!el || !el.dataset || !el.dataset.action || !app.root.contains(el)) return null;
    try {
      if (!el.matches(":focus-visible")) return null;
    } catch {
      return null;
    }
    const selector = Object.entries(FOCUS_KEYS)
      .filter(([key]) => el.dataset[key] !== undefined)
      .map(([key, attribute]) => `[${attribute}="${el.dataset[key].replace(/["\\]/g, "\\$&")}"]`)
      .join("");
    return { selector, index: [...app.root.querySelectorAll(selector)].indexOf(el) };
  }

  function restoreFocus(app, focus) {
    if (!focus) return;
    const matches = app.root.querySelectorAll(focus.selector);
    const again = matches[focus.index] || matches[0];
    if (again && !again.disabled) again.focus({ preventScroll: true });
  }

  function render(app) {
    const focus = keyboardFocus(app);
    cleanup(app);
    closeCareer();
    app.pendingMatchResult = null;
    const screen = app.state.screen;
    document.body.dataset.screen = screen;
    // The home screen has a match playing behind it; it keeps running while you click about on that screen.
    if (screen === "start") startBackdrop(app);
    else stopBackdrop();
    const scroll = app.lastScreen === screen ? window.scrollY : 0;

    if (screen === "lineup") renderLineup(app);
    else if (screen === "collection") renderCollection(app);
    else if (screen === "pack") renderPack(app);
    else if (screen === "match") renderMatch(app);
    else renderStart(app);

    if (BUILD_STAMP && screen !== "match") {
      app.root.insertAdjacentHTML("beforeend", `<p class="build-stamp">Build ${escapeHtml(BUILD_STAMP)}</p>`);
    }
    bindActions(app);
    // Choosing a captain redraws the page: stay where you were. A new screen starts at the top.
    window.scrollTo(0, scroll);
    restoreFocus(app, focus);
    app.lastScreen = screen;
  }

  window.GameUI = {
    playerCard,
    render,
  };
})();
