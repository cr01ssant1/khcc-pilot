// Admin-only screens: the team list (/admin/teams) and the officials (/admin/staff).
// Every change is written to the audit log. Plan: docs/registration-database-schema.md.

import { ROLE_NAMES, doneMessage, page, redirect, section, field, select, checks,
  errorNotice, h, fmtDate } from "./admin-ui.js";
import { auditStatement, audit, guard, allTeams, activeTeams } from "./admin-data.js";
import { isStaleError } from "./records.js";

const ACCESS_SEATS = 50;          // Cloudflare Access free plan
const SEATS_WARNING = 40;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v) => String(v ?? "").trim().replace(/\s+/g, " ");

// ---- teams -------------------------------------------------------------------------

export async function teamsPage(env, official, url, errors = [], status = 200) {
  const [teams, counts, extraCounts, coaches] = await Promise.all([
    allTeams(env.DB),
    env.DB.prepare("SELECT team, count(*) AS n FROM players WHERE status = 'active' AND team IS NOT NULL GROUP BY team").all(),
    env.DB.prepare(`SELECT x.team, count(*) AS n FROM player_extra_teams x JOIN players p ON p.id = x.player_id
      WHERE p.status = 'active' GROUP BY x.team`).all(),
    env.DB.prepare("SELECT st.team, s.name FROM staff_teams st JOIN staff s ON s.email = st.staff_email ORDER BY s.name").all(),
  ]);
  await audit(env, official, "view", null, "teams list");
  const n = (rows, team) => rows.results.find((r) => r.team === team)?.n || 0;
  const coachNames = (team) => coaches.results.filter((c) => c.team === team).map((c) => h(c.name)).join(", ");
  const post = (inner) => `<form method="post" action="/admin/teams" class="admin-inline">${inner}</form>`;

  const rows = teams.map((t) => `
    <tr${t.active ? "" : ' class="row-left"'}>
      <td><strong>${h(t.name)}</strong>${t.active ? "" : ' <span class="tag">Retired</span>'}</td>
      <td>${n(counts, t.name)}</td>
      <td>${n(extraCounts, t.name)}</td>
      <td>${coachNames(t.name) || '<span class="muted">None</span>'}</td>
      <td>
        ${post(`<input type="hidden" name="action" value="rename"><input type="hidden" name="name" value="${h(t.name)}">
          <label class="af"><span class="visually-hidden">New name for ${h(t.name)}</span>
          <input type="text" name="new_name" value="${h(t.name)}" maxlength="40" required></label>
          <button class="btn btn-sm btn-outline-green">Rename</button>`)}
        ${post(`<input type="hidden" name="action" value="${t.active ? "retire" : "restore"}"><input type="hidden" name="name" value="${h(t.name)}">
          <button class="btn btn-sm btn-outline-green">${t.active ? "Retire" : "Bring back"}</button>`)}
      </td>
    </tr>`).join("");

  return page(status, "Teams", official, `
    ${doneMessage(url)}
    <h1>Teams</h1>
    <p class="admin-summary">The club's teams, youngest first. Each child has one main team (their age group) and can
      also play for other teams, e.g. playing up. A retired team stays on the records that have it, but can't be chosen any more.</p>
    ${errorNotice(errors)}
    <section class="admin-card">
      <div class="table-wrap"><table>
        <thead><tr><th>Team</th><th>Players (main team)</th><th>Also playing for it</th><th>Coaches</th><th>Change</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="small muted">Counts are of active players. Coaches are linked to teams on the <a href="/admin/staff">Officials</a> page.</p>
    </section>
    ${section("Add a team", post(`<input type="hidden" name="action" value="add">
      ${field("new_name", "Team name", "", { required: true, max: 40 })}
      <button class="btn btn-sm btn-green">Add team</button>`) + '<p class="small muted">New teams go to the end of the list.</p>')}`);
}

