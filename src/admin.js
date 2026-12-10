// The officials' area: /admin. Stage 3a: sign-in, new forms list, all players, one record.
// Read only. Plan: docs/registration-database-schema.md (Build stages, Who sees what).
//
// Every page is built here on the server. Everything that came from a form is escaped
// with h() before it goes into the page, so nothing typed into the form can run as code.

import { getOfficial } from "./auth.js";

const FULL_VIEW_ROLES = ["admin", "welfare"];

const ROLE_NAMES = { admin: "Admin", welfare: "Welfare Officer", coach: "Coach", treasurer: "Treasurer" };
const STATUS_NAMES = { new: "New – not reviewed", active: "Active", left: "Left" };

// Consent questions, shortened from the form's wording (junior-registration.html).
const CONSENTS = [
  ["c_legal", "Has legal responsibility for the child and can give consent"],
  ["c_accurate", "Information is accurate; will tell the club about changes"],
  ["c_participate", "Child may take part in KHCC activities"],
  ["c_medical", "KHCC may act in loco parentis for emergency treatment"],
  ["c_no_other_conditions", "No medical conditions other than those described"],
  ["p_changing", "Policy: changing / showering"],
  ["p_conduct", "Policy: anti-bullying & code of conduct"],
  ["p_transport", "Policy: transport"],
  ["p_helmets", "Policy: helmets"],
  ["p_photography", "Policy: photography / video / social media & website"],
  ["c_responsibilities", "Agrees to responsibilities under these policies"],
  ["c_photo_parent", "Parent consents to photos / video of the child"],
  ["c_photo_child", "Player's own consent to photos / video (ages 12–16)"],
];

const CONTACT_KINDS = { parent2: "Second parent / guardian", emergency: "Emergency contact", emergency2: "Second emergency contact" };

export async function handleAdmin(request, env) {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return page(405, "Not allowed", null, "<p>This page can only be viewed.</p>");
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
  if (!FULL_VIEW_ROLES.includes(official.role)) {
    return page(200, "Coming soon", official, `
      <h1>Your view is on its way</h1>
      <p>You're signed in as a <strong>${h(ROLE_NAMES[official.role] || official.role)}</strong>.
      The ${official.role === "coach" ? "coaches'" : "Treasurer's"} view is part of a later stage and isn't ready yet.</p>`);
  }

  if (url.pathname === "/admin" || url.pathname === "/admin/") return dashboard(env, official);

  const m = url.pathname.match(/^\/admin\/players\/(\d{1,9})$/);
  if (m) return playerRecord(env, official, Number(m[1]));

  return page(404, "Not found", official, `<h1>Page not found</h1><p><a href="/admin">Back to registrations</a></p>`);
}

// ---- pages -------------------------------------------------------------------------

async function dashboard(env, official) {
  const { results: players } = await env.DB.prepare(`
    SELECT id, created_at, status, team, leaves_on, child_name, child_dob, school_year,
           parent_name, possible_duplicate_of
    FROM players ORDER BY lower(child_name), id`).all();
  await audit(env, official, "view", null, "registrations list");

  const today = todayISO();
  const newForms = players.filter((p) => p.status === "new").sort((a, b) => b.id - a.id);
  const names = Object.fromEntries(players.map((p) => [p.id, p.child_name]));
  const updateOf = (p) => p.possible_duplicate_of
    ? `<span class="tag tag-warn">Possible update of <a href="/admin/players/${p.possible_duplicate_of}">${h(names[p.possible_duplicate_of] || `#${p.possible_duplicate_of}`)}</a></span>`
    : "";

  const newRows = newForms.map((p) => `
    <tr>
      <td>${h(fmtDate(p.created_at))}</td>
      <td><a href="/admin/players/${p.id}">${h(p.child_name)}</a> ${updateOf(p)}</td>
      <td>${h(fmtDate(p.child_dob))} <span class="muted">(${ageOn(p.child_dob, today)})</span></td>
      <td>${h(p.school_year)}</td>
      <td>${h(p.parent_name)}</td>
    </tr>`).join("");

  const allRows = players.map((p) => `
    <tr>
      <td><a href="/admin/players/${p.id}">${h(p.child_name)}</a> ${updateOf(p)}</td>
      <td>${h(fmtDate(p.child_dob))} <span class="muted">(${ageOn(p.child_dob, today)})</span></td>
      <td>${h(p.school_year)}</td>
      <td>${p.team ? h(p.team) : '<span class="muted">Not set</span>'}</td>
      <td>${h(STATUS_NAMES[p.status] || p.status)}${p.leaves_on < today ? ' <span class="tag">Aged out</span>' : ""}</td>
      <td>${h(fmtDate(p.leaves_on))}</td>
      <td>${h(fmtDate(p.created_at))}</td>
    </tr>`).join("");

  return page(200, "Junior registrations", official, `
    <h1>Junior registrations</h1>
    <p class="admin-summary"><strong>${newForms.length}</strong> new form${newForms.length === 1 ? "" : "s"} to review ·
      <strong>${players.length}</strong> player${players.length === 1 ? "" : "s"} in total</p>

    <section class="admin-card">
      <h2>New forms</h2>
      ${newForms.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Received</th><th>Child</th><th>Date of birth (age)</th><th>School year</th><th>Parent / guardian</th></tr></thead>
        <tbody>${newRows}</tbody>
      </table></div>` : `<p class="muted">No new forms.</p>`}
    </section>

    <section class="admin-card">
      <h2>All players</h2>
      ${players.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Child</th><th>Date of birth (age)</th><th>School year</th><th>Team</th><th>Status</th><th>Leaves junior section</th><th>Received</th></tr></thead>
        <tbody>${allRows}</tbody>
      </table></div>` : `<p class="muted">No registrations yet.</p>`}
    </section>`);
}

