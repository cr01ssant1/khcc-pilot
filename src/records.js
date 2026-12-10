// Reading, comparing and saving a whole player record (players + player_medical + contacts).
// Used by the officials' area for editing and for merging a possible update.
//
// A record's "values" have the same shape checkAnswers() in registrations.js returns:
// the form's player and medical columns, plus a contacts list.

import { PARENT_CONSENTS } from "./registrations.js";
import { CONSENTS, CONTACT_KINDS, fmtDate } from "./admin-ui.js";

export const PLAYER_FORM_COLS = ["child_name", "child_dob", "school_year",
  "parent_name", "parent_relationship", "address", "postcode", "email", "mobile", "home_tel", "work_tel",
  "played_before", "played_where", "played_club", "played_other",
  ...PARENT_CONSENTS, "c_photo_child"];
export const MEDICAL_COLS = ["disability", "disability_types", "disability_other", "medical", "doctor", "doctor_tel"];
const CONTACT_COLS = ["name", "relationship", "phone", "email", "work_tel", "address"];
const KIND_ORDER = ["parent2", "emergency", "emergency2"];
const ALL_CONSENTS = [...PARENT_CONSENTS, "c_photo_child"];

// Exact time, to the millisecond, so two saves in the same second still look different.
export const NOW_MS = "strftime('%Y-%m-%d %H:%M:%f','now')";

export async function loadRecord(db, id) {
  const p = await db.prepare("SELECT * FROM players WHERE id = ?").bind(id).first();
  if (!p) return null;
  const [medical, contacts] = await Promise.all([
    db.prepare("SELECT * FROM player_medical WHERE player_id = ?").bind(id).first(),
    db.prepare("SELECT * FROM contacts WHERE player_id = ?").bind(id).all(),
  ]);
  return { p, medical, contacts: contacts.results };
}

export function recordValues({ p, medical, contacts }) {
  const v = {};
  for (const c of PLAYER_FORM_COLS) v[c] = p[c] ?? null;
  for (const c of MEDICAL_COLS) v[c] = medical?.[c] ?? null;
  v.contacts = KIND_ORDER.map((k) => contacts.find((c) => c.kind === k)).filter(Boolean)
    .map((c) => ({ kind: c.kind, ...Object.fromEntries(CONTACT_COLS.map((k) => [k, c[k] ?? null])) }));
  return v;
}

// The same values under the registration form's field names, to fill in the edit form.
export function formValues(v) {
  const f = {};
  for (const c of [...PLAYER_FORM_COLS, ...MEDICAL_COLS]) f[c] = v[c] ?? "";
  f.disability_type = parseList(v.disability_types);
  f.played_where = parseList(v.played_where);
  const c = (kind) => v.contacts.find((x) => x.kind === kind) || {};
  const p2 = c("parent2"), e1 = c("emergency"), e2 = c("emergency2");
  Object.assign(f, {
    parent2_name: p2.name, parent2_relationship: p2.relationship, parent2_mobile: p2.phone,
    parent2_email: p2.email, parent2_work_tel: p2.work_tel, parent2_address: p2.address,
    emergency_name: e1.name, emergency_relationship: e1.relationship, emergency_tel: e1.phone,
    emergency2_name: e2.name, emergency2_relationship: e2.relationship, emergency2_tel: e2.phone,
  });
  for (const k of Object.keys(f)) if (f[k] == null) f[k] = "";
  return f;
}

