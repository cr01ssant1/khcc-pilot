// Fees (/admin/fees): one entry per child per season – unpaid, paid or waived – for admins and
// the Treasurer. The Treasurer sees only what fees need: the child's name and team, and the
// main parent's name, email and mobile. Admins also start each new season.
// Plan: docs/registration-database-schema.md (Fees).

import { STATUS_NAMES, doneMessage, page, redirect, select, h, cap, tel, mail, fmtDate,
  todayISO, teamLabel, badRequest, notFound } from "./admin-ui.js";
import { auditStatement, audit, guard, extraTeamsMap } from "./admin-data.js";
import { isRealDate, loadSettings } from "./registrations.js";
import { isStaleError } from "./records.js";

export const FEE_STATUSES = ["unpaid", "paid", "waived"];
const SHOW = { all: "All", unpaid: "Unpaid", paid: "Paid", waived: "Waived" };
const SEASON_RE = /^\d{4}$/;

export async function seasons(db) {
  const { current_season: current } = await loadSettings(db);
  const { results } = await db.prepare("SELECT DISTINCT season FROM fees").all();
  const all = [...new Set([current, ...results.map((r) => r.season)])].sort().reverse();
  return { current, all };
}

export async function feesPage(env, official, url) {
  const { current, all } = await seasons(env.DB);
  const season = all.includes(url.searchParams.get("season")) ? url.searchParams.get("season") : current;
  const show = Object.hasOwn(SHOW, url.searchParams.get("show")) ? url.searchParams.get("show") : "all";
  const isAdmin = official.role === "admin";

  const { results: fees } = await env.DB.prepare(`
    SELECT f.id, f.status, f.paid_on, f.note, p.id AS player_id, p.status AS player_status, p.child_name, p.team,
           p.parent_name, p.email, p.mobile
    FROM fees f JOIN players p ON p.id = f.player_id
    WHERE f.season = ? ORDER BY lower(p.child_name), p.id`).bind(season).all();
  const extras = await extraTeamsMap(env.DB, fees.map((f) => f.player_id));
  await audit(env, official, "view", null, `fees list ${season}`);

  const count = (s) => fees.filter((f) => f.status === s).length;
  const shown = show === "all" ? fees : fees.filter((f) => f.status === show);
  const here = `/admin/fees?season=${season}&show=${show}`;
  const today = todayISO();

  const rows = shown.map((f) => {
    // The row's id is the anchor the page returns to; the form needs a different id,
    // or the browser links the inputs (form="...") to the row and sends nothing.
    const form = `fee-form-${f.id}`;
    return `<tr id="fee-${f.id}"${f.player_status === "left" ? ' class="row-left"' : ""}>
      <td>${isAdmin ? `<a href="/admin/players/${f.player_id}">${h(f.child_name)}</a>` : h(f.child_name)}
        ${f.player_status !== "active" ? `<span class="tag">${h(STATUS_NAMES[f.player_status] || f.player_status)}</span>` : ""}</td>
      <td>${teamLabel(f.team, extras.get(f.player_id))}</td>
      <td>${h(f.parent_name)}<br><span class="small">${mail(f.email)}<br>${tel(f.mobile)}</span></td>
      <td><select name="status" form="${form}" aria-label="Fee status for ${h(f.child_name)}">
        ${FEE_STATUSES.map((s) => `<option value="${s}"${s === f.status ? " selected" : ""}>${cap(s)}</option>`).join("")}</select></td>
      <td><input type="date" name="paid_on" form="${form}" value="${h(f.paid_on || "")}" max="${today}"
        aria-label="Date paid for ${h(f.child_name)}"></td>
      <td><input type="text" name="note" form="${form}" value="${h(f.note || "")}" maxlength="200"
        aria-label="Note for ${h(f.child_name)}"></td>
      <td><form id="${form}" method="post" action="/admin/fees">
        <input type="hidden" name="fee_id" value="${f.id}"><input type="hidden" name="back" value="${h(here)}">
        <button class="btn btn-sm btn-outline-green">Save</button></form></td>
    </tr>`;
  }).join("");

  const filters = Object.entries(SHOW).map(([k, label]) =>
    k === show ? `<strong>${label}</strong>` : `<a href="/admin/fees?season=${season}&show=${k}">${label}</a>`).join(" · ");
  const seasonLinks = all.map((s) =>
    s === season ? `<strong>${s}</strong>` : `<a href="/admin/fees?season=${s}&show=${show}">${s}</a>`).join(" · ");

  return page(200, `Fees ${season}`, official, `
    ${doneMessage(url)}
    <h1>Fees – ${h(season)} season</h1>
    <p class="admin-summary"><strong>${count("unpaid")}</strong> unpaid · <strong>${count("paid")}</strong> paid ·
      <strong>${count("waived")}</strong> waived · ${fees.length} in total</p>
    <section class="admin-card">
      <p class="small">Season: ${seasonLinks}${season === current ? " (current)" : ""} &nbsp;|&nbsp; Show: ${filters}
        &nbsp;|&nbsp; <a href="/admin/downloads/fees.csv?season=${season}">Download this season (CSV)</a></p>
      ${shown.length ? `<div class="table-wrap"><table class="fees">
        <thead><tr><th>Child</th><th>Team</th><th>Parent / guardian</th><th>Status</th><th>Date paid</th><th>Note</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<p class="muted">No fee entries to show.</p>'}
      <p class="small muted">Change a row, then press its Save button. "Date paid" is only kept for paid fees; it's
        today if left blank. A new registration gets an unpaid entry for the current season automatically.</p>
    </section>
    ${isAdmin ? `<section class="admin-card">
      <h2>Next season</h2>
      <p>When the ${Number(current) + 1} season's fees are due, start the new season: every current player gets an unpaid
        fee entry for it. <a href="/admin/fees/new-season">Start the ${Number(current) + 1} season…</a></p>
    </section>` : ""}`);
}

export async function saveFee(env, official, form) {
  const id = Number(form.get("fee_id"));
  const back = String(form.get("back") || "");
  const backTo = /^\/admin\/fees\?season=\d{4}&show=[a-z]+$/.test(back) ? back : "/admin/fees";
  const fee = Number.isInteger(id) && id > 0
    ? await env.DB.prepare("SELECT id, player_id, season, status, paid_on, note FROM fees WHERE id = ?").bind(id).first() : null;
  if (!fee) return notFound(official, "That fee entry no longer exists");

  const status = String(form.get("status") || "");
  if (!FEE_STATUSES.includes(status)) return badRequest(official, backTo, "Please choose unpaid, paid or waived.");
  let paidOn = null;
  if (status === "paid") {
    paidOn = String(form.get("paid_on") || "").trim() || todayISO();
    if (!isRealDate(paidOn) || paidOn > todayISO() || paidOn < "2000-01-01") {
      return badRequest(official, backTo, "Please enter the date paid (not in the future).");
    }
  }
  const note = String(form.get("note") || "").trim().replace(/\s+/g, " ") || null;
  if (note && note.length > 200) return badRequest(official, backTo, "Please keep the note to 200 characters.");

  const changes = [];
  if (status !== fee.status) changes.push(`status ${fee.status} → ${status}`);
  if (paidOn !== fee.paid_on) changes.push("date paid");
  if (note !== fee.note) changes.push("note");
  const anchor = `${backTo}#fee-${fee.id}`;
  if (!changes.length) return redirect(anchor, "nochange");

  await env.DB.batch([
    env.DB.prepare("UPDATE fees SET status = ?, paid_on = ?, note = ? WHERE id = ?").bind(status, paidOn, note, fee.id),
    auditStatement(env, official, "update", fee.player_id, `fee ${fee.season}: ${changes.join(", ")}`),
  ]);
  return redirect(anchor, "feesaved");
}

// ---- starting a new season (admin only) ----------------------------------------------------

// Current players: not left, and not aged out. New (not yet reviewed) forms count too.
const CURRENT_PLAYERS = "status IN ('new', 'active') AND leaves_on >= ?";

export async function newSeasonPage(env, official) {
  const { current } = await seasons(env.DB);
  const next = String(Number(current) + 1);
  const { n } = await env.DB.prepare(`SELECT count(*) AS n FROM players WHERE ${CURRENT_PLAYERS}`).bind(todayISO()).first();
  return page(200, `Start the ${next} season`, official, `
    <p class="crumbs"><a href="/admin/fees">← Fees</a></p>
    <h1>Start the ${h(next)} season?</h1>
    <section class="admin-card">
      <p>The current season is <strong>${h(current)}</strong>. Starting the ${h(next)} season will:</p>
      <ul>
        <li>make ${h(next)} the current season, so new registrations get a ${h(next)} fee entry;</li>
        <li>add an <strong>unpaid</strong> ${h(next)} fee entry for each of the <strong>${n}</strong> current players
          (not left, not aged out, including new forms not yet reviewed).</li>
      </ul>
      <p>${h(current)} fee entries stay as they are. Do this once, when the new season's fees are due.</p>
      <form method="post" action="/admin/fees/new-season">
        <input type="hidden" name="from_season" value="${h(current)}">
        <label class="af-check"><input type="checkbox" name="confirm" value="yes" required> Start the ${h(next)} season</label>
        <div class="admin-buttons"><button class="btn btn-sm btn-green">Start the season</button>
          <a href="/admin/fees">Cancel</a></div>
      </form>
    </section>`);
}

export async function startSeason(env, official, form) {
  if (form.get("confirm") !== "yes") return redirect("/admin/fees/new-season");
  const from = String(form.get("from_season") || "");
  if (!SEASON_RE.test(from)) return redirect("/admin/fees");
  const next = String(Number(from) + 1);
  const db = env.DB;
  try {
    await db.batch([
      // Only if the season is still the one the page showed (so pressing twice starts it once).
      guard(db, "EXISTS (SELECT 1 FROM settings WHERE key = 'current_season' AND value = ?)", from),
      db.prepare("UPDATE settings SET value = ? WHERE key = 'current_season'").bind(next),
      db.prepare(`INSERT OR IGNORE INTO fees (player_id, season) SELECT id, ? FROM players WHERE ${CURRENT_PLAYERS}`)
        .bind(next, todayISO()),
      auditStatement(env, official, "create", null, `season ${next} started (unpaid fee entries for current players)`),
    ]);
  } catch (err) {
    if (isStaleError(err)) return redirect("/admin/fees", "seasonstarted");
    throw err;
  }
  return redirect(`/admin/fees?season=${next}&show=all`, "season");
}