export async function teamsAction(env, official, form) {
  const db = env.DB;
  const action = String(form.get("action") || "");
  const name = String(form.get("name") || "");
  const newName = clean(form.get("new_name"));
  const back = (errors) => teamsPage(env, official, new URL("https://x/admin/teams"), errors, 400);
  const teams = await allTeams(db);
  const exists = (n, except = null) => teams.some((t) => t.name.toLowerCase() === n.toLowerCase() && t.name !== except);
  const nameError = (n, except) => (!n || n.length > 40) ? "Please enter a team name of up to 40 characters."
    : exists(n, except) ? `There's already a team called "${n}".` : null;

  if (action === "add") {
    const err = nameError(newName);
    if (err) return back([err]);
    await db.batch([
      db.prepare("INSERT INTO teams (name, active, sort) VALUES (?, 1, (SELECT coalesce(max(sort), 0) + 1 FROM teams))").bind(newName),
      auditStatement(env, official, "create", null, `team added: ${newName}`),
    ]);
    return redirect("/admin/teams", "teamadded");
  }

  const team = teams.find((t) => t.name === name);
  if (!team) return back(["That team no longer exists. The list below is up to date."]);

  if (action === "rename") {
    if (newName === name) return redirect("/admin/teams", "nochange");
    const err = nameError(newName, name);
    if (err) return back([err]);
    // Add the new name, move everything over to it, then remove the old name: all or nothing.
    await db.batch([
      db.prepare("INSERT INTO teams (name, active, sort) VALUES (?, ?, ?)").bind(newName, team.active, team.sort),
      db.prepare("UPDATE players SET team = ? WHERE team = ?").bind(newName, name),
      db.prepare("UPDATE player_extra_teams SET team = ? WHERE team = ?").bind(newName, name),
      db.prepare("UPDATE staff_teams SET team = ? WHERE team = ?").bind(newName, name),
      db.prepare("DELETE FROM teams WHERE name = ?").bind(name),
      auditStatement(env, official, "update", null, `team renamed: ${name} → ${newName}`),
    ]);
    return redirect("/admin/teams", "teamrenamed");
  }
  if (action === "retire" || action === "restore") {
    const active = action === "restore" ? 1 : 0;
    if (team.active === active) return redirect("/admin/teams", "nochange");
    await db.batch([
      db.prepare("UPDATE teams SET active = ? WHERE name = ?").bind(active, name),
      auditStatement(env, official, "update", null, `team ${active ? "brought back" : "retired"}: ${name}`),
    ]);
    return redirect("/admin/teams", active ? "teamrestored" : "teamretired");
  }
  return back(["That isn't a change this page can make."]);
}

// ---- officials -----------------------------------------------------------------------

