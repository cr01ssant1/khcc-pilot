// Database helpers shared by the officials' area (/admin): the audit log, teams,
// and "guards" that make a batch of changes fail as a whole when a check fails.

// ---- audit log -------------------------------------------------------------------

export function auditStatement(env, official, action, playerId, detail) {
  return env.DB
    .prepare("INSERT INTO audit_log (staff_email, action, player_id, detail) VALUES (?, ?, ?, ?)")
    .bind(official.email, action, playerId, String(detail).slice(0, 1000));
}
export const audit = (env, official, action, playerId, detail) =>
  auditStatement(env, official, action, playerId, detail).run();

// ---- guards ----------------------------------------------------------------------

// A statement that makes the whole batch fail (so nothing in it is saved) when `okSql`
// is false at that point in the batch. D1 runs a batch as one transaction. It works by
// putting NULL into a NOT NULL column, which isStaleError() in records.js recognises.
export function guard(db, okSql, ...binds) {
  return db.prepare(`INSERT INTO settings (key, value) SELECT 'guard', NULL WHERE NOT (${okSql})`).bind(...binds);
}

// ---- teams -----------------------------------------------------------------------

const TEAM_ORDER = "ORDER BY sort, name";

export async function allTeams(db) {
  const { results } = await db.prepare(`SELECT name, active, sort FROM teams ${TEAM_ORDER}`).all();
  return results;
}
export async function activeTeams(db) {
  const { results } = await db.prepare(`SELECT name FROM teams WHERE active = 1 ${TEAM_ORDER}`).all();
  return results.map((r) => r.name);
}
// A team may be chosen if it's active, or it's the one already set (even if retired since).
export async function teamAllowed(db, team, current) {
  return !team || team === current || (await activeTeams(db)).includes(team);
}

// player id -> [extra team names], in team order. `ids` limits it to some players.
// (A list of ids isn't passed to the database: D1 allows at most 100 values per query.)
export async function extraTeamsMap(db, ids = null) {
  const one = ids && ids.length === 1 ? "WHERE x.player_id = ?" : "";
  const { results } = await db.prepare(`SELECT x.player_id, x.team FROM player_extra_teams x
    JOIN teams t ON t.name = x.team ${one} ORDER BY t.sort, t.name`).bind(...(one ? ids : [])).all();
  const wanted = ids ? new Set(ids) : null;
  const map = new Map();
  for (const r of results) {
    if (wanted && !wanted.has(r.player_id)) continue;
    if (!map.has(r.player_id)) map.set(r.player_id, []);
    map.get(r.player_id).push(r.team);
  }
  return map;
}

// The teams a coach is linked to, in team order.
export async function coachTeams(db, email) {
  const { results } = await db.prepare(`SELECT s.team FROM staff_teams s JOIN teams t ON t.name = s.team
    WHERE s.staff_email = ? ORDER BY t.sort, t.name`).bind(email).all();
  return results.map((r) => r.team);
}
