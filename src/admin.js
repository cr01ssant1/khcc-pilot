// The officials' area: /admin.
//   Stage 3a: sign-in, new forms list, all players, one record (read only).
//   Stage 3b: reviewing new forms, merging possible updates, editing, confirming,
//             marking left, leaving-date override, flags.
//   Stage 3c/3d: extra teams on a record (here); teams and officials (admin-staff.js),
//             the coach's view (admin-coach.js), fees (admin-fees.js), downloads (admin-downloads.js).
// Plan: docs/registration-database-schema.md (Reviewing new forms, Build stages, Who sees what).
//
// Pages are plain HTML forms (no scripts). Every change:
//   - is only accepted from these pages (Origin check), so another site can't make one
//     with an official's sign-in;
//   - is checked again here, never trusting the browser;
//   - is written to the audit log in the same transaction (what changed, never the values).

import { getOfficial } from "./auth.js";
import { checkAnswers, leavesOn, loadSettings, isRealDate, PARENT_CONSENTS,
  SCHOOL_YEARS, DISABILITY_TYPES, PLAYED_WHERE } from "./registrations.js";
import { STATUS_NAMES, CONSENTS, CONTACT_KINDS, doneMessage, flagsFor, flagTags, expectedSchoolYear,
  page, redirect, section, dl, field, area, select, yesNo, checks, notFound, notAllowed, noAccess, badRequest,
  errorNotice, teamLabel, h, multiline, cap, answer, tel, mail, fmtDate, todayISO, ageOn } from "./admin-ui.js";
import { loadRecord, recordValues, formValues, parseList, flatten, changedLabels,
  unchangedSince, isStaleError, writeStatements, NOW_MS } from "./records.js";
import { auditStatement, audit, activeTeams, teamAllowed, extraTeamsMap } from "./admin-data.js";
import { teamsPage, teamsAction, staffPage, staffAction } from "./admin-staff.js";
import { coachHome, coachRecord } from "./admin-coach.js";
import { feesPage, saveFee, newSeasonPage, startSeason } from "./admin-fees.js";
import { downloadsPage, download } from "./admin-downloads.js";
import { activityPage, playerActivity } from "./admin-activity.js";

const FULL_VIEW_ROLES = ["admin", "welfare"];
const CONFIRM_HOW = ["phone", "email", "in person"];
const MAX_POST_BYTES = 100000;

const RECORD_PATH = /^\/admin\/players\/(\d{1,9})(?:\/([a-z-]+))?$/;
const GET_PAGES = { "": playerRecord, edit: editPage, compare: comparePage, delete: deletePage };
const POST_ACTIONS = { edit: saveEdit, approve, merge, separate, delete: deleteForm, confirm,
  left: markLeft, rejoin, "leaving-date": setLeavingDate, teams: saveTeams };

// Other pages: path -> { roles allowed, GET page, POST action }.
const PAGES = {
  "/admin/fees": { roles: ["admin", "treasurer"], get: feesPage, post: saveFee },
  "/admin/fees/new-season": { roles: ["admin"], get: newSeasonPage, post: startSeason },
  "/admin/teams": { roles: ["admin"], get: teamsPage, post: teamsAction },
  "/admin/staff": { roles: ["admin"], get: staffPage, post: staffAction },
  "/admin/downloads": { roles: ["admin", "welfare", "treasurer"], get: downloadsPage },
  "/admin/activity": { roles: ["admin"], get: activityPage },
};
const DOWNLOAD_PATH = /^\/admin\/downloads\/([a-z-]+)\.csv$/;

const HAS_MEDICAL = "(m.disability = 'yes' OR trim(coalesce(m.medical, '')) <> '')";

export async function handleAdmin(request, env) {
  const url = new URL(request.url);
  const method = request.method;
  if (!["GET", "HEAD", "POST"].includes(method)) {
    return page(405, "Not allowed", null, "<p>That isn't allowed here.</p>");
  }

  const official = await getOfficial(request, env);
  if (!official) {
    return page(403, "Sign-in needed", null, `
      <h1>Sign-in couldn't be confirmed</h1>
      <p>Please <a href="/cdn-cgi/access/logout">sign out</a>, then open <a href="/admin">/admin</a> again to sign in with your email code.</p>`);
  }
  if (!official.role) {
    return page(403, "No access", null, `
      <h1>No access</h1>
      <p>You're signed in as <strong>${h(official.email)}</strong>, but that email isn't on the club's list of officials.</p>
      <p>If you should have access, ask a club admin to add you. <a href="/cdn-cgi/access/logout">Sign out</a></p>`);
  }
  const role = official.role;
  const fullView = FULL_VIEW_ROLES.includes(role);

  let form = null;
  if (method === "POST") {
    if (!fromThesePages(request, url)) {
      return page(403, "Change refused", official, `
        <h1>Change refused</h1>
        <p>Changes can only be made from the officials' pages. Nothing was changed.
        Please go back to <a href="/admin">the start</a>, reload the page and try again.</p>`);
    }
    if (Number(request.headers.get("Content-Length") || 0) > MAX_POST_BYTES) {
      return page(413, "Too long", official, "<h1>Too much to save</h1><p>Please shorten the longest answers.</p>");
    }
    // A button with no fields can arrive with no body at all; treat that as an empty form.
    const isForm = /application\/x-www-form-urlencoded|multipart\/form-data/.test(request.headers.get("Content-Type") || "");
    try { form = isForm ? await request.formData() : new FormData(); } catch { return page(400, "Not saved", official, "<h1>That couldn't be read</h1><p>Please reload the page and try again.</p>"); }
  }

  const path = url.pathname.length > 6 ? url.pathname.replace(/\/$/, "") : url.pathname;

  // The start page depends on the role.
  if (path === "/admin" || path === "/admin/") {
    if (method === "POST") return notAllowed(official);
    if (fullView) return dashboard(env, official, url);
    if (role === "coach") return coachHome(env, official, url);
    return feesPage(env, official, url);   // treasurer
  }

  if (Object.hasOwn(PAGES, path)) {
    const p = PAGES[path];
    if (!p.roles.includes(role)) return noAccess(official);
    const handler = method === "POST" ? p.post : p.get;
    return handler ? handler(env, official, method === "POST" ? form : url) : notAllowed(official);
  }

  const file = path.match(DOWNLOAD_PATH);
  if (file) return method === "POST" ? notAllowed(official) : download(env, official, file[1], url);

  const m = path.match(RECORD_PATH);
  if (!m) return notFound(official);
  const id = Number(m[1]);
  const sub = m[2] || "";

  // Coaches: read-only record, only for children in their own teams (checked in coachRecord).
  if (role === "coach") {
    if (method === "POST") return noAccess(official);
    return sub === "" ? coachRecord(env, official, id) : notFound(official);
  }
  if (!fullView) return noAccess(official);

  if (method === "POST") {
    const action = Object.hasOwn(POST_ACTIONS, sub) ? POST_ACTIONS[sub] : null;
    return action ? action(env, official, id, form) : notAllowed(official);
  }
  if (Object.hasOwn(GET_PAGES, sub)) return GET_PAGES[sub](env, official, id, url);
  return notFound(official);
}

