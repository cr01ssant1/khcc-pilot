// The coach's view: read only, and only the active players of the coach's own teams
// (their main team, or a team they also play for). Includes medical details, for emergencies.
// Not shown to coaches: fees, signatures, consent history, home addresses, new forms, left players.
// Every view is written to the audit log.

import { CONSENTS, CONTACT_KINDS, page, section, dl, teamLabel, photoTag,
  notFound, h, multiline, answer, tel, mail, fmtDate, todayISO, ageOn } from "./admin-ui.js";
import { audit, coachTeams, extraTeamsMap } from "./admin-data.js";
import { parseList } from "./records.js";

const HAS_MEDICAL = "(m.disability = 'yes' OR trim(coalesce(m.medical, '')) <> '')";

// Players a coach may see: active, and in one of their teams as main or extra team.
const VISIBLE = `p.status = 'active' AND (
  p.team IN (SELECT team FROM staff_teams WHERE staff_email = ?1)
  OR EXISTS (SELECT 1 FROM player_extra_teams x JOIN staff_teams s ON s.team = x.team
             WHERE x.player_id = p.id AND s.staff_email = ?1))`;

export async function coachHome(env, official) {
  const teams = await coachTeams(env.DB, official.email);
  if (!teams.length) {
    return page(200, "My teams", official, `<h1>My teams</h1>
      <p>You aren't linked to a team yet. Please ask a club admin to link you to the teams you coach.</p>`);
  }
  const { results: players } = await env.DB.prepare(`
    SELECT p.id, p.team, p.child_name, p.child_dob, p.school_year, p.parent_name, p.mobile,
           p.c_photo_parent, p.c_photo_child, ${HAS_MEDICAL} AS has_medical
    FROM players p LEFT JOIN player_medical m ON m.player_id = p.id
    WHERE ${VISIBLE} ORDER BY lower(p.child_name), p.id`).bind(official.email).all();
  const extras = await extraTeamsMap(env.DB, players.map((p) => p.id));
  await audit(env, official, "view", null, `coach's team list (${teams.join(", ")})`);

  const today = todayISO();
  const cards = teams.map((team) => {
    const inTeam = players.filter((p) => p.team === team || (extras.get(p.id) || []).includes(team));
    const rows = inTeam.map((p) => `
      <tr>
        <td><a href="/admin/players/${p.id}">${h(p.child_name)}</a>
          ${p.team !== team ? `<span class="tag">Main team: ${h(p.team || "not set")}</span>` : ""}</td>
        <td>${ageOn(p.child_dob, today)}</td>
        <td>${h(p.school_year)}</td>
        <td>${h(p.parent_name)}</td>
        <td>${tel(p.mobile)}</td>
        <td>${p.has_medical ? '<span class="tag tag-warn">Medical details</span>' : ""} ${photoTag(p)}</td>
      </tr>`).join("");
    return `<section class="admin-card">
      <h2>${h(team)} <span class="muted small">(${inTeam.length} player${inTeam.length === 1 ? "" : "s"})</span></h2>
      ${inTeam.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Child</th><th>Age</th><th>School year</th><th>Parent / guardian</th><th>Mobile</th><th>To note</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<p class="muted">No active players in this team.</p>'}
    </section>`;
  }).join("");

  return page(200, "My teams", official, `
    <h1>My teams</h1>
    <p class="admin-summary">Active players in the teams you coach, including children who also play for them (e.g. playing up).
      Open a child for their emergency contacts and medical details. Please don't copy or share these details.</p>
    ${cards}`);
}

export async function coachRecord(env, official, id) {
  const p = await env.DB.prepare(`SELECT p.* FROM players p WHERE p.id = ?2 AND ${VISIBLE}`).bind(official.email, id).first();
  if (!p) return notFound(official, "Player not found");   // same answer whether the child exists or not

  const [medical, contacts, extras] = await Promise.all([
    env.DB.prepare("SELECT * FROM player_medical WHERE player_id = ?").bind(id).first(),
    env.DB.prepare("SELECT * FROM contacts WHERE player_id = ? ORDER BY CASE kind WHEN 'parent2' THEN 0 WHEN 'emergency' THEN 1 ELSE 2 END").bind(id).all(),
    extraTeamsMap(env.DB, [id]).then((map) => map.get(id) || []),
  ]);
  await audit(env, official, "view", id, "player record (coach)");

  const today = todayISO();
  const list = (json) => parseList(json).map(h).join(", ");
  const contactBlocks = contacts.results.map((c) => section(CONTACT_KINDS[c.kind] || c.kind, dl([
    ["Name", h(c.name)],
    ["Relationship", c.relationship ? h(c.relationship) : null],
    [c.kind === "parent2" ? "Mobile" : "Telephone", tel(c.phone)],
    ["Email", c.email ? mail(c.email) : null],
    ["Work telephone", c.work_tel ? tel(c.work_tel) : null],
  ]))).join("");
  const consentRows = CONSENTS.filter(([f]) => p[f] != null)
    .map(([f, label]) => `<tr><td>${h(label)}</td><td>${answer(p[f])}</td></tr>`).join("");

  return page(200, p.child_name, official, `
    <p class="crumbs"><a href="/admin">← My teams</a></p>
    <h1>${h(p.child_name)}</h1>
    <p class="admin-summary">Read only. If anything here is wrong, please tell the Welfare Officer or a club admin. ${photoTag(p)}</p>

    <div class="admin-grid">
      ${section("Child", dl([
        ["Full name", h(p.child_name)],
        ["Date of birth", `${h(fmtDate(p.child_dob))} <span class="muted">(age ${ageOn(p.child_dob, today)})</span>`],
        ["School year", h(p.school_year)],
        ["Team", teamLabel(p.team, extras)],
      ]))}

      ${section("Parent / legal guardian", dl([
        ["Name", h(p.parent_name)],
        ["Relationship", h(p.parent_relationship)],
        ["Mobile", tel(p.mobile)],
        ["Email", mail(p.email)],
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
    </div>

    <section class="admin-card">
      <h2>Consents</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Question</th><th>Answer</th></tr></thead>
        <tbody>${consentRows}</tbody>
      </table></div>
    </section>`);
}