export async function staffPage(env, official, url, errors = [], status = 200, entered = {}) {
  const [staff, links, teams] = await Promise.all([
    env.DB.prepare("SELECT email, name, role, added_at, access_confirmed_at FROM staff ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'welfare' THEN 1 WHEN 'treasurer' THEN 2 ELSE 3 END, lower(name)").all(),
    env.DB.prepare("SELECT staff_email, team FROM staff_teams").all(),
    activeTeams(env.DB),
  ]);
  await audit(env, official, "view", null, "officials list");
  const people = staff.results;
  const admins = people.filter((s) => s.role === "admin").length;
  const roles = Object.entries(ROLE_NAMES);
  const teamsOf = (email) => links.results.filter((l) => l.staff_email === email).map((l) => l.team);

  const seats = people.length >= SEATS_WARNING
    ? `<p class="notice notice-warn"><strong>${people.length} of ${ACCESS_SEATS}</strong> officials. Cloudflare Access is free for up
       to ${ACCESS_SEATS} people; remove anyone who no longer needs access before adding more.</p>`
    : `<p class="admin-summary">${people.length} official${people.length === 1 ? "" : "s"} (Cloudflare Access is free for up to ${ACCESS_SEATS}).</p>`;

  const cards = people.map((s) => {
    const mine = teamsOf(s.email);
    const options = [...new Set([...teams, ...mine])];
    const me = s.email.toLowerCase() === official.email.toLowerCase();
    return `<section class="admin-card staff-card">
      <h2>${h(s.name)}${me ? ' <span class="tag">You</span>' : ""}</h2>
      <p class="small muted">${h(s.email)} · added ${h(fmtDate(s.added_at))}</p>
      ${s.access_confirmed_at ? "" : `<form method="post" action="/admin/staff" class="admin-inline">
        <span class="tag tag-warn">Not yet added in Cloudflare</span>
        <input type="hidden" name="action" value="confirm-access"><input type="hidden" name="email" value="${h(s.email)}">
        <input type="hidden" name="back" value="/admin/staff">
        <button class="btn btn-sm btn-outline-green">Added in Cloudflare</button></form>`}
      <form method="post" action="/admin/staff" class="staff-form">
        <input type="hidden" name="action" value="save"><input type="hidden" name="email" value="${h(s.email)}">
        <div class="af-grid">
          ${field("name", "Name", s.name, { required: true })}
          ${select("role", "Role", roles, s.role)}
          <div class="staff-teams">${checks("team", "Teams (they see these teams' players)", options, mine)}</div>
        </div>
        <div class="admin-buttons"><button class="btn btn-sm btn-green">Save</button></div>
      </form>
      <form method="post" action="/admin/staff" class="admin-inline staff-remove">
        <input type="hidden" name="action" value="remove"><input type="hidden" name="email" value="${h(s.email)}">
        <label class="af-check"><input type="checkbox" name="confirm" value="yes" required> Remove ${h(s.name)}'s access</label>
        <button class="btn btn-sm btn-danger">Remove</button>
      </form>
    </section>`;
  }).join("");

  return page(status, "Officials", official, `
    ${doneMessage(url)}
    <h1>Officials</h1>
    ${seats}
    ${admins < 2 ? '<p class="notice notice-warn">There is only one admin. Add a second, so the club is never locked out.</p>' : ""}
    ${errorNotice(errors)}
    <section class="admin-card">
      <h2>Add an official</h2>
      <p class="small">Signing in needs <strong>two steps</strong>: add them here, <strong>and</strong> add the same email to the
        Cloudflare Access login list for this site (Cloudflare dashboard → Zero Trust → Access controls → Applications →
        click "Officials" in the Policies column → Edit → add the email under Include → Save). Removing someone also needs both.</p>
      <form method="post" action="/admin/staff" class="staff-form">
        <input type="hidden" name="action" value="add">
        <div class="af-grid">
          ${field("name", "Name", entered.name || "", { required: true })}
          ${field("email", "Email (the one they'll sign in with)", entered.email || "", { type: "email", required: true, max: 254 })}
          ${select("role", "Role", roles, entered.role || "coach")}
          <div class="staff-teams">${checks("team", "Teams (they see these teams' players)", teams, entered.teams || [])}</div>
          <label class="af-check af-wide"><input type="checkbox" name="access_added" value="yes"${entered.accessAdded ? " checked" : ""}>
            I've already added this email to the Cloudflare Officials policy</label>
        </div>
        <div class="admin-buttons"><button class="btn btn-sm btn-green">Add official</button></div>
      </form>
      <p class="small muted">Admin: everything. Welfare Officer: all records including medical, no fees or officials.
        Coach: their teams' players, read only. Treasurer: fees, with parents' contact details only.</p>
    </section>
    ${cards}`);
}

