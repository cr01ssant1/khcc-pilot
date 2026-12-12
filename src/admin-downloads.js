// Downloads (/admin/downloads): spreadsheet (CSV) files, each one written to the audit log.
//   players.csv          admins and the Welfare Officer: every record, no medical details
//   players-medical.csv  the Welfare Officer only: the same, plus disability and medical details
//   fees.csv             admins and the Treasurer: one season's fees, with the Treasurer's columns only
// Values that a spreadsheet would run as a formula (starting with = + - @) are made into plain text.

import { STATUS_NAMES, CONSENTS, CONTACT_KINDS, page, section, h, todayISO, ageOn, notFound, noAccess } from "./admin-ui.js";
import { audit, extraTeamsMap } from "./admin-data.js";
import { parseList } from "./records.js";
import { seasons } from "./admin-fees.js";

const FILES = {
  players: { roles: ["admin", "welfare"], title: "All players (no medical details)", build: (db) => playersFile(db, false) },
  "players-medical": { roles: ["welfare"], title: "All players, with disability and medical details", build: (db) => playersFile(db, true) },
  fees: { roles: ["admin", "treasurer"], title: "Fees for one season", build: feesFile },
};

export async function downloadsPage(env, official) {
  const { current, all } = await seasons(env.DB);
  const mine = Object.entries(FILES).filter(([, f]) => f.roles.includes(official.role));
  const items = mine.map(([key, f]) => key === "fees"
    ? `<li>${h(f.title)}: ${all.map((s) => `<a href="/admin/downloads/fees.csv?season=${s}">${s}${s === current ? " (current)" : ""}</a>`).join(" · ")}</li>`
    : `<li><a href="/admin/downloads/${key}.csv">${h(f.title)}</a></li>`).join("");
  return page(200, "Downloads", official, `
    <h1>Downloads</h1>
    ${section("Spreadsheet files (CSV)", `<ul class="downloads">${items}</ul>
      <p class="small">Each download is recorded in the audit log. These files hold children's personal details:
        keep them on a club or password-protected device, don't email them on, and delete them when you've finished.</p>
      <p class="small muted">The files open in Excel, Numbers or Google Sheets.</p>`)}`);
}

export async function download(env, official, key, url) {
  const file = Object.hasOwn(FILES, key) ? FILES[key] : null;
  if (!file) return notFound(official);
  if (!file.roles.includes(official.role)) return noAccess(official);
  const { name, rows, detail } = await file.build(env.DB, url);
  if (!rows) return notFound(official, "No such season");
  await audit(env, official, "export", null, `${detail}, ${rows.length - 1} rows`);
  return new Response(`﻿${rows.map(csvLine).join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}-${todayISO()}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

// ---- CSV --------------------------------------------------------------------------------

// Plain numbers like "+44 7700 900000" or "-1" are safe; anything else starting with
// = + - @ (or a tab / return) could run as a formula, so it gets a leading apostrophe.
export function csvCell(value) {
  let s = value == null ? "" : String(value);
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().]*$/.test(s))) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csvLine = (cells) => cells.map(csvCell).join(",");
const yn = (v) => (v === "yes" ? "Yes" : v === "no" ? "No" : "");

// ---- the files ----------------------------------------------------------------------------

async function playersFile(db, withMedical) {
  const { results: players } = await db.prepare("SELECT * FROM players ORDER BY lower(child_name), id").all();
  const [{ results: contacts }, { results: medical }, extras] = await Promise.all([
    db.prepare("SELECT * FROM contacts").all(),
    withMedical ? db.prepare("SELECT * FROM player_medical").all() : { results: [] },
    extraTeamsMap(db),
  ]);
  const today = todayISO();
  const contact = (id, kind) => contacts.find((c) => c.player_id === id && c.kind === kind) || {};
  const med = (id) => medical.find((m) => m.player_id === id) || {};

  const header = ["Record", "Status", "Child's name", "Date of birth", "Age", "School year", "Team", "Also plays for",
    "Leaves junior section", "Parent / guardian", "Relationship", "Address", "Postcode", "Email", "Mobile",
    "Home telephone", "Work telephone",
    ...["name", "relationship", "mobile", "email"].map((f) => `${CONTACT_KINDS.parent2}: ${f}`),
    ...["name", "relationship", "telephone"].map((f) => `${CONTACT_KINDS.emergency}: ${f}`),
    ...["name", "relationship", "telephone"].map((f) => `${CONTACT_KINDS.emergency2}: ${f}`),
    ...(withMedical ? ["Disability", "Disability type", "Disability (other)", "Medical information", "Doctor (GP)", "Doctor's telephone"] : []),
    "Played cricket before", "Where played", "Club played for",
    ...CONSENTS.map(([, label]) => label),
    "Last confirmed", "Received"];

  const rows = players.map((p) => {
    const p2 = contact(p.id, "parent2"), e1 = contact(p.id, "emergency"), e2 = contact(p.id, "emergency2");
    const m = med(p.id);
    return [p.id, STATUS_NAMES[p.status] || p.status, p.child_name, p.child_dob, ageOn(p.child_dob, today), p.school_year,
      p.team, (extras.get(p.id) || []).join(", "), p.leaves_on, p.parent_name, p.parent_relationship,
      String(p.address || "").replace(/\s*\n\s*/g, ", "), p.postcode, p.email, p.mobile, p.home_tel, p.work_tel,
      p2.name, p2.relationship, p2.phone, p2.email,
      e1.name, e1.relationship, e1.phone,
      e2.name, e2.relationship, e2.phone,
      ...(withMedical ? [yn(m.disability), parseList(m.disability_types).join(", "), m.disability_other, m.medical, m.doctor, m.doctor_tel] : []),
      yn(p.played_before), parseList(p.played_where).join(", "), p.played_club,
      ...CONSENTS.map(([f]) => yn(p[f])),
      String(p.last_confirmed_at || "").slice(0, 10), String(p.created_at || "").slice(0, 10)];
  });
  return {
    name: withMedical ? "khcc-players-with-medical" : "khcc-players",
    rows: [header, ...rows],
    detail: withMedical ? "players list with medical details" : "players list (no medical details)",
  };
}

async function feesFile(db, url) {
  const { all } = await seasons(db);
  const season = url.searchParams.get("season");
  if (!all.includes(season)) return { rows: null };
  const { results } = await db.prepare(`
    SELECT f.season, f.status, f.paid_on, f.note, p.id, p.status AS player_status, p.child_name, p.team,
           p.parent_name, p.email, p.mobile
    FROM fees f JOIN players p ON p.id = f.player_id WHERE f.season = ? ORDER BY lower(p.child_name), p.id`).bind(season).all();
  const extras = await extraTeamsMap(db, results.map((r) => r.id));
  const header = ["Season", "Child's name", "Team", "Also plays for", "Player status", "Parent / guardian", "Email", "Mobile",
    "Fee status", "Date paid", "Note"];
  const rows = results.map((r) => [r.season, r.child_name, r.team, (extras.get(r.id) || []).join(", "),
    STATUS_NAMES[r.player_status] || r.player_status, r.parent_name, r.email, r.mobile,
    r.status, r.paid_on, r.note]);
  return { name: `khcc-fees-${season}`, rows: [header, ...rows], detail: `fees list ${season}` };
}