// Browsers say where a form was sent from. Only accept changes sent from this site.
function fromThesePages(request, url) {
  const origin = request.headers.get("Origin");
  const site = request.headers.get("Sec-Fetch-Site");
  return origin === url.origin && (!site || site === "same-origin");
}

const recordPath = (id) => `/admin/players/${id}`;

// ---- pages -------------------------------------------------------------------------

async function dashboard(env, official, url) {
  const { results: players } = await env.DB.prepare(`
    SELECT p.id, p.created_at, p.status, p.team, p.leaves_on, p.child_name, p.child_dob, p.school_year,
           p.parent_name, p.possible_duplicate_of, p.last_confirmed_at, p.c_photo_child, p.parent_signed_date,
           ${HAS_MEDICAL} AS has_medical
    FROM players p LEFT JOIN player_medical m ON m.player_id = p.id
    ORDER BY lower(p.child_name), p.id`).all();
  const extras = await extraTeamsMap(env.DB);
  await audit(env, official, "view", null, "registrations list");

  const today = todayISO();
  const newForms = players.filter((p) => p.status === "new").sort((a, b) => b.id - a.id);
  const names = Object.fromEntries(players.map((p) => [p.id, p.child_name]));
  const updateOf = (p) => p.possible_duplicate_of
    ? `<span class="tag tag-warn">Possible update of <a href="${recordPath(p.possible_duplicate_of)}">${h(names[p.possible_duplicate_of] || `#${p.possible_duplicate_of}`)}</a></span>`
    : "";

  const newRows = newForms.map((p) => `
    <tr>
      <td>${h(fmtDate(p.created_at))}</td>
      <td><a href="${recordPath(p.id)}">${h(p.child_name)}</a> ${updateOf(p)}</td>
      <td>${h(fmtDate(p.child_dob))} <span class="muted">(${ageOn(p.child_dob, today)})</span></td>
      <td>${h(p.school_year)}</td>
      <td>${h(p.parent_name)}</td>
      <td>${flagTags(flagsFor(p, today))}</td>
    </tr>`).join("");

  const allRows = players.map((p) => `
    <tr${p.status === "left" ? ' class="row-left"' : ""}>
      <td><a href="${recordPath(p.id)}">${h(p.child_name)}</a> ${updateOf(p)}</td>
      <td>${h(fmtDate(p.child_dob))} <span class="muted">(${ageOn(p.child_dob, today)})</span></td>
      <td>${h(p.school_year)}</td>
      <td>${teamLabel(p.team, extras.get(p.id))}</td>
      <td>${h(STATUS_NAMES[p.status] || p.status)}</td>
      <td>${h(fmtDate(p.leaves_on))}</td>
      <td>${flagTags(flagsFor(p, today).filter((f) => f.text !== "Medical details to read"))}</td>
    </tr>`).join("");

  return page(200, "Junior registrations", official, `
    ${doneMessage(url)}
    <h1>Junior registrations</h1>
    <p class="admin-summary"><strong>${newForms.length}</strong> new form${newForms.length === 1 ? "" : "s"} to review ·
      <strong>${players.length}</strong> player${players.length === 1 ? "" : "s"} in total</p>

    <section class="admin-card">
      <h2>New forms</h2>
      ${newForms.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Received</th><th>Child</th><th>Date of birth (age)</th><th>School year</th><th>Parent / guardian</th><th>To note</th></tr></thead>
        <tbody>${newRows}</tbody>
      </table></div>` : `<p class="muted">No new forms.</p>`}
    </section>

    <section class="admin-card">
      <h2>All players</h2>
      ${players.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Child</th><th>Date of birth (age)</th><th>School year</th><th>Team</th><th>Status</th><th>Leaves junior section</th><th>Flags</th></tr></thead>
        <tbody>${allRows}</tbody>
      </table></div>` : `<p class="muted">No registrations yet.</p>`}
    </section>`);
}