export function parseList(json) {
  try { const a = JSON.parse(json || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch { return []; }
}

// ---- comparing ---------------------------------------------------------------------------

const LABELS = {
  child_name: "Child's full name", child_dob: "Date of birth", school_year: "School year",
  parent_name: "Parent / guardian", parent_relationship: "Relationship to child", address: "Address",
  postcode: "Postcode", email: "Email", mobile: "Mobile", home_tel: "Home telephone", work_tel: "Work telephone",
  disability: "Disability", disability_types: "Disability type", disability_other: "Disability (other)",
  medical: "Medical information", doctor: "Doctor (GP)", doctor_tel: "Doctor's telephone",
  played_before: "Played cricket before", played_where: "Where played", played_club: "Club played for",
  played_other: "Other (where played)",
  ...Object.fromEntries(CONSENTS),
};
const CONTACT_LABELS = { name: "name", relationship: "relationship", phone: "telephone", email: "email",
  work_tel: "work telephone", address: "address" };
const CONTACT_FIELDS = { parent2: CONTACT_COLS, emergency: ["name", "relationship", "phone"], emergency2: ["name", "relationship", "phone"] };

// Every answer as [key, label, text shown], in form order. Contacts are always listed,
// empty when missing, so two records line up row by row.
export function flatten(v) {
  const show = (key, val) => {
    if (val == null || val === "") return "";
    if (val === "yes") return "Yes";
    if (val === "no") return "No";
    if (key === "child_dob") return fmtDate(val);
    if (key === "disability_types" || key === "played_where") return parseList(val).sort().join(", ");  // order doesn't matter
    return String(val);
  };
  const rows = [];
  const add = (key) => rows.push([key, LABELS[key] || key, show(key, v[key])]);
  ["child_name", "child_dob", "school_year", "parent_name", "parent_relationship", "address", "postcode",
    "email", "mobile", "home_tel", "work_tel"].forEach(add);
  for (const kind of KIND_ORDER) {
    const c = v.contacts.find((x) => x.kind === kind) || {};
    for (const f of CONTACT_FIELDS[kind]) rows.push([`${kind}.${f}`, `${CONTACT_KINDS[kind]}: ${CONTACT_LABELS[f]}`, show(f, c[f])]);
  }
  [...MEDICAL_COLS, "played_before", "played_where", "played_club", "played_other", ...ALL_CONSENTS].forEach(add);
  return rows;
}

// Labels of the answers that differ between two sets of values.
export function changedLabels(a, b) {
  const fb = new Map(flatten(b).map(([k, , t]) => [k, t]));
  return flatten(a).filter(([k, , t]) => fb.get(k) !== t).map(([, label]) => label);
}

// ---- saving -------------------------------------------------------------------------------

// A statement that makes the whole batch fail (and so change nothing) if the record was
// saved by someone else since `updatedAt` was read. D1 runs a batch as one transaction.
// It tries to put NULL into a NOT NULL column only when the record has moved on.
export function unchangedSince(db, id, updatedAt) {
  return db.prepare(`INSERT INTO settings (key, value)
    SELECT 'record_changed_guard', NULL WHERE NOT EXISTS (SELECT 1 FROM players WHERE id = ? AND updated_at = ?)`)
    .bind(id, String(updatedAt ?? ""));
}
export const isStaleError = (err) => /settings\.value/.test(String(err?.message ?? err));

// Statements that write `v` over record `id`. `extra` adds other players columns.
// Consent answers that change are added to the consent history.
export function writeStatements(db, id, v, old, { extra = {}, source, changedBy }) {
  const cols = { ...Object.fromEntries(PLAYER_FORM_COLS.map((c) => [c, v[c] ?? null])), ...extra };
  const names = Object.keys(cols);
  const statements = [
    db.prepare(`UPDATE players SET ${names.map((c) => `${c} = ?`).join(", ")}, updated_at = ${NOW_MS} WHERE id = ?`)
      .bind(...names.map((c) => cols[c]), id),
    db.prepare(`INSERT INTO player_medical (player_id, ${MEDICAL_COLS.join(", ")}) VALUES (?, ${MEDICAL_COLS.map(() => "?").join(", ")})
                ON CONFLICT (player_id) DO UPDATE SET ${MEDICAL_COLS.map((c) => `${c} = excluded.${c}`).join(", ")}`)
      .bind(id, ...MEDICAL_COLS.map((c) => v[c] ?? null)),
    db.prepare("DELETE FROM contacts WHERE player_id = ?").bind(id),
  ];
  for (const c of v.contacts) {
    statements.push(db.prepare(`INSERT INTO contacts (player_id, kind, ${CONTACT_COLS.join(", ")}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, c.kind, ...CONTACT_COLS.map((k) => c[k] ?? null)));
  }
  for (const field of ALL_CONSENTS) {
    const before = old[field] ?? null, after = v[field] ?? null;
    if (before !== after) {
      statements.push(db.prepare(`INSERT INTO consent_history (player_id, field, old_value, new_value, source, changed_by)
                                  VALUES (?, ?, ?, ?, ?, ?)`).bind(id, field, before, after, source, changedBy));
    }
  }
  return statements;
}
