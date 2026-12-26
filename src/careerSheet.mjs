// Turns a player's real career record (src/careers.js) into what the cards and the career sheet show.
// A number the source does not give is shown as a dash, never as zero.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const UNKNOWN = "–";

const escapeHtml = (value) =>
  String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");

const known = (v) => v !== null && v !== undefined;

/** 1011 -> "1,011"; a missing number -> a dash. */
export function count(value) {
  return known(value) ? Number(value).toLocaleString("en-GB") : UNKNOWN;
}

/** "1987-06-24" -> "24 June 1987". */
export function longDate(iso) {
  const [year, month, day] = String(iso).split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** Whole years from one date to another, both as "YYYY-MM-DD". */
export function yearsBetween(from, to) {
  const [fy, fm, fd] = String(from).split("-").map(Number);
  const [ty, tm, td] = String(to).split("-").map(Number);
  return ty - fy - (tm < fm || (tm === fm && td < fd) ? 1 : 0);
}

/** 2004, 2021 -> "2004–2021"; still there -> "2023–"; one year -> "1995". */
export function span(from, to) {
  if (!known(to)) return `${from}–`;
  return from === to ? String(from) : `${from}–${to}`;
}

/** Add up one column of rows. `partial` is true if any row has no number, so the total is a floor. */
function total(rows, column) {
  let sum = 0;
  let partial = false;
  for (const row of rows) {
    if (known(row[column])) sum += row[column];
    else partial = true;
  }
  return { sum, partial };
}

const atLeast = ({ sum, partial }) => `${count(sum)}${partial ? "+" : ""}`;

/** The handful of numbers that sum a career up. */
export function headline(career) {
  const games = total(career.clubs, 3);
  const goals = total(career.clubs, 4);
  const caps = total(career.country, 3);
  const countryGoals = total(career.country, 4);
  const whole = Boolean(career.all);
  return {
    whole, // true when the club numbers cover every competition, false when league matches only
    games: whole ? count(career.all[0]) : atLeast(games),
    goals: whole ? count(career.all[1]) : atLeast(goals),
    leagueGames: atLeast(games),
    leagueGoals: atLeast(goals),
    capped: career.country.length > 0,
    caps: atLeast(caps),
    countryGoals: atLeast(countryGoals),
    trophies: career.trophies.reduce((n, row) => n + row[1].length, 0),
    ballonsDor: (career.awards.find((row) => row[0] === "Ballon d'Or") || [null, []])[1].length,
  };
}

/** One line for the front of a card. */
export function careerLine(player, career) {
  if (!career) return "";
  const h = headline(career);
  const where = h.whole ? "" : " league";
  if (player.position === "G") return `${h.games}${where} games`;
  return `${h.goals}${where} goals · ${h.games} games`;
}

function wins([name, years]) {
  const times = years.length > 1 ? `<b class="sheet-times">×${years.length}</b>` : "";
  return `<li><span>${escapeHtml(name)}${times}</span><small>${years.map(escapeHtml).join(", ")}</small></li>`;
}

/**
 * The whole career sheet as HTML. `photo` is ready-made HTML for the picture, `asOf` the day the
 * records were read and `today` the day it is now, used for a living player's age (both "YYYY-MM-DD").
 */
export function careerSheet(player, career, { photo = "", asOf = "", today = asOf } = {}) {
  const title = `
    <header class="sheet-head">
      <div class="sheet-photo">${photo}</div>
      <div>
        <p class="sheet-kicker">${escapeHtml(player.position || "")}${player.grade ? ` · ${escapeHtml(player.grade)} rated` : ""}${player.draft ? ` · ${escapeHtml(player.draft)}` : ""}</p>
        <h2 id="sheet-title">${escapeHtml(player.name)}</h2>
        ${career ? `<p class="sheet-born">${bornLine(career, today)}</p>` : ""}
      </div>
    </header>`;
  if (!career) return `${title}<p class="sheet-note">There is no career record for this card.</p>`;

  const h = headline(career);
  const tiles = [
    [h.games, h.whole ? "Club games" : "League games"],
    [h.goals, h.whole ? "Club goals" : "League goals"],
    [h.capped ? h.caps : "0", "Games for country"],
    [h.capped ? h.countryGoals : "0", "Goals for country"],
    [count(h.trophies), "Trophies"],
  ];
  if (h.ballonsDor) tiles.push([count(h.ballonsDor), h.ballonsDor > 1 ? "Ballons d'Or" : "Ballon d'Or"]);

  const clubRows = career.clubs
    .map(
      ([club, from, to, games, goals, loan]) => `
        <tr>
          <td>${span(from, to)}</td>
          <th scope="row">${escapeHtml(club)}${loan ? ` <small>(loan)</small>` : ""}</th>
          <td>${count(games)}</td>
          <td>${count(goals)}</td>
        </tr>`,
    )
    .join("");
  const countryRows = career.country
    .map(
      ([team, from, to, games, goals]) => `
        <tr>
          <td>${span(from, to)}</td>
          <th scope="row">${escapeHtml(team)}</th>
          <td>${count(games)}</td>
          <td>${count(goals)}</td>
        </tr>`,
    )
    .join("");
  const source = `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(String(career.source).replaceAll(" ", "_"))}&oldid=${career.revision}`;

  return `
    ${title}
    <div class="sheet-tiles">
      ${tiles.map(([value, label]) => `<div><strong>${value}</strong><span>${label}</span></div>`).join("")}
    </div>
    <section>
      <h3>Clubs</h3>
      <table class="sheet-table">
        <thead><tr><th scope="col">Years</th><th scope="col">Club</th><th scope="col">League games</th><th scope="col">Goals</th></tr></thead>
        <tbody>${clubRows}</tbody>
        <tfoot>
          <tr><td></td><th scope="row">League total</th><td>${h.leagueGames}</td><td>${h.leagueGoals}</td></tr>
          ${career.all ? `<tr><td></td><th scope="row">All club competitions</th><td>${count(career.all[0])}</td><td>${count(career.all[1])}</td></tr>` : ""}
        </tfoot>
      </table>
    </section>
    <section>
      <h3>Country</h3>
      ${
        countryRows
          ? `<table class="sheet-table">
              <thead><tr><th scope="col">Years</th><th scope="col">Team</th><th scope="col">Games</th><th scope="col">Goals</th></tr></thead>
              <tbody>${countryRows}</tbody>
            </table>`
          : `<p class="sheet-note">Never played for a senior national team.</p>`
      }
    </section>
    <section>
      <h3>Trophies</h3>
      ${career.trophies.length ? `<ul class="sheet-wins">${career.trophies.map(wins).join("")}</ul>` : `<p class="sheet-note">No major trophies as a player.</p>`}
    </section>
    ${career.awards.length ? `<section><h3>Awards</h3><ul class="sheet-wins">${career.awards.map(wins).join("")}</ul></section>` : ""}
    <p class="sheet-source">
      Real career record from
      <a href="${source}" target="_blank" rel="noopener noreferrer">Wikipedia: ${escapeHtml(career.source)}</a>${asOf ? `, as it read on ${longDate(asOf)}` : ""}
      (text under CC BY-SA 4.0). A dash means the article gives no number; a plus means at least that many.
    </p>`;
}

function bornLine(career, today) {
  const height = career.height ? ` · ${career.height.toFixed(2)} m` : "";
  if (career.died) return `${longDate(career.born)} – ${longDate(career.died)} (aged ${yearsBetween(career.born, career.died)})${height}`;
  return `Born ${longDate(career.born)}${today ? ` (age ${yearsBetween(career.born, today)})` : ""}${height}`;
}