async function playerRecord(env, official, id, url) {
  const p = await env.DB.prepare(`SELECT p.*, ${HAS_MEDICAL} AS has_medical
    FROM players p LEFT JOIN player_medical m ON m.player_id = p.id WHERE p.id = ?`).bind(id).first();
  if (!p) return notFound(official, `No record #${id}`);

  const [medical, contacts, history, fees, original, updates, teams, extras] = await Promise.all([
    env.DB.prepare("SELECT * FROM player_medical WHERE player_id = ?").bind(id).first(),
    env.DB.prepare("SELECT * FROM contacts WHERE player_id = ? ORDER BY CASE kind WHEN 'parent2' THEN 0 WHEN 'emergency' THEN 1 ELSE 2 END").bind(id).all(),
    env.DB.prepare("SELECT * FROM consent_history WHERE player_id = ? ORDER BY at, id").bind(id).all(),
    env.DB.prepare("SELECT * FROM fees WHERE player_id = ? ORDER BY season DESC").bind(id).all(),
    p.possible_duplicate_of
      ? env.DB.prepare("SELECT id, child_name FROM players WHERE id = ?").bind(p.possible_duplicate_of).first()
      : null,
    env.DB.prepare("SELECT id, created_at FROM players WHERE possible_duplicate_of = ? ORDER BY id").bind(id).all(),
    activeTeams(env.DB),
    extraTeamsMap(env.DB, [id]).then((map) => map.get(id) || []),
  ]);
  await audit(env, official, "view", id, "player record");
  const activity = official.role === "admin" ? await playerActivity(env.DB, id) : "";

  const today = todayISO();
  const age = ageOn(p.child_dob, today);
  const list = (json) => parseList(json).map(h).join(", ");
  const flags = flagsFor(p, today);

  const notices = [];
  if (p.possible_duplicate_of) {
    notices.push(`<p class="notice notice-warn">This form may be an <strong>update</strong> to
      <a href="${recordPath(p.possible_duplicate_of)}">${h(original?.child_name || `record #${p.possible_duplicate_of}`)}</a>
      (same name and date of birth). <a href="${recordPath(id)}/compare">Compare the two</a>.</p>`);
  }
  if (updates.results.length) {
    notices.push(`<p class="notice notice-warn">Possible update${updates.results.length > 1 ? "s" : ""} received for this child:
      ${updates.results.map((u) => `<a href="${recordPath(u.id)}/compare">form of ${h(fmtDate(u.created_at))}</a>`).join(", ")}.</p>`);
  }
  if (p.leaves_on < today) notices.push(`<p class="notice">Aged out of the junior section on ${h(fmtDate(p.leaves_on))}.</p>`);
  const signed = String(p.parent_signed_date || p.created_at).slice(0, 10);
  const expectedYear = expectedSchoolYear(p.child_dob, signed);
  if (expectedYear !== p.school_year) {
    notices.push(`<p class="notice notice-warn"><strong>School year:</strong> the form says <strong>${h(p.school_year)}</strong>,
      but a child born ${h(fmtDate(p.child_dob))} was in <strong>${h(expectedYear)}</strong> when the form was signed
      (${h(fmtDate(signed))}). Usually the form is wrong: correct it with <a href="${recordPath(id)}/edit">Edit details</a>.
      If the child really is a year ahead of or behind their age group at school, set their leaving date by hand below.</p>`);
  }

  const contactBlocks = contacts.results.map((c) => section(CONTACT_KINDS[c.kind] || c.kind, dl([
    ["Name", h(c.name)],
    ["Relationship", c.relationship ? h(c.relationship) : null],
    [c.kind === "parent2" ? "Mobile" : "Telephone", tel(c.phone)],
    ["Email", c.email ? mail(c.email) : null],
    ["Work telephone", c.work_tel ? tel(c.work_tel) : null],
    ["Address", c.address ? multiline(c.address) : null],
  ]))).join("");

  const consentRows = CONSENTS.filter(([f]) => p[f] != null || history.results.some((x) => x.field === f)).map(([f, label]) => {
    const changes = history.results.filter((x) => x.field === f);
    const hist = changes.map((x) => `${h(fmtDate(x.at))}: ${x.old_value ? `${answer(x.old_value)} → ` : ""}${answer(x.new_value)}
      <span class="muted">(${h(x.source === "form" ? "parent's form" : x.source === "merge" ? "merged update" : "edited")}${x.changed_by ? `, ${h(x.changed_by)}` : ""})</span>`).join("<br>");
    return `<tr><td>${h(label)}</td><td>${answer(p[f])}</td><td class="small">${hist || '<span class="muted">—</span>'}</td></tr>`;
  }).join("");

  const feeRows = fees.results.map((f) => `
    <tr><td>${h(f.season)}</td><td>${h(cap(f.status))}</td><td>${f.paid_on ? h(fmtDate(f.paid_on)) : "—"}</td><td>${f.note ? h(f.note) : "—"}</td></tr>`).join("");

  return page(200, p.child_name, official, `
    ${doneMessage(url)}
    <p class="crumbs"><a href="/admin">← All registrations</a></p>
    <h1>${h(p.child_name)}</h1>
    <p class="admin-summary">Record #${p.id} · Received ${h(fmtDate(p.created_at))} · ${h(STATUS_NAMES[p.status] || p.status)}
      ${flags.length ? `<br>${flagTags(flags)}` : ""}</p>
    ${notices.join("")}

    ${actionsCard(p, teams, extras, today)}

    <div class="admin-grid">
      ${section("Child", dl([
        ["Full name", h(p.child_name)],
        ["Date of birth", `${h(fmtDate(p.child_dob))} <span class="muted">(age ${age})</span>`],
        ["School year (as entered)", h(p.school_year)],
        ["Leaves junior section", `${h(fmtDate(p.leaves_on))}${p.leaves_on_override ? ' <span class="tag">Set by hand</span>' : ""}`],
      ]))}

      ${section("Club", dl([
        ["Status", h(STATUS_NAMES[p.status] || p.status)],
        ["Team", p.team ? h(p.team) : '<span class="muted">Not set</span>'],
        ["Also plays for", extras.length ? extras.map(h).join(", ") : null],
        ["Last confirmed", `${h(fmtDate(p.last_confirmed_at))} <span class="muted">(${h(p.last_confirmed_how)}${p.last_confirmed_by ? `, ${h(p.last_confirmed_by)}` : ""})</span>`],
        ["Left on", p.left_at ? h(fmtDate(p.left_at)) : null],
        ["Form version", h(p.form_version)],
      ]))}

      ${section("Parent / legal guardian", dl([
        ["Name", h(p.parent_name)],
        ["Relationship", h(p.parent_relationship)],
        ["Address", `${multiline(p.address)}<br>${h(p.postcode)}`],
        ["Email", mail(p.email)],
        ["Mobile", tel(p.mobile)],
        ["Home telephone", p.home_tel ? tel(p.home_tel) : null],
        ["Work telephone", p.work_tel ? tel(p.work_tel) : null],
      ]))}

      ${contactBlocks}

      ${section("Disability and medical", dl([
        ["Disability", answer(medical?.disability)],
        ["Type", medical?.disability_types ? list(medical.disability_types) : null],
        ["Other (details)", medical?.disability_other ? h(medical.disability_other) : null],
        ["Medical information", medical?.medical ? multiline(medical.medical) : '<span class="muted">None given</span>'],
        ["Doctor (GP)", medical ? h(medical.doctor) : null],
        ["Doctor's telephone", medical ? tel(medical.doctor_tel) : null],
      ]), "admin-card-medical")}

      ${section("Cricket experience", dl([
        ["Played before", answer(p.played_before)],
        ["Where", p.played_where ? list(p.played_where) : null],
        ["Club", p.played_club ? h(p.played_club) : null],
        ["Other", p.played_other ? h(p.played_other) : null],
      ]))}
    </div>

    <section class="admin-card">
      <h2>Consents</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Question</th><th>Answer</th><th>History</th></tr></thead>
        <tbody>${consentRows}</tbody>
      </table></div>
      ${dl([
        ["Parent / guardian signature", `${h(p.parent_signature)} <span class="muted">(${h(fmtDate(p.parent_signed_date))})</span>`],
        ["Player's signature", p.child_signature ? `${h(p.child_signature)} <span class="muted">(${h(fmtDate(p.child_signed_date))})</span>` : null],
      ])}
    </section>

    <section class="admin-card">
      <h2>Fees</h2>
      ${official.role === "admin" ? '<p class="small"><a href="/admin/fees">Change fees on the Fees page</a></p>' : ""}
      ${fees.results.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Season</th><th>Status</th><th>Paid on</th><th>Note</th></tr></thead>
        <tbody>${feeRows}</tbody></table></div>` : '<p class="muted">No fee records.</p>'}
    </section>

    ${activity}`);
}

// The buttons for what can be done with a record next, depending on its status.
function actionsCard(p, teams, extras, today) {
  const post = (action, inner, cls = "") => `<form method="post" action="${recordPath(p.id)}/${action}" class="admin-inline ${cls}">${inner}</form>`;
  const teamOptions = [...new Set([...(p.team ? [p.team] : []), ...teams])];
  const parts = [];

  if (p.status === "new" && p.possible_duplicate_of) {
    parts.push(`<div class="admin-action">
      <h3>Review</h3>
      <p>This form may be an update to an existing record. Compare the two, then merge it in or keep it
      as a separate child. It can't be approved until then.</p>
      <div class="admin-buttons">
        <a class="btn btn-sm btn-green" href="${recordPath(p.id)}/compare">Compare and merge</a>
        ${post("separate", `<button class="btn btn-sm btn-outline-green">Keep as a separate child</button>`)}
      </div></div>`);
  } else if (p.status === "new") {
    parts.push(`<div class="admin-action">
      <h3>Review</h3>
      ${post("approve", `${select("team", "Team", teamOptions, p.team, { blank: "Not set yet" })}
        <button class="btn btn-sm btn-green">Approve</button>`)}
      ${p.has_medical ? '<p class="small">This form has disability or medical details: please read them before approving.</p>' : ""}
      </div>`);
  }
  if (p.status === "new") {
    parts.push(`<p class="small"><a class="danger-link" href="${recordPath(p.id)}/delete">Reject and delete this form…</a></p>`);
  }
  if (p.status === "active") {
    parts.push(`<div class="admin-action">
      <h3>Parent confirmed details are unchanged</h3>
      ${post("confirm", `${select("how", "How", CONFIRM_HOW.map((x) => [x, cap(x)]), "phone")}
        <button class="btn btn-sm btn-green">Mark confirmed today</button>`)}
      </div>
      <div class="admin-action">
      <h3>Left the club</h3>
      ${post("left", `${field("left_at", "Date left", today, { type: "date", required: true })}
        <button class="btn btn-sm btn-outline-green">Mark as left</button>`)}
      </div>`);
  }
  if (p.status === "left") {
    parts.push(`<div class="admin-action"><h3>Left the club</h3>
      ${post("rejoin", `<button class="btn btn-sm btn-outline-green">Mark as active again</button>`)}</div>`);
  }
  // New forms get their main team when they're approved, so only the extra teams are here.
  const extraOptions = [...new Set([...teams, ...extras])].filter((t) => t !== p.team);
  parts.push(`<div class="admin-action admin-action-wide">
    <h3>Teams</h3>
    ${post("teams", `${p.status === "new" ? "" : select("main_team", "Main team (their age group)", teamOptions, p.team, { blank: "Not set" })}
      ${checks("team", "Also plays for, e.g. playing up an age group", extraOptions, extras)}
      <button class="btn btn-sm btn-outline-green">Save teams</button>`)}
    <p class="small muted">Coaches of all these teams can see this child's record.${p.status === "new" ? " The main team is chosen when the form is approved." : ""}</p>
    </div>`);
  parts.push(`<div class="admin-action">
    <h3>Leaving date</h3>
    ${post("leaving-date", `${field("leaves_on", "Leaves junior section", p.leaves_on, { type: "date", required: true,
      hint: "Change only for a child a year ahead or behind at school." })}
      <button class="btn btn-sm btn-outline-green">Set by hand</button>`)}
    ${p.leaves_on_override ? post("leaving-date", `<input type="hidden" name="reset" value="1">
      <button class="btn btn-sm btn-outline-green">Go back to the worked-out date</button>`) : ""}
    </div>`);

  return `<section class="admin-card admin-actions-card">
    <div class="admin-actions-head"><h2>Actions</h2>
      <a class="btn btn-sm btn-green" href="${recordPath(p.id)}/edit">Edit details</a></div>
    <div class="admin-actions-grid">${parts.join("")}</div>
  </section>`;
}

// ---- comparing and merging a possible update ----------------------------------------------

async function comparePage(env, official, id, url) {
  const u = await loadRecord(env.DB, id);
  if (!u) return notFound(official, `No record #${id}`);
  if (u.p.status !== "new" || !u.p.possible_duplicate_of) return redirect(recordPath(id));
  const o = await loadRecord(env.DB, u.p.possible_duplicate_of);
  if (!o) return notFound(official);
  await audit(env, official, "view", o.p.id, `compared with possible update #${id}`);

  const before = flatten(recordValues(o));
  const after = new Map(flatten(recordValues(u)).map(([k, , t]) => [k, t]));
  const show = (t) => (t ? multiline(t) : '<span class="muted">—</span>');
  const rows = before.map(([k, label, t]) => ({ label, old: t, now: after.get(k) }));
  const diff = rows.filter((r) => r.old !== r.now);
  const same = rows.filter((r) => r.old === r.now && (r.old || r.now));
  const table = (list, cls = "") => `<div class="table-wrap"><table class="compare ${cls}">
    <thead><tr><th>Question</th><th>Current record (#${o.p.id})</th><th>New form (#${id})</th></tr></thead>
    <tbody>${list.map((r) => `<tr><td>${h(r.label)}</td><td>${show(r.old)}</td><td>${show(r.now)}</td></tr>`).join("")}</tbody>
    </table></div>`;

  return page(200, `Compare – ${o.p.child_name}`, official, `
    ${doneMessage(url)}
    <p class="crumbs"><a href="${recordPath(id)}">← Back to the new form</a></p>
    <h1>Compare: ${h(o.p.child_name)}</h1>
    <p class="admin-summary">Current record <a href="${recordPath(o.p.id)}">#${o.p.id}</a>
      (${h(STATUS_NAMES[o.p.status])}${o.p.team ? `, ${h(o.p.team)}` : ""}, last confirmed ${h(fmtDate(o.p.last_confirmed_at))})
      and new form <a href="${recordPath(id)}">#${id}</a> received ${h(fmtDate(u.p.created_at))}.</p>
    ${o.p.status === "left" ? '<p class="notice notice-warn">The current record is marked as <strong>left</strong>. Merging won\'t change that: use "Mark as active again" on the record afterwards if the child is coming back.</p>' : ""}

    <section class="admin-card">
      <h2>Answers that differ (${diff.length})</h2>
      ${diff.length ? table(diff, "compare-diff") : '<p class="muted">The new form\'s answers are all the same as the current record.</p>'}
      <details class="compare-same"><summary>Answers that are the same (${same.length})</summary>${table(same)}</details>
    </section>

    <section class="admin-card">
      <h2>What would you like to do?</h2>
      <p><strong>Merge</strong> copies all the new form's answers and signatures into the current record, adds any consent
      changes to its history, sets "last confirmed" to today, and removes the separate form. The record's team, status
      and fees stay as they are.</p>
      <div class="admin-buttons">
        <form method="post" action="${recordPath(id)}/merge" class="admin-inline">
          <input type="hidden" name="original_updated_at" value="${h(o.p.updated_at)}">
          <input type="hidden" name="update_updated_at" value="${h(u.p.updated_at)}">
          <button class="btn btn-sm btn-green">Merge into the current record</button>
        </form>
        <form method="post" action="${recordPath(id)}/separate" class="admin-inline">
          <button class="btn btn-sm btn-outline-green">Keep as a separate child</button>
        </form>
      </div>
    </section>`);
}

async function merge(env, official, id, form) {
  const u = await loadRecord(env.DB, id);
  if (!u) return notFound(official, `No record #${id}`);
  if (u.p.status !== "new" || !u.p.possible_duplicate_of) return redirect(recordPath(id), "reviewed");
  const o = await loadRecord(env.DB, u.p.possible_duplicate_of);
  if (!o) return notFound(official);
  const settings = await loadSettings(env.DB);

  const v = recordValues(u);
  const old = recordValues(o);
  const changed = changedLabels(old, v);
  const extra = {
    leaves_on: o.p.leaves_on_override ? o.p.leaves_on : leavesOn(v.child_dob, settings.age_out_day),
    form_version: u.p.form_version,
    parent_signature: u.p.parent_signature, parent_signed_date: u.p.parent_signed_date,
    child_signature: u.p.child_signature, child_signed_date: u.p.child_signed_date,
  };
  const db = env.DB;
  try {
    await db.batch([
      unchangedSince(db, o.p.id, form.get("original_updated_at")),
      unchangedSince(db, id, form.get("update_updated_at")),
      ...writeStatements(db, o.p.id, v, old, { extra, source: "merge", changedBy: official.email }),
      db.prepare("UPDATE players SET last_confirmed_at = datetime('now'), last_confirmed_how = 'merge', last_confirmed_by = ? WHERE id = ?")
        .bind(official.email, o.p.id),
      db.prepare("UPDATE players SET possible_duplicate_of = NULL WHERE possible_duplicate_of = ?").bind(id),
      db.prepare("DELETE FROM players WHERE id = ?").bind(id),
      db.prepare("INSERT OR IGNORE INTO fees (player_id, season) VALUES (?, (SELECT value FROM settings WHERE key = 'current_season'))").bind(o.p.id),
      auditStatement(env, official, "merge", o.p.id,
        `merged form #${id} (received ${u.p.created_at.slice(0, 10)}); changed: ${changed.join(", ") || "nothing"}`),
    ]);
  } catch (err) {
    if (isStaleError(err)) return redirect(`${recordPath(id)}/compare`, "stale");
    throw err;
  }
  return redirect(recordPath(o.p.id), "merged");
}

async function separate(env, official, id) {
  const p = await env.DB.prepare("SELECT possible_duplicate_of FROM players WHERE id = ?").bind(id).first();
  if (!p) return notFound(official, `No record #${id}`);
  const res = await env.DB.prepare(`UPDATE players SET possible_duplicate_of = NULL, updated_at = ${NOW_MS}
    WHERE id = ? AND status = 'new' AND possible_duplicate_of IS NOT NULL`).bind(id).run();
  if (!res.meta.changes) return redirect(recordPath(id), "reviewed");
  await audit(env, official, "update", id, `kept as a separate child (not an update of #${p.possible_duplicate_of})`);
  return redirect(recordPath(id), "separate");
}

// ---- reviewing a new form -----------------------------------------------------------------

async function approve(env, official, id, form) {
  const team = String(form.get("team") || "");
  if (!(await teamAllowed(env.DB, team, null))) return redirect(recordPath(id));
  const res = await env.DB.prepare(`UPDATE players SET status = 'active', team = ?, updated_at = ${NOW_MS}
    WHERE id = ? AND status = 'new' AND possible_duplicate_of IS NULL`).bind(team || null, id).run();
  if (!res.meta.changes) return redirect(recordPath(id), "reviewed");
  await env.DB.batch([
    dropMainFromExtras(env.DB, id),
    auditStatement(env, official, "update", id, `approved${team ? `; team ${team}` : ""}`),
  ]);
  return redirect(recordPath(id), "approved");
}

async function deletePage(env, official, id) {
  const p = await env.DB.prepare("SELECT id, status, child_name, created_at FROM players WHERE id = ?").bind(id).first();
  if (!p) return notFound(official, `No record #${id}`);
  if (p.status !== "new") {
    return page(200, "Can't delete", official, `<p class="crumbs"><a href="${recordPath(id)}">← Back to the record</a></p>
      <h1>Only new forms can be deleted</h1>
      <p>This record has already been approved. If the child has left, use "Mark as left" instead.</p>`);
  }
  const updates = await env.DB.prepare("SELECT count(*) AS n FROM players WHERE possible_duplicate_of = ?").bind(id).first();
  return page(200, "Delete form", official, `
    <p class="crumbs"><a href="${recordPath(id)}">← Back to the form</a></p>
    <h1>Reject and delete this form?</h1>
    <section class="admin-card">
      <p>The form for <strong>${h(p.child_name)}</strong>, received ${h(fmtDate(p.created_at))}, will be <strong>deleted
      permanently</strong>, including its medical details, contacts, consents and fees. It can't be undone.
      The audit log will only record that a form was deleted.</p>
      ${updates.n ? `<p class="notice notice-warn">${updates.n} other form${updates.n > 1 ? "s were" : " was"} flagged as a possible update of
        this one. ${updates.n > 1 ? "They" : "It"} will stay, as separate new form${updates.n > 1 ? "s" : ""}.</p>` : ""}
      <p>Use this for spam, a form sent twice by mistake, or a child the club can't take.</p>
      <form method="post" action="${recordPath(id)}/delete">
        <label class="af-check"><input type="checkbox" name="confirm" value="yes" required>
          I understand this form will be deleted permanently</label>
        <div class="admin-buttons"><button class="btn btn-sm btn-danger">Delete the form</button>
          <a href="${recordPath(id)}">Cancel</a></div>
      </form>
    </section>`);
}

async function deleteForm(env, official, id, form) {
  if (form.get("confirm") !== "yes") return redirect(`${recordPath(id)}/delete`);
  const p = await env.DB.prepare("SELECT status, created_at FROM players WHERE id = ?").bind(id).first();
  if (!p) return redirect("/admin", "deleted");
  if (p.status !== "new") return redirect(recordPath(id), "reviewed");
  await env.DB.batch([
    env.DB.prepare("UPDATE players SET possible_duplicate_of = NULL WHERE possible_duplicate_of = ?").bind(id),
    env.DB.prepare("DELETE FROM players WHERE id = ? AND status = 'new'").bind(id),
    auditStatement(env, official, "delete", id, `new form rejected and deleted (received ${p.created_at.slice(0, 10)})`),
  ]);
  return redirect("/admin", "deleted");
}

// ---- other actions on a record ------------------------------------------------------------

async function confirm(env, official, id, form) {
  const how = String(form.get("how") || "");
  if (!CONFIRM_HOW.includes(how)) return redirect(recordPath(id));
  const res = await env.DB.prepare(`UPDATE players SET last_confirmed_at = datetime('now'), last_confirmed_how = ?,
    last_confirmed_by = ?, updated_at = ${NOW_MS} WHERE id = ? AND status = 'active'`).bind(how, official.email, id).run();
  if (!res.meta.changes) return redirect(recordPath(id));
  await audit(env, official, "confirm", id, `parent confirmed details are unchanged (${how})`);
  return redirect(recordPath(id), "confirmed");
}

async function markLeft(env, official, id, form) {
  const date = String(form.get("left_at") || "");
  const today = todayISO();
  if (!isRealDate(date) || date > today || date < "2000-01-01") return badRequest(official, recordPath(id), "Please enter the date the child left (not in the future).");
  const res = await env.DB.prepare(`UPDATE players SET status = 'left', left_at = ?, updated_at = ${NOW_MS}
    WHERE id = ? AND status = 'active'`).bind(date, id).run();
  if (!res.meta.changes) return redirect(recordPath(id));
  await audit(env, official, "update", id, "marked as left");
  return redirect(recordPath(id), "left");
}

async function rejoin(env, official, id) {
  const res = await env.DB.prepare(`UPDATE players SET status = 'active', left_at = NULL, updated_at = ${NOW_MS}
    WHERE id = ? AND status = 'left'`).bind(id).run();
  if (!res.meta.changes) return redirect(recordPath(id));
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO fees (player_id, season) VALUES (?, (SELECT value FROM settings WHERE key = 'current_season'))").bind(id),
    auditStatement(env, official, "update", id, "marked as active again"),
  ]);
  return redirect(recordPath(id), "rejoined");
}