async function playerRecord(env, official, id) {
  const p = await env.DB.prepare("SELECT * FROM players WHERE id = ?").bind(id).first();
  if (!p) return page(404, "Not found", official, `<h1>No record #${id}</h1><p><a href="/admin">Back to registrations</a></p>`);

  const [medical, contacts, history, fees, original, updates] = await Promise.all([
    env.DB.prepare("SELECT * FROM player_medical WHERE player_id = ?").bind(id).first(),
    env.DB.prepare("SELECT * FROM contacts WHERE player_id = ? ORDER BY CASE kind WHEN 'parent2' THEN 0 WHEN 'emergency' THEN 1 ELSE 2 END").bind(id).all(),
    env.DB.prepare("SELECT * FROM consent_history WHERE player_id = ? ORDER BY at, id").bind(id).all(),
    env.DB.prepare("SELECT * FROM fees WHERE player_id = ? ORDER BY season DESC").bind(id).all(),
    p.possible_duplicate_of
      ? env.DB.prepare("SELECT id, child_name FROM players WHERE id = ?").bind(p.possible_duplicate_of).first()
      : null,
    env.DB.prepare("SELECT id, created_at FROM players WHERE possible_duplicate_of = ? ORDER BY id").bind(id).all(),
  ]);
  await audit(env, official, "view", id, "player record");

  const today = todayISO();
  const age = ageOn(p.child_dob, today);
  const list = (json) => { try { return JSON.parse(json || "[]").map(h).join(", "); } catch { return h(json); } };

  const notices = [];
  if (p.possible_duplicate_of) {
    notices.push(`<p class="notice notice-warn">This form may be an <strong>update</strong> to
      <a href="/admin/players/${p.possible_duplicate_of}">${h(original?.child_name || `record #${p.possible_duplicate_of}`)}</a>
      (same name and date of birth). Comparing and merging comes in the next stage.</p>`);
  }
  if (updates.results.length) {
    notices.push(`<p class="notice notice-warn">Possible update${updates.results.length > 1 ? "s" : ""} received for this child:
      ${updates.results.map((u) => `<a href="/admin/players/${u.id}">form of ${h(fmtDate(u.created_at))}</a>`).join(", ")}.</p>`);
  }
  if (p.leaves_on < today) notices.push(`<p class="notice">Aged out of the junior section on ${h(fmtDate(p.leaves_on))}.</p>`);

  const contactBlocks = contacts.results.map((c) => section(CONTACT_KINDS[c.kind] || c.kind, dl([
    ["Name", h(c.name)],
    ["Relationship", c.relationship ? h(c.relationship) : null],
    [c.kind === "parent2" ? "Mobile" : "Telephone", tel(c.phone)],
    ["Email", c.email ? mail(c.email) : null],
    ["Work telephone", c.work_tel ? tel(c.work_tel) : null],
    ["Address", c.address ? multiline(c.address) : null],
  ]))).join("");

  const consentRows = CONSENTS.filter(([field]) => p[field] != null).map(([field, label]) => {
    const changes = history.results.filter((x) => x.field === field);
    const hist = changes.map((x) => `${h(fmtDate(x.at))}: ${x.old_value ? `${answer(x.old_value)} → ` : ""}${answer(x.new_value)}
      <span class="muted">(${h(x.source === "form" ? "parent's form" : x.source)}${x.changed_by ? `, ${h(x.changed_by)}` : ""})</span>`).join("<br>");
    return `<tr><td>${h(label)}</td><td>${answer(p[field])}</td><td class="small">${hist || '<span class="muted">—</span>'}</td></tr>`;
  }).join("");

  const feeRows = fees.results.map((f) => `
    <tr><td>${h(f.season)}</td><td>${h(cap(f.status))}</td><td>${f.paid_on ? h(fmtDate(f.paid_on)) : "—"}</td><td>${f.note ? h(f.note) : "—"}</td></tr>`).join("");

  return page(200, p.child_name, official, `
    <p class="crumbs"><a href="/admin">← All registrations</a></p>
    <h1>${h(p.child_name)}</h1>
    <p class="admin-summary">Record #${p.id} · Received ${h(fmtDate(p.created_at))} · ${h(STATUS_NAMES[p.status] || p.status)}</p>
    ${notices.join("")}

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
      ${fees.results.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Season</th><th>Status</th><th>Paid on</th><th>Note</th></tr></thead>
        <tbody>${feeRows}</tbody></table></div>` : '<p class="muted">No fee records.</p>'}
    </section>`);
}

// ---- audit log -------------------------------------------------------------------

function audit(env, official, action, playerId, detail) {
  return env.DB
    .prepare("INSERT INTO audit_log (staff_email, action, player_id, detail) VALUES (?, ?, ?, ?)")
    .bind(official.email, action, playerId, detail)
    .run();
}

// ---- page building -----------------------------------------------------------------

const SECURITY_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; img-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
};

function page(status, title, official, body) {
  const who = official ? `
      <span class="admin-who">Signed in as <strong>${h(official.name || official.email)}</strong>
        ${official.role ? `(${h(ROLE_NAMES[official.role] || official.role)})` : ""} ·
        <a href="/cdn-cgi/access/logout">Sign out</a></span>` : "";
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow">
  <title>${h(title)} – KHCC officials</title>
  <link rel="icon" type="image/png" sizes="32x32" href="/images/favicon-32.png">
  <link href="https://fonts.googleapis.com/css2?family=Merriweather:wght@700;900&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/styles.css">
  <link rel="stylesheet" href="/css/admin.css">
  <script src="/js/test-site.js"></script>
</head>
<body class="admin">
  <header class="admin-bar">
    <a class="admin-brand" href="/admin"><img src="/images/logo_128.png" alt="" width="32" height="32"> KHCC officials</a>
    ${who}
  </header>
  <main class="admin-main">
${body}
  </main>
</body>
</html>`;
  return new Response(html, { status, headers: SECURITY_HEADERS });
}

function section(title, content, extraClass = "") {
  return `<section class="admin-card ${extraClass}"><h2>${h(title)}</h2>${content}</section>`;
}

// A list of label / value pairs; rows with a null value are left out.
function dl(rows) {
  const items = rows.filter(([, v]) => v != null && v !== "");
  return `<dl class="admin-dl">${items.map(([k, v]) => `<dt>${h(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

// ---- formatting --------------------------------------------------------------------

function h(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
const multiline = (s) => h(s).replace(/\n/g, "<br>");
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const answer = (v) => (v === "yes" ? '<span class="yes">Yes</span>' : v === "no" ? '<span class="no">No</span>' : '<span class="muted">—</span>');
const tel = (s) => `<a href="tel:${h(String(s).replace(/[^\d+]/g, ""))}">${h(s)}</a>`;
const mail = (s) => `<a href="mailto:${h(s)}">${h(s)}</a>`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : (s || "");
}
const todayISO = () => new Date().toISOString().slice(0, 10);
function ageOn(dob, iso) {
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = iso.split("-").map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}
