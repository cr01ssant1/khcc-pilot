// The audit log for admins (/admin/activity): who looked at or changed what, and when.
// Read only: nothing here can change or delete a log entry. Views are hidden unless asked
// for, because there are far more of them than anything else.
// Also: the short "Activity" list on a player's record (admins only).

import { page, section, h } from "./admin-ui.js";
import { audit } from "./admin-data.js";

const PAGE_SIZE = 100;
export const ACTION_NAMES = {
  view: "Viewed", create: "Added", update: "Changed", delete: "Deleted",
  merge: "Merged", confirm: "Confirmed", export: "Downloaded",
};

// Times are stored in UTC; show them as UK time.
const UK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});
export function ukTime(at) {
  const d = new Date(`${String(at).replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? String(at) : UK.format(d);
}

async function names(db) {
  const [staff, players] = await Promise.all([
    db.prepare("SELECT email, name FROM staff").all(),
    db.prepare("SELECT id, child_name FROM players").all(),
  ]);
  return {
    staff: new Map(staff.results.map((s) => [s.email.toLowerCase(), s.name])),
    players: new Map(players.results.map((p) => [p.id, p.child_name])),
  };
}

function rowsHtml(entries, n, { showChild = true } = {}) {
  return entries.map((e) => {
    const who = n.staff.get(String(e.staff_email).toLowerCase());
    const child = e.player_id == null ? '<span class="muted">—</span>'
      : n.players.has(e.player_id) ? `<a href="/admin/players/${e.player_id}">${h(n.players.get(e.player_id))}</a>`
      : `<span class="muted">#${e.player_id} (deleted)</span>`;
    return `<tr${e.action === "view" ? ' class="row-left"' : ""}>
      <td class="nowrap">${h(ukTime(e.at))}</td>
      <td>${who ? h(who) : `<span class="muted">${h(e.staff_email)}</span>`}</td>
      <td>${h(ACTION_NAMES[e.action] || e.action)}</td>
      ${showChild ? `<td>${child}</td>` : ""}
      <td class="small">${h(e.detail || "")}</td>
    </tr>`;
  }).join("");
}

export async function activityPage(env, official, url) {
  const q = url.searchParams;
  const who = (q.get("who") || "").slice(0, 254);
  const action = Object.hasOwn(ACTION_NAMES, q.get("action")) ? q.get("action") : "";
  const player = /^\d{1,9}$/.test(q.get("player") || "") ? Number(q.get("player")) : null;
  const views = q.get("views") === "1" || action === "view";
  const before = /^\d{1,12}$/.test(q.get("before") || "") ? Number(q.get("before")) : null;

  const where = [];
  const binds = [];
  if (who) { where.push("staff_email = ? COLLATE NOCASE"); binds.push(who); }
  if (action) { where.push("action = ?"); binds.push(action); }
  if (player != null) { where.push("player_id = ?"); binds.push(player); }
  if (!views) where.push("action <> 'view'");
  if (before != null) { where.push("id < ?"); binds.push(before); }

  const db = env.DB;
  const [{ results }, people, n] = await Promise.all([
    db.prepare(`SELECT id, at, staff_email, action, player_id, detail FROM audit_log
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ${PAGE_SIZE + 1}`).bind(...binds).all(),
    db.prepare("SELECT DISTINCT staff_email FROM audit_log ORDER BY staff_email").all(),
    names(db),
  ]);
  await audit(env, official, "view", player, "activity log");
  const entries = results.slice(0, PAGE_SIZE);
  const more = results.length > PAGE_SIZE;

  // Links keep the current filters.
  const link = (changes) => {
    const p = new URLSearchParams();
    const v = { who, action, player: player ?? "", views: views && action !== "view" ? "1" : "", before: "", ...changes };
    for (const [k, val] of Object.entries(v)) if (val !== "" && val != null) p.set(k, val);
    const s = p.toString();
    return `/admin/activity${s ? `?${s}` : ""}`;
  };
  const whoOptions = people.results.map((r) => r.staff_email).map((email) =>
    `<option value="${h(email)}"${email.toLowerCase() === who.toLowerCase() ? " selected" : ""}>${h(n.staff.get(email.toLowerCase()) || email)}</option>`).join("");
  const actionOptions = Object.entries(ACTION_NAMES).map(([k, label]) =>
    `<option value="${k}"${k === action ? " selected" : ""}>${h(label)}</option>`).join("");

  const forChild = player != null
    ? `<p class="notice">Showing activity for <strong>${n.players.has(player)
        ? `<a href="/admin/players/${player}">${h(n.players.get(player))}</a>` : `record #${player} (deleted)`}</strong>.
        <a href="${link({ player: "" })}">Show everyone</a></p>` : "";

  return page(200, "Activity", official, `
    <h1>Activity</h1>
    <p class="admin-summary">Everything officials have done in this area, newest first: changes, merges, deletions,
      downloads and, if you tick the box, every time a record was viewed. Nothing here can be changed or deleted.</p>
    ${forChild}
    <section class="admin-card">
      <form method="get" action="/admin/activity" class="admin-inline">
        ${player != null ? `<input type="hidden" name="player" value="${player}">` : ""}
        <label class="af"><span>Official</span><select name="who"><option value="">Everyone</option>${whoOptions}</select></label>
        <label class="af"><span>What</span><select name="action"><option value="">Everything</option>${actionOptions}</select></label>
        <label class="af-check"><input type="checkbox" name="views" value="1"${views ? " checked" : ""}> Include views</label>
        <button class="btn btn-sm btn-outline-green">Show</button>
        ${who || action || views ? `<a href="${link({ who: "", action: "", views: "" })}">Clear filters</a>` : ""}
      </form>
      ${entries.length ? `<div class="table-wrap"><table>
        <thead><tr><th>When (UK time)</th><th>Who</th><th>What</th><th>Child</th><th>Details</th></tr></thead>
        <tbody>${rowsHtml(entries, n)}</tbody></table></div>` : '<p class="muted">Nothing to show.</p>'}
      <p class="small">${before != null ? `<a href="${link({ before: "" })}">← Newest</a> · ` : ""}${more
        ? `<a href="${link({ before: entries[entries.length - 1].id })}">Older entries →</a>` : '<span class="muted">No older entries.</span>'}</p>
    </section>`);
}

// The last few entries for one child, for their record page (admins only).
export async function playerActivity(db, id) {
  const [{ results }, n] = await Promise.all([
    db.prepare(`SELECT id, at, staff_email, action, player_id, detail FROM audit_log
      WHERE player_id = ? AND action <> 'view' ORDER BY id DESC LIMIT 10`).bind(id).all(),
    names(db),
  ]);
  const { n: viewCount } = await db.prepare("SELECT count(*) AS n FROM audit_log WHERE player_id = ? AND action = 'view'").bind(id).first();
  return section("Activity", `${results.length ? `<div class="table-wrap"><table>
      <thead><tr><th>When (UK time)</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
      <tbody>${rowsHtml(results, n, { showChild: false })}</tbody></table></div>` : '<p class="muted">No changes recorded yet.</p>'}
    <p class="small">Viewed ${viewCount} time${viewCount === 1 ? "" : "s"} by officials.
      <a href="/admin/activity?player=${id}&amp;views=1">See all activity for this child</a></p>`);
}