async function setLeavingDate(env, official, id, form) {
  const p = await env.DB.prepare("SELECT child_dob FROM players WHERE id = ?").bind(id).first();
  if (!p) return notFound(official, `No record #${id}`);
  let date, override, detail;
  if (form.get("reset") === "1") {
    const settings = await loadSettings(env.DB);
    date = leavesOn(p.child_dob, settings.age_out_day);
    override = 0;
    detail = "leaving date reset to the worked-out date";
  } else {
    date = String(form.get("leaves_on") || "");
    if (!isRealDate(date) || date <= p.child_dob || date > `${Number(p.child_dob.slice(0, 4)) + 20}-12-31`) {
      return badRequest(official, recordPath(id), "Please enter a leaving date after the child's date of birth.");
    }
    override = 1;
    detail = "leaving date set by hand";
  }
  await env.DB.batch([
    env.DB.prepare(`UPDATE players SET leaves_on = ?, leaves_on_override = ?, updated_at = ${NOW_MS} WHERE id = ?`).bind(date, override, id),
    auditStatement(env, official, "update", id, detail),
  ]);
  return redirect(recordPath(id), "leaving");
}

// ---- teams: main team and "also plays for" ---------------------------------------------------

// If the main team is also ticked as an extra team, the extra one goes.
const dropMainFromExtras = (db, id) => db.prepare(
  "DELETE FROM player_extra_teams WHERE player_id = ?1 AND team = (SELECT team FROM players WHERE id = ?1)").bind(id);