export async function staffAction(env, official, form) {
  const db = env.DB;
  const action = String(form.get("action") || "");
  const email = clean(form.get("email")).toLowerCase();
  const name = clean(form.get("name"));
  const role = String(form.get("role") || "");
  const chosen = [...new Set(form.getAll("team").map(String))];
  const back = (errors, entered = {}) => staffPage(env, official, new URL("https://x/admin/staff"), errors, 400, entered);

  const existing = email ? await db.prepare("SELECT email, name, role FROM staff WHERE email = ?").bind(email).first() : null;
  const currentTeams = existing
    ? (await db.prepare("SELECT team FROM staff_teams WHERE staff_email = ?").bind(existing.email).all()).results.map((r) => r.team)
    : [];

  const errors = [];
  if (action === "add" || action === "save") {
    if (!name || name.length > 100) errors.push("Please enter a name of up to 100 characters.");
    if (!Object.hasOwn(ROLE_NAMES, role)) errors.push("Please choose a role.");
    const allowed = new Set([...(await activeTeams(db)), ...currentTeams]);
    if (chosen.some((t) => !allowed.has(t))) errors.push("Please choose teams from the list.");
  }
  const teams = role === "coach" ? chosen : [];   // only coaches are linked to teams
  // There must always be an admin left at the end of the change.
  const adminLeft = guard(db, "EXISTS (SELECT 1 FROM staff WHERE role = 'admin')");
  const lastAdmin = "There must always be at least one admin, so that change wasn't made. Make someone else an admin first.";

  if (action === "add") {
    if (!EMAIL_RE.test(email) || email.length > 254) errors.push("Please enter a valid email address.");
    else if (existing) errors.push(`${email} is already on the list.`);
    const accessAdded = form.get("access_added") === "yes";
    if (errors.length) return back(errors, { name, email, role, teams: chosen, accessAdded });
    await db.batch([
      accessAdded
        ? db.prepare("INSERT INTO staff (email, name, role, access_confirmed_at, access_confirmed_by) VALUES (?, ?, ?, datetime('now'), ?)")
          .bind(email, name, role, official.email)
        : db.prepare("INSERT INTO staff (email, name, role) VALUES (?, ?, ?)").bind(email, name, role),
      ...teams.map((t) => db.prepare("INSERT INTO staff_teams (staff_email, team) VALUES (?, ?)").bind(email, t)),
      auditStatement(env, official, "create", null, `official added: ${email} (${ROLE_NAMES[role]}${teams.length ? `; teams ${teams.join(", ")}` : ""})` +
        (accessAdded ? "; already added in Cloudflare" : "")),
    ]);
    return redirect("/admin/staff", accessAdded ? "staffaddedboth" : "staffadded");
  }

  if (!existing) return back(["That official is no longer on the list. The list below is up to date."]);

  // Confirm their email is on the Cloudflare Access Officials policy (from the Actions page or here).
  if (action === "confirm-access") {
    const to = form.get("back") === "/admin" ? "/admin" : "/admin/staff";
    const res = await db.prepare(`UPDATE staff SET access_confirmed_at = datetime('now'), access_confirmed_by = ?
      WHERE email = ? AND access_confirmed_at IS NULL`).bind(official.email, existing.email).run();
    if (res.meta.changes) await audit(env, official, "update", null, `official ${existing.email}: confirmed added in Cloudflare`);
    return redirect(to, "accessconfirmed");
  }

  if (action === "save") {
    if (errors.length) return back(errors);
    const changes = [];
    if (name !== existing.name) changes.push("name");
    if (role !== existing.role) changes.push(`role ${ROLE_NAMES[existing.role]} → ${ROLE_NAMES[role]}`);
    if (teams.length !== currentTeams.length || teams.some((t) => !currentTeams.includes(t))) {
      changes.push(`teams: ${teams.join(", ") || "none"}`);
    }
    if (!changes.length) return redirect("/admin/staff", "nochange");
    try {
      await db.batch([
        db.prepare("UPDATE staff SET name = ?, role = ? WHERE email = ?").bind(name, role, existing.email),
        db.prepare("DELETE FROM staff_teams WHERE staff_email = ?").bind(existing.email),
        ...teams.map((t) => db.prepare("INSERT INTO staff_teams (staff_email, team) VALUES (?, ?)").bind(existing.email, t)),
        adminLeft,
        auditStatement(env, official, "update", null, `official ${existing.email}: ${changes.join("; ")}`),
      ]);
    } catch (err) {
      if (isStaleError(err)) return back([lastAdmin]);
      throw err;
    }
    return redirect("/admin/staff", "staffsaved");
  }

  if (action === "remove") {
    if (form.get("confirm") !== "yes") return back(["Tick the box to confirm removing someone."]);
    try {
      await db.batch([
        db.prepare("DELETE FROM staff WHERE email = ?").bind(existing.email),
        adminLeft,
        auditStatement(env, official, "delete", null, `official removed: ${existing.email} (${ROLE_NAMES[existing.role]})`),
      ]);
    } catch (err) {
      if (isStaleError(err)) return back([lastAdmin]);
      throw err;
    }
    return redirect("/admin/staff", "staffremoved");
  }
  return back(["That isn't a change this page can make."]);
}
