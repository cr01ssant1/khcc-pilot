// The admin and Welfare Officer's two list pages:
//   /admin          Actions: what needs doing (new forms, unpaid fees, flags to sort out)
//   /admin/players  Players: every child, with search and filters
// Both are read only; each child links to their record, where the changes are made.

import { ROLE_NAMES, STATUS_NAMES, FLAGS, doneMessage, flagsFor, flagTags, page, teamLabel,
  h, tel, fmtDate, todayISO, ageOn } from "./admin-ui.js";
import { audit, allTeams, extraTeamsMap } from "./admin-data.js";
import { loadSettings } from "./registrations.js";

const HAS_MEDICAL = "(m.disability = 'yes' OR trim(coalesce(m.medical, '')) <> '')";
const recordPath = (id) => `/admin/players/${id}`;

async function loadPlayers(db) {
  const { results } = await db.prepare(`
    SELECT p.id, p.created_at, p.status, p.team, p.leaves_on, p.child_name, p.child_dob, p.school_year,
           p.parent_name, p.mobile, p.possible_duplicate_of, p.last_confirmed_at, p.c_photo_child,
           ${HAS_MEDICAL} AS has_medical
    FROM players p LEFT JOIN player_medical m ON m.player_id = p.id
    ORDER BY lower(p.child_name), p.id`).all();
  return results;
}

const childLink = (p) => `<a href="${recordPath(p.id)}">${h(p.child_name)}</a>`;
const dobAge = (p, today) => `${h(fmtDate(p.child_dob))} <span class="muted">(${ageOn(p.child_dob, today)})</span>`;

// A card with a count; with nothing in it, it shrinks to one line.
function card(title, count, body, { note = "", link = "" } = {}) {
  if (!count) {
    return `<section class="admin-card action-card action-card-done">
      <h2>${h(title)} <span class="action-count action-count-0">0</span></h2><p class="muted">Nothing to do.</p></section>`;
  }
  return `<section class="admin-card action-card">
    <h2>${h(title)} <span class="action-count">${count}</span></h2>
    ${note ? `<p class="small">${note}</p>` : ""}
    <div class="table-wrap"><table>${body}</table></div>
    ${link ? `<p class="small">${link}</p>` : ""}
  </section>`;
}

// ---- Actions ---------------------------------------------------------------------------