// The Teams box on a record: main team (not for new forms, which get it on approval)
// and the other teams the child also plays for.
async function saveTeams(env, official, id, form) {
  const p = await env.DB.prepare("SELECT team, status FROM players WHERE id = ?").bind(id).first();
  if (!p) return notFound(official, `No record #${id}`);
  const current = (await extraTeamsMap(env.DB, [id])).get(id) || [];
  const active = await activeTeams(env.DB);

  let main = p.team || null;
  if (p.status !== "new" && form.has("main_team")) {
    main = String(form.get("main_team") || "") || null;
    if (!(await teamAllowed(env.DB, main, p.team))) return badRequest(official, recordPath(id), "Please choose a main team from the list.");
  }
  const allowed = new Set([...active, ...current]);
  const chosen = [...new Set(form.getAll("team").map(String))].filter((t) => t !== main);
  if (chosen.some((t) => !allowed.has(t))) return badRequest(official, recordPath(id), "Please choose teams from the list.");

  const changes = [];
  if (main !== (p.team || null)) changes.push(`main team ${p.team || "not set"} → ${main || "not set"}`);
  if (chosen.length !== current.length || chosen.some((t) => !current.includes(t))) {
    changes.push(`also plays for: ${chosen.join(", ") || "no other teams"}`);
  }
  if (!changes.length) return redirect(recordPath(id), "nochange");

  const db = env.DB;
  await db.batch([
    db.prepare("UPDATE players SET team = ? WHERE id = ?").bind(main, id),
    db.prepare("DELETE FROM player_extra_teams WHERE player_id = ?").bind(id),
    ...chosen.map((t) => db.prepare("INSERT INTO player_extra_teams (player_id, team) VALUES (?, ?)").bind(id, t)),
    auditStatement(env, official, "update", id, changes.join("; ")),
  ]);
  return redirect(recordPath(id), "teams");
}

