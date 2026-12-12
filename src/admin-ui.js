// Page building, formatting and flags for the officials' area (/admin).
// Everything that came from a form is escaped with h() before it goes into a page,
// so nothing typed into the form can run as code.

export const ROLE_NAMES = { admin: "Admin", welfare: "Welfare Officer", coach: "Coach", treasurer: "Treasurer" };
export const STATUS_NAMES = { new: "New – not reviewed", active: "Active", left: "Left" };
export const CONTACT_KINDS = { parent2: "Second parent / guardian", emergency: "Emergency contact", emergency2: "Second emergency contact" };

// Consent questions, shortened from the form's wording (junior-registration.html).
export const CONSENTS = [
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

// Fixed messages shown after an action (?done=...). Only these texts can appear,
// so nothing in the address can be turned into page content.
const DONE_MESSAGES = {
  approved: "Form approved – the player is now active.",
  saved: "Changes saved.",
  nochange: "Nothing had changed, so nothing was saved.",
  merged: "The update has been merged into this record, and the separate form removed.",
  separate: "Kept as a separate child. This form can now be reviewed on its own.",
  confirmed: "Details marked as confirmed today.",
  left: "Marked as left.",
  rejoined: "Marked as active again.",
  leaving: "Leaving date updated.",
  deleted: "The form was deleted.",
  reviewed: "That form has already been reviewed by someone else, so nothing was changed.",
  stale: "Someone else changed one of these records while you were looking, so nothing was saved. Please check again.",
  teams: "Teams saved.",
  feesaved: "Fee saved.",
  season: "The new season has started: every current player has an unpaid fee entry for it.",
  seasonstarted: "That season had already been started, so nothing was changed.",
  teamadded: "Team added.",
  teamrenamed: "Team renamed. Players and coaches linked to it have moved with it.",
  teamretired: "Team retired. Players keep it, but it can't be chosen any more.",
  teamrestored: "Team brought back.",
  staffadded: "Official added. Now add their email to the Cloudflare Access login list for this site too, or they won't be able to sign in.",
  staffsaved: "Official's details saved.",
  staffremoved: "Official removed: they can no longer see anything here. Also take their email off the Cloudflare Access login list, to free their seat.",
};
export function doneMessage(url) {
  const msg = DONE_MESSAGES[url.searchParams.get("done")];
  return msg ? `<p class="notice notice-ok" role="status">${h(msg)}</p>` : "";
}

// ---- flags ---------------------------------------------------------------------------

// What needs an official's attention on a record. p needs: status, leaves_on, child_dob,
// school_year, parent_signed_date, created_at, last_confirmed_at, c_photo_child, has_medical.
export function flagsFor(p, today) {
  const flags = [];
  const agedOut = p.leaves_on < today;
  if (agedOut) flags.push({ text: "Aged out" });
  if (p.status === "new" && p.has_medical) flags.push({ text: "Medical details to read", warn: true });
  if (p.status === "active" && String(p.last_confirmed_at).slice(0, 10) < addDays(today, -365)) {
    flags.push({ text: "Not confirmed in 12 months", warn: true });
  }
  const age = ageOn(p.child_dob, today);
  if (p.status !== "left" && !agedOut && age >= 12 && age <= 16 && p.c_photo_child == null) {
    flags.push({ text: "Now 12+: needs own photo consent", warn: true });
  }
  const signed = String(p.parent_signed_date || p.created_at).slice(0, 10);
  const expected = expectedSchoolYear(p.child_dob, signed);
  if (expected !== p.school_year) {
    flags.push({ text: "School year doesn't match date of birth", warn: true,
      title: `Entered ${p.school_year}; by date of birth they'd have been in ${expected} on ${fmtDate(signed)}` });
  }
  return flags;
}
export const flagTags = (flags) => flags
  .map((f) => `<span class="tag${f.warn ? " tag-warn" : ""}"${f.title ? ` title="${h(f.title)}"` : ""}>${h(f.text)}</span>`)
  .join(" ");

// England: the school year starts 1 September; a child starts Reception in the
// September after they turn 4.
export function expectedSchoolYear(dob, onDate) {
  const [y, m] = dob.split("-").map(Number);
  const [ty, tm] = onDate.split("-").map(Number);
  const cohort = y + (m >= 9 ? 1 : 0);
  const yearStart = ty - (tm < 9 ? 1 : 0);
  const n = yearStart - cohort - 4;
  if (n < 0) return "Pre-school";
  if (n === 0) return "Reception";
  if (n <= 11) return `Year ${n}`;
  return "Left school";
}

// ---- page building -----------------------------------------------------------------

const SECURITY_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  // same-origin, not no-referrer: with no-referrer, browsers send "Origin: null" on form
  // posts, and the server checks Origin to make sure changes come from these pages.
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; img-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
};

// Links at the top of every page, depending on the official's role.
const NAV = {
  admin: [["/admin", "Registrations"], ["/admin/fees", "Fees"], ["/admin/teams", "Teams"], ["/admin/staff", "Officials"], ["/admin/downloads", "Downloads"], ["/admin/activity", "Activity"]],
  welfare: [["/admin", "Registrations"], ["/admin/downloads", "Downloads"]],
  treasurer: [["/admin", "Fees"], ["/admin/downloads", "Downloads"]],
  coach: [["/admin", "My teams"]],
};