export async function actionsPage(env, official, url) {
  const db = env.DB;
  const isAdmin = official.role === "admin";
  const today = todayISO();
  const [players, extras, settings] = await Promise.all([loadPlayers(db), extraTeamsMap(db), loadSettings(db)]);
  const season = settings.current_season;
  const [unpaid, admins, pendingAccess] = isAdmin ? await Promise.all([
    db.prepare(`SELECT p.id, p.child_name, p.team, p.parent_name, p.mobile FROM fees f JOIN players p ON p.id = f.player_id
      WHERE f.season = ? AND f.status = 'unpaid' AND p.status = 'active' ORDER BY lower(p.child_name), p.id`).bind(season).all(),
    db.prepare("SELECT count(*) AS n FROM staff WHERE role = 'admin'").first(),
    db.prepare("SELECT email, name, role, added_at FROM staff WHERE access_confirmed_at IS NULL ORDER BY added_at").all(),
  ]) : [null, null, null];
  await audit(env, official, "view", null, "actions page");

  const names = Object.fromEntries(players.map((p) => [p.id, p.child_name]));
  const team = (p) => teamLabel(p.team, extras.get(p.id));
  const withFlag = (key) => players.filter((p) => flagsFor(p, today).some((f) => f.key === key));

  // 1. New forms
  const newForms = players.filter((p) => p.status === "new").sort((a, b) => b.id - a.id);
  const updateOf = (p) => p.possible_duplicate_of
    ? ` <span class="tag tag-warn">Possible update of <a href="${recordPath(p.possible_duplicate_of)}">${h(names[p.possible_duplicate_of] || `#${p.possible_duplicate_of}`)}</a></span>` : "";
  const newCard = card("New forms to review", newForms.length, `
    <thead><tr><th>Received</th><th>Child</th><th>Date of birth (age)</th><th>School year</th><th>Parent / guardian</th><th>To note</th></tr></thead>
    <tbody>${newForms.map((p) => `<tr>
      <td>${h(fmtDate(p.created_at))}</td><td>${childLink(p)}${updateOf(p)}</td><td>${dobAge(p, today)}</td>
      <td>${h(p.school_year)}</td><td>${h(p.parent_name)}</td><td>${flagTags(flagsFor(p, today))}</td></tr>`).join("")}</tbody>`,
    { note: "Open each form to approve it (choosing a team), merge it, or reject it." });

  // 2. Unpaid fees (admins only; the Welfare Officer doesn't see fees)
  const unpaidCard = isAdmin ? card(`Unpaid fees – ${season} season`, unpaid.results.length, `
    <thead><tr><th>Child</th><th>Team</th><th>Parent / guardian</th><th>Mobile</th></tr></thead>
    <tbody>${unpaid.results.map((p) => `<tr><td>${childLink(p)}</td><td>${team(p)}</td>
      <td>${h(p.parent_name)}</td><td>${tel(p.mobile)}</td></tr>`).join("")}</tbody>`,
    { note: "Active players only.", link: `<a href="/admin/fees?season=${h(season)}&amp;show=unpaid">Mark fees as paid on the Fees page →</a>` }) : "";

  // 3. Other things needing attention
  const simple = (list, extraHead = "", extraCell = () => "") => `
    <thead><tr><th>Child</th><th>Date of birth (age)</th><th>Team</th>${extraHead}</tr></thead>
    <tbody>${list.map((p) => `<tr><td>${childLink(p)}</td><td>${dobAge(p, today)}</td><td>${team(p)}</td>${extraCell(p)}</tr>`).join("")}</tbody>`;
  const agedOut = players.filter((p) => p.status === "active" && p.leaves_on < today);
  const noTeam = withFlag("noteam");
  const unconfirmed = withFlag("unconfirmed");
  const photo = withFlag("photo");

  // Officials added here but not yet confirmed as added to the Cloudflare Officials policy (admins only).
  const accessCard = isAdmin ? card("Officials not yet added in Cloudflare", pendingAccess.results.length, `
    <thead><tr><th>Official</th><th>Role</th><th>Added</th><th></th></tr></thead>
    <tbody>${pendingAccess.results.map((s) => `<tr>
      <td>${h(s.name)}<br><span class="small muted">${h(s.email)}</span></td>
      <td>${h(ROLE_NAMES[s.role] || s.role)}</td><td>${h(fmtDate(s.added_at))}</td>
      <td><form method="post" action="/admin/staff" class="admin-inline">
        <input type="hidden" name="action" value="confirm-access"><input type="hidden" name="email" value="${h(s.email)}">
        <input type="hidden" name="back" value="/admin">
        <button class="btn btn-sm btn-outline-green">Added in Cloudflare</button></form></td></tr>`).join("")}</tbody>`,
    { note: `They can't sign in until their email is on the Cloudflare <strong>Officials</strong> policy (Cloudflare dashboard → Zero Trust →
      Access controls → Applications → click "Officials" in the Policies column → Edit → add the email under Include → Save).
      Once you've done that, press <strong>Added in Cloudflare</strong>.` }) : "";

  const others = [
    card("Aged out but still active", agedOut.length, simple(agedOut, "<th>Left junior section</th>", (p) => `<td>${h(fmtDate(p.leaves_on))}</td>`),
      { note: "Their leaving date has passed. Open each one and use <strong>Mark as left</strong> (or set the leaving date by hand if they're staying on a year)." }),
    card("No team set", noTeam.length, simple(noTeam), { note: "Open each one and choose a main team in the <strong>Teams</strong> box." }),
    card("Not confirmed in 12 months", unconfirmed.length,
      simple(unconfirmed, "<th>Last confirmed</th><th>Parent's mobile</th>", (p) => `<td>${h(fmtDate(p.last_confirmed_at))}</td><td>${tel(p.mobile)}</td>`),
      { note: "Ask the parent whether anything has changed, then use <strong>Mark confirmed today</strong> on the record (or edit what has changed)." }),
    card("Now 12+: needs the player's own photo consent", photo.length, simple(photo),
      { note: "Players aged 12–16 give their own photo consent. Ask at the next check, then record it with <strong>Edit details</strong>." }),
    accessCard,
  ];
  const adminWarning = isAdmin && admins.n < 2
    ? `<p class="notice notice-warn">There is only one admin. <a href="/admin/staff">Add a second</a>, so the club is never locked out.</p>` : "";

  const total = newForms.length + (isAdmin ? unpaid.results.length + pendingAccess.results.length : 0) + agedOut.length + noTeam.length + unconfirmed.length + photo.length;
  return page(200, "Actions", official, `
    ${doneMessage(url)}
    <h1>Actions</h1>
    <p class="admin-summary">${total ? `<strong>${total}</strong> thing${total === 1 ? "" : "s"} to look at.` : "Nothing needs doing right now."}
      All players are on the <a href="/admin/players">Players</a> page.</p>
    ${adminWarning}
    ${newCard}
    ${unpaidCard}
    <h2 class="admin-subhead">Other things needing attention</h2>
    ${others.join("")}`);
}