// ---- editing ------------------------------------------------------------------------------

async function editPage(env, official, id) {
  const rec = await loadRecord(env.DB, id);
  if (!rec) return notFound(official, `No record #${id}`);
  await audit(env, official, "view", id, "edit form");
  return editForm(200, official, rec.p, formValues(recordValues(rec)), [], rec.p.updated_at);
}

async function saveEdit(env, official, id, form) {
  const rec = await loadRecord(env.DB, id);
  if (!rec) return notFound(official, `No record #${id}`);
  const d = {};
  for (const k of new Set(form.keys())) {
    const all = form.getAll(k).map(String);
    d[k] = all.length > 1 ? all : all[0];
  }
  const settings = await loadSettings(env.DB);
  const { errors, value: v } = checkAnswers(d, todayISO(), settings.age_out_day, { official: true });
  const again = (status, errs) => editForm(status, official, rec.p, d, errs, d.updated_at);
  if (errors.length) return again(400, errors);

  const old = recordValues(rec);
  const changed = changedLabels(old, v);
  if (!changed.length) return redirect(recordPath(id), "nochange");

  const db = env.DB;
  const extra = {
    leaves_on: rec.p.leaves_on_override ? rec.p.leaves_on : leavesOn(v.child_dob, settings.age_out_day),
  };
  try {
    await db.batch([
      unchangedSince(db, id, d.updated_at),
      ...writeStatements(db, id, v, old, { extra, source: "admin", changedBy: official.email }),
      auditStatement(env, official, "update", id, `edited: ${changed.join(", ")}`),
    ]);
  } catch (err) {
    if (isStaleError(err)) {
      return again(409, ["Someone else saved changes to this record after you opened it, so your changes haven't been saved. " +
        "Open the record again to see their changes, then make yours."]);
    }
    throw err;
  }
  return redirect(recordPath(id), "saved");
}