export function page(status, title, official, body) {
  const links = NAV[official?.role] || [];
  const nav = links.length > 1
    ? `<nav class="admin-nav">${links.map(([href, text]) => `<a href="${href}">${h(text)}</a>`).join("")}</nav>` : "";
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
    ${nav}
    ${who}
  </header>
  <main class="admin-main">
${body}
  </main>
</body>
</html>`;
  return new Response(html, { status, headers: SECURITY_HEADERS });
}

// After a change: send the browser on to a page (so reloading doesn't repeat the change).
// `path` may already have a query (?season=2027) and an anchor (#fee-12).
export function redirect(path, done) {
  let location = path;
  if (done) {
    const [base, anchor] = path.split("#");
    location = `${base}${base.includes("?") ? "&" : "?"}done=${encodeURIComponent(done)}${anchor ? `#${anchor}` : ""}`;
  }
  return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
}

// Common replies.
export const notFound = (official, what = "Page not found") =>
  page(404, "Not found", official, `<h1>${h(what)}</h1><p><a href="/admin">Back to the start</a></p>`);
export const notAllowed = (official) =>
  page(405, "Not allowed", official, `<h1>That isn't allowed here</h1><p><a href="/admin">Back to the start</a></p>`);
export const noAccess = (official) =>
  page(403, "No access", official, `<h1>Not available to you</h1>
    <p>This page isn't part of the ${h(ROLE_NAMES[official.role] || official.role)}'s view. <a href="/admin">Back to the start</a></p>`);
export const badRequest = (official, back, message) => page(400, "Not saved", official, `
  <p class="crumbs"><a href="${h(back)}">← Back</a></p>
  <h1>Not saved</h1><p class="notice notice-error">${h(message)}</p>`);
export const errorNotice = (errors) => errors.length
  ? `<div class="notice notice-error" role="alert"><strong>Not saved:</strong>
      <ul>${errors.map((e) => `<li>${h(e)}</li>`).join("")}</ul></div>` : "";

// "U11 (also U13, Girls)"
export function teamLabel(main, extras = []) {
  const also = extras.length ? ` <span class="muted">(also ${extras.map(h).join(", ")})</span>` : "";
  return `${main ? h(main) : '<span class="muted">Not set</span>'}${also}`;
}

// A tag for coaches when photos of the child aren't allowed.
export const photoTag = (p) => (p.c_photo_parent === "no" || p.c_photo_child === "no")
  ? '<span class="tag tag-warn">No photos</span>' : "";

export function section(title, content, extraClass = "") {
  return `<section class="admin-card ${extraClass}"><h2>${h(title)}</h2>${content}</section>`;
}

// A list of label / value pairs; rows with a null value are left out.
export function dl(rows) {
  const items = rows.filter(([, v]) => v != null && v !== "");
  return `<dl class="admin-dl">${items.map(([k, v]) => `<dt>${h(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

// ---- form controls ---------------------------------------------------------------------

export function field(name, label, value, { type = "text", required = false, max = 100, hint = "" } = {}) {
  return `<label class="af"><span>${h(label)}${required ? "" : ' <span class="muted">(optional)</span>'}</span>
    <input type="${type}" name="${name}" value="${h(value)}"${type === "text" || type === "email" || type === "tel" ? ` maxlength="${max}"` : ""}${required ? " required" : ""}>
    ${hint ? `<small class="muted">${h(hint)}</small>` : ""}</label>`;
}
export function area(name, label, value, { required = false, max = 300 } = {}) {
  return `<label class="af af-wide"><span>${h(label)}${required ? "" : ' <span class="muted">(optional)</span>'}</span>
    <textarea name="${name}" rows="3" maxlength="${max}"${required ? " required" : ""}>${h(value)}</textarea></label>`;
}
export function select(name, label, options, value, { blank = null } = {}) {
  const opts = (blank != null ? [["", blank]] : []).concat(options.map((o) => (Array.isArray(o) ? o : [o, o])));
  return `<label class="af"><span>${h(label)}</span><select name="${name}">
    ${opts.map(([v, t]) => `<option value="${h(v)}"${String(value ?? "") === v ? " selected" : ""}>${h(t)}</option>`).join("")}
    </select></label>`;
}
export const yesNo = (name, label, value, opts = {}) =>
  select(name, label, [["yes", "Yes"], ["no", "No"]], value, opts);
export function checks(name, label, options, values) {
  const set = new Set(values || []);
  return `<fieldset class="af af-wide"><legend>${h(label)}</legend>
    ${options.map((o) => `<label class="af-check"><input type="checkbox" name="${name}" value="${h(o)}"${set.has(o) ? " checked" : ""}> ${h(o)}</label>`).join("")}
    </fieldset>`;
}

// ---- formatting --------------------------------------------------------------------

export function h(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
export const multiline = (s) => h(s).replace(/\n/g, "<br>");
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
export const answer = (v) => (v === "yes" ? '<span class="yes">Yes</span>' : v === "no" ? '<span class="no">No</span>' : '<span class="muted">—</span>');
export const tel = (s) => `<a href="tel:${h(String(s).replace(/[^\d+]/g, ""))}">${h(s)}</a>`;
export const mail = (s) => `<a href="mailto:${h(s)}">${h(s)}</a>`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function fmtDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : (s || "");
}
export const todayISO = () => new Date().toISOString().slice(0, 10);
export function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function ageOn(dob, iso) {
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = iso.split("-").map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}