// ---- Players ---------------------------------------------------------------------------

const STATUS_FILTERS = {
  current: ["Current (new and active)", (p) => p.status !== "left"],
  new: ["New – not reviewed", (p) => p.status === "new"],
  active: ["Active", (p) => p.status === "active"],
  left: ["Left", (p) => p.status === "left"],
  all: ["Everyone", () => true],
};

export async function playersPage(env, official, url) {
  const db = env.DB;
  const today = todayISO();
  const q = url.searchParams;
  const search = (q.get("q") || "").trim().replace(/\s+/g, " ").slice(0, 100);
  const status = Object.hasOwn(STATUS_FILTERS, q.get("status")) ? q.get("status") : "current";
  const flag = Object.hasOwn(FLAGS, q.get("flag")) ? q.get("flag") : "";

  const [players, extras, teams] = await Promise.all([loadPlayers(db), extraTeamsMap(db), allTeams(db)]);
  const teamNames = teams.map((t) => t.name);
  const teamFilter = q.get("team") === "none" || teamNames.includes(q.get("team")) ? q.get("team") : "";
  await audit(env, official, "view", null, "players list");

  const words = search.toLowerCase().split(" ").filter(Boolean);
  const shown = players.filter((p) => {
    if (!STATUS_FILTERS[status][1](p)) return false;
    if (teamFilter === "none" && p.team) return false;
    if (teamFilter && teamFilter !== "none" && p.team !== teamFilter && !(extras.get(p.id) || []).includes(teamFilter)) return false;
    if (flag && !flagsFor(p, today).some((f) => f.key === flag)) return false;
    if (words.length) {
      const text = `${p.child_name} ${p.parent_name}`.toLowerCase();
      if (!words.every((w) => text.includes(w))) return false;
    }
    return true;
  });

  const option = (value, label, current) => `<option value="${h(value)}"${value === current ? " selected" : ""}>${h(label)}</option>`;
  const filtered = search || status !== "current" || teamFilter || flag;
  const rows = shown.map((p) => `
    <tr${p.status === "left" ? ' class="row-left"' : ""}>
      <td>${childLink(p)}</td>
      <td>${dobAge(p, today)}</td>
      <td>${h(p.school_year)}</td>
      <td>${teamLabel(p.team, extras.get(p.id))}</td>
      <td>${h(p.parent_name)}</td>
      <td>${h(STATUS_NAMES[p.status] || p.status)}</td>
      <td>${h(fmtDate(p.leaves_on))}</td>
      <td>${flagTags(flagsFor(p, today))}</td>
    </tr>`).join("");

  return page(200, "Players", official, `
    ${doneMessage(url)}
    <h1>Players</h1>
    <section class="admin-card">
      <form method="get" action="/admin/players" class="admin-inline player-filters">
        <label class="af"><span>Search names</span>
          <input type="search" name="q" value="${h(search)}" maxlength="100" placeholder="Child or parent"></label>
        <label class="af"><span>Status</span><select name="status">
          ${Object.entries(STATUS_FILTERS).map(([k, [label]]) => option(k, label, status)).join("")}</select></label>
        <label class="af"><span>Team (main or also plays for)</span><select name="team">
          ${option("", "Any team", teamFilter)}${teamNames.map((t) => option(t, t, teamFilter)).join("")}${option("none", "No team set", teamFilter)}</select></label>
        <label class="af"><span>Flag</span><select name="flag">
          ${option("", "Any", flag)}${Object.entries(FLAGS).map(([k, label]) => option(k, label, flag)).join("")}</select></label>
        <button class="btn btn-sm btn-green">Show</button>
        ${filtered ? '<a href="/admin/players">Clear</a>' : ""}
      </form>
      <p class="admin-summary"><strong>${shown.length}</strong> player${shown.length === 1 ? "" : "s"}${filtered ? ` (of ${players.length})` : ""}</p>
      ${shown.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Child</th><th>Date of birth (age)</th><th>School year</th><th>Team</th><th>Parent / guardian</th>
          <th>Status</th><th>Leaves junior section</th><th>Flags</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>` : `<p class="muted">No players match.</p>`}
    </section>`);
}