function editForm(status, official, p, f, errors, updatedAt) {
  const v = (k) => (Array.isArray(f[k]) ? f[k][0] : f[k]) ?? "";
  const arr = (k) => [].concat(f[k] ?? []);
  const grid = (...items) => `<div class="af-grid">${items.join("")}</div>`;
  const consentLabels = Object.fromEntries(CONSENTS);

  return page(status, `Edit – ${p.child_name}`, official, `
    <p class="crumbs"><a href="${recordPath(p.id)}">← Back to the record</a></p>
    <h1>Edit: ${h(p.child_name)}</h1>
    <p class="admin-summary">Record #${p.id}. Every change is written to the audit log; consent changes are also added to the consent history.</p>
    ${errorNotice(errors)}

    <form method="post" action="${recordPath(p.id)}/edit" class="admin-form">
      <input type="hidden" name="updated_at" value="${h(updatedAt)}">

      <p class="small muted">Teams are changed in the Teams box on the record.</p>

      ${section("Child", grid(
        field("child_name", "Full name", v("child_name"), { required: true }),
        field("child_dob", "Date of birth", v("child_dob"), { type: "date", required: true }),
        select("school_year", "School year when the form was signed", SCHOOL_YEARS, v("school_year"), { blank: "Choose…" }),
      ))}

      ${section("Parent / legal guardian", grid(
        field("parent_name", "Name", v("parent_name"), { required: true }),
        field("parent_relationship", "Relationship to child", v("parent_relationship"), { required: true }),
        area("address", "Address", v("address"), { required: true }),
        field("postcode", "Postcode", v("postcode"), { required: true, max: 10 }),
        field("email", "Email", v("email"), { type: "email", required: true, max: 254 }),
        field("mobile", "Mobile", v("mobile"), { type: "tel", required: true, max: 25 }),
        field("home_tel", "Home telephone", v("home_tel"), { type: "tel", max: 25 }),
        field("work_tel", "Work telephone", v("work_tel"), { type: "tel", max: 25 }),
      ))}

      ${section(CONTACT_KINDS.parent2, `<p class="small muted">Leave all of these blank if there isn't one. Name and mobile are needed otherwise.</p>` + grid(
        field("parent2_name", "Name", v("parent2_name")),
        field("parent2_relationship", "Relationship to child", v("parent2_relationship")),
        field("parent2_mobile", "Mobile", v("parent2_mobile"), { type: "tel", max: 25 }),
        field("parent2_email", "Email", v("parent2_email"), { type: "email", max: 254 }),
        field("parent2_work_tel", "Work telephone", v("parent2_work_tel"), { type: "tel", max: 25 }),
        area("parent2_address", "Address, if different", v("parent2_address")),
      ))}

      ${section(CONTACT_KINDS.emergency, grid(
        field("emergency_name", "Name", v("emergency_name"), { required: true }),
        field("emergency_relationship", "Relationship to child", v("emergency_relationship"), { required: true }),
        field("emergency_tel", "Telephone", v("emergency_tel"), { type: "tel", required: true, max: 25 }),
      ))}

      ${section(CONTACT_KINDS.emergency2, `<p class="small muted">Leave all of these blank if there isn't one.</p>` + grid(
        field("emergency2_name", "Name", v("emergency2_name")),
        field("emergency2_relationship", "Relationship to child", v("emergency2_relationship")),
        field("emergency2_tel", "Telephone", v("emergency2_tel"), { type: "tel", max: 25 }),
      ))}

      ${section("Disability and medical", grid(
        yesNo("disability", "Disability", v("disability")),
        checks("disability_type", "Type (if yes)", DISABILITY_TYPES, arr("disability_type")),
        field("disability_other", "Other: details", v("disability_other")),
        area("medical", "Medical information", v("medical"), { max: 2000 }),
        field("doctor", "Doctor (GP)", v("doctor"), { required: true }),
        field("doctor_tel", "Doctor's telephone", v("doctor_tel"), { type: "tel", required: true, max: 25 }),
      ), "admin-card-medical")}

      ${section("Cricket experience", grid(
        yesNo("played_before", "Played cricket before", v("played_before")),
        checks("played_where", "Where (if yes)", PLAYED_WHERE, arr("played_where")),
        field("played_club", "Club", v("played_club")),
        field("played_other", "Other: details", v("played_other")),
      ))}

      ${section("Consents", `<p class="small muted">Only change these when the parent (or player) has told the club.
        The record keeps who changed them and when.</p>` + grid(
        ...PARENT_CONSENTS.map((c) => yesNo(c, consentLabels[c], v(c))),
        yesNo("c_photo_child", consentLabels.c_photo_child, v("c_photo_child"), { blank: "Not given" }),
      ))}

      <div class="admin-buttons">
        <button class="btn btn-green">Save changes</button>
        <a href="${recordPath(p.id)}">Cancel</a>
      </div>
    </form>`);
}
