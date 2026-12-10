// POST /api/registrations – saves a junior registration form.
// Plan and reasons: docs/registration-database-schema.md
//
// Order of checks (cheapest first): same-site origin, rate limit, size, honeypot and
// time check, form version, Turnstile, then every answer is checked again here.
// Checks in the browser are only for the parent's convenience; bots skip them.

import { json, fail } from "./http.js";
import { sendClubNotification, sendParentReceipt } from "./email.js";

// Must match the hidden form_version field in junior-registration.html.
// Change both when the wording of the form's questions or consents changes.
export const FORM_VERSION = "2026-12";

const MIN_FILL_MS = 5000;     // nobody completes this form in under 5 seconds
const MAX_BODY_BYTES = 50000;

export const SCHOOL_YEARS = ["Reception", ...Array.from({ length: 11 }, (_, i) => `Year ${i + 1}`)];
export const DISABILITY_TYPES = ["Visual impairment", "Hearing impairment", "Physical disability",
  "Learning disability", "Multiple disability", "Other"];
export const PLAYED_WHERE = ["Primary school", "Secondary school", "Local authority coaching",
  "Club", "County", "Other"];

// Section 6 consents, in form order. All are stored and recorded in consent_history.
export const PARENT_CONSENTS = ["c_legal", "c_accurate", "c_participate", "c_medical",
  "c_no_other_conditions", "p_changing", "p_conduct", "p_transport", "p_helmets",
  "p_photography", "c_responsibilities", "c_photo_parent"];

// Consents without which the club can't register the child (same wording as the form).
const MUST_BE_YES = {
  c_legal: "We can only register a child with the consent of someone who has legal responsibility for them.",
  c_accurate: "Please confirm the information is accurate before submitting.",
  c_participate: "Consent to take part is needed to register.",
};

const UNAVAILABLE = "Online registration isn't available right now. Please try again later or contact the club.";

export async function handleRegistration(request, env, ctx) {
  const url = new URL(request.url);

  // Only accept forms sent from this site's own pages.
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) {
    return fail(403, "This form can only be sent from the club website.");
  }
  if (!(request.headers.get("Content-Type") || "").includes("application/json")) {
    return fail(415, "Please send the form from the club website.");
  }

  // Rate limit per connection. Cloudflare does the counting; nothing is stored here.
  if (env.SUBMIT_LIMIT) {
    const key = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.SUBMIT_LIMIT.limit({ key });
    if (!success) {
      return fail(429, "Too many forms have been sent from this connection. Please wait a minute and try again.");
    }
  }

  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return fail(413, "The form is too long to send. Please shorten the longest answers.");

  let data;
  try { data = JSON.parse(body); } catch { data = null; }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return fail(400, "The form couldn't be read. Please reload the page and try again.");
  }

  // Honeypot and time check: likely a bot. Answer as if saved, so it doesn't learn it was caught.
  const elapsed = Number(data.elapsed_ms);
  if (text(data.website) !== "" || !Number.isFinite(elapsed) || elapsed < MIN_FILL_MS) {
    return json({ ok: true });
  }

  if (data.form_version !== FORM_VERSION) {
    return fail(409, "This form has been updated since you opened it. Please reload the page and fill it in again.");
  }

  // Turnstile (Cloudflare's CAPTCHA replacement) – the main spam protection.
  if (!env.TURNSTILE_SECRET) {
    console.error("TURNSTILE_SECRET is not set; refusing registrations.");
    return fail(503, UNAVAILABLE);
  }
  if (!(await turnstileOk(env.TURNSTILE_SECRET, data["cf-turnstile-response"]))) {
    return fail(400, "We couldn't complete the security check. Please complete it again and resubmit.");
  }

  try {
    const settings = await loadSettings(env.DB);
    const today = new Date().toISOString().slice(0, 10);
    const { errors, value: f } = checkAnswers(data, today, settings.age_out_day);
    if (errors.length) return fail(400, ...errors);

    // Possible update to an existing child: same name (ignoring capitals and spaces) and date of birth.
    const dup = await env.DB
      .prepare("SELECT id FROM players WHERE lower(child_name) = lower(?) AND child_dob = ? ORDER BY id LIMIT 1")
      .bind(f.child_name, f.child_dob)
      .first();

    await env.DB.batch(insertStatements(env.DB, f, dup?.id ?? null));

    ctx.waitUntil(Promise.allSettled([
      sendClubNotification(env, { possibleUpdate: Boolean(dup) }),
      sendParentReceipt(env, { to: f.email, childFirstName: f.child_name.split(" ")[0] }),
    ]));

    // The reply never says whether the child was already known: that would let anyone
    // check whether a named child is registered.
    return json({ ok: true });
  } catch (err) {
    // Never log the form's contents.
    console.error(`Saving a registration failed: ${err?.message ?? err}`);
    return fail(500, "Sorry – the form couldn't be saved. Nothing was stored. Please try again in a few minutes.");
  }
}

// ---- Turnstile ---------------------------------------------------------------

async function turnstileOk(secret, token) {
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
    });
    const result = await res.json();
    return result.success === true;
  } catch (err) {
    console.error(`Turnstile check failed: ${err?.message ?? err}`);
    return false;
  }
}

// ---- settings and dates ------------------------------------------------------

export async function loadSettings(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings").all();
  const settings = Object.fromEntries(results.map((r) => [r.key, r.value]));
  if (!/^\d{2}-\d{2}$/.test(settings.age_out_day || "")) throw new Error("age_out_day setting missing");
  if (!settings.current_season) throw new Error("current_season setting missing");
  return settings;
}

// The day a player ages out: after the summer of their Year 11 school year.
// England's school year runs from 1 September, so a child born September–December
// is in the year group below the rest of their birth year.
export function leavesOn(dob, ageOutDay) {
  const [y, m] = dob.split("-").map(Number);
  const year = y + 16 + (m >= 9 ? 1 : 0);
  return `${year}-${ageOutDay}`;
}

export function ageOn(dob, isoDate) {
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = isoDate.split("-").map(Number);
  let age = ty - y;
  if (tm < m || (tm === m && td < d)) age--;
  return age;
}

export function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// ---- checking the answers ------------------------------------------------------

// One line of text: trimmed, inner runs of spaces collapsed.
function text(v) {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
}
// Several lines (address, medical): trimmed, line breaks kept.
function block(v) {
  return typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "";
}
function list(v) {
  const arr = Array.isArray(v) ? v : v == null || v === "" ? [] : [v];
  return arr.map(text).filter(Boolean);
}

// Digits plus the usual separators (spaces, + - . and brackets), at least 7 digits.
// Same rule as phoneLooksOk() in js/junior-registration.js.
const PHONE = /^[0-9+().\-\s]{7,25}$/;
const PHONE_LABELS = {
  mobile: "parent / guardian's mobile",
  home_tel: "home telephone",
  work_tel: "work telephone",
  parent2_mobile: "second parent's mobile",
  parent2_work_tel: "second parent's work telephone",
  emergency_tel: "emergency contact's telephone",
  emergency2_tel: "second emergency contact's telephone",
  doctor_tel: "doctor's telephone",
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const POSTCODE = /^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/;

// official: true when an admin edits a record. Then the leaving-date check is skipped
// (an aged-out record can still be corrected), signatures aren't asked for (they record
// what the parent signed), and the player's own consent is optional at any age.
export function checkAnswers(d, today, ageOutDay, { official = false } = {}) {
  const errors = [];
  const v = {};
  let missing = false;

  const get = (name, { max = 100, multiline = false, required = true } = {}) => {
    const s = multiline ? block(d[name]) : text(d[name]);
    if (!s) { if (required) missing = true; return null; }
    if (s.length > max) { errors.push("One of the answers is too long. Please shorten it."); return null; }
    return s;
  };
  const phone = (name, required = true) => {
    const s = get(name, { max: 25, required });
    if (s && (!PHONE.test(s) || s.replace(/\D/g, "").length < 7)) {
      errors.push(`Please check the ${PHONE_LABELS[name] || "phone number"}: it should be a full phone number (at least 7 digits).`);
    }
    return s;
  };
  const email = (name, required = true) => {
    const s = get(name, { max: 254, required });
    if (s && !EMAIL.test(s)) errors.push("Please enter a valid email address.");
    return s;
  };
  const yesNo = (name) => {
    const s = text(d[name]);
    if (s !== "yes" && s !== "no") { missing = true; return null; }
    return s;
  };

  // Section 1: child
  v.child_name = get("child_name");
  v.child_dob = text(d.child_dob);
  if (!v.child_dob) missing = true;
  else if (!isRealDate(v.child_dob) || v.child_dob >= today || v.child_dob < "1990-01-01") {
    errors.push("Please check the child's date of birth.");
  } else {
    v.leaves_on = leavesOn(v.child_dob, ageOutDay);
    if (v.leaves_on < today && !official) {
      errors.push("This form is for players up to the end of Year 11. Please contact the club about older players.");
    }
  }
  v.school_year = text(d.school_year);
  if (!v.school_year) missing = true;
  else if (!SCHOOL_YEARS.includes(v.school_year)) errors.push("Please choose the child's school year from the list.");

  // Section 1: main parent / guardian
  v.parent_name = get("parent_name");
  v.parent_relationship = get("parent_relationship");
  v.address = get("address", { max: 300, multiline: true });
  const postcode = text(d.postcode).toUpperCase().replace(/\s/g, "");
  if (!postcode) missing = true;
  else if (!POSTCODE.test(postcode)) errors.push("Please enter a valid UK postcode.");
  else v.postcode = `${postcode.slice(0, -3)} ${postcode.slice(-3)}`;
  v.email = email("email");
  v.mobile = phone("mobile");
  v.home_tel = phone("home_tel", false);
  v.work_tel = phone("work_tel", false);

  // Second parent: optional, but name and mobile are needed once any of it is filled in.
  const p2 = ["parent2_name", "parent2_relationship", "parent2_mobile", "parent2_email",
    "parent2_work_tel", "parent2_address"].some((k) => block(d[k]));
  v.contacts = [];
  if (p2) {
    v.contacts.push({
      kind: "parent2",
      name: get("parent2_name"),
      relationship: get("parent2_relationship", { required: false }),
      phone: phone("parent2_mobile"),
      email: email("parent2_email", false),
      work_tel: phone("parent2_work_tel", false),
      address: get("parent2_address", { max: 300, multiline: true, required: false }),
    });
  }

  // Section 2: emergency contacts (first required; second optional but complete if started)
  v.contacts.push({
    kind: "emergency",
    name: get("emergency_name"),
    relationship: get("emergency_relationship"),
    phone: phone("emergency_tel"),
  });
  if (["emergency2_name", "emergency2_tel", "emergency2_relationship"].some((k) => text(d[k]))) {
    v.contacts.push({
      kind: "emergency2",
      name: get("emergency2_name"),
      relationship: get("emergency2_relationship"),
      phone: phone("emergency2_tel"),
    });
  }

  // Section 3: disability
  v.disability = yesNo("disability");
  v.disability_types = null;
  v.disability_other = null;
  if (v.disability === "yes") {
    const types = list(d.disability_type);
    if (!types.length) missing = true;
    else if (!types.every((t) => DISABILITY_TYPES.includes(t))) errors.push("Please choose disability types from the list.");
    else v.disability_types = JSON.stringify([...new Set(types)]);
    if (types.includes("Other")) v.disability_other = get("disability_other");
  }

  // Section 4: cricket experience
  v.played_before = yesNo("played_before");
  v.played_where = null;
  v.played_club = null;
  v.played_other = null;
  if (v.played_before === "yes") {
    const where = list(d.played_where);
    if (!where.length) missing = true;
    else if (!where.every((w) => PLAYED_WHERE.includes(w))) errors.push("Please choose where the child has played from the list.");
    else v.played_where = JSON.stringify([...new Set(where)]);
    if (where.includes("Club")) v.played_club = get("played_club", { required: false });
    if (where.includes("Other")) v.played_other = get("played_other");
  }

  // Section 5: medical
  v.medical = get("medical", { max: 2000, multiline: true, required: false });
  v.doctor = get("doctor");
  v.doctor_tel = phone("doctor_tel");

  // Section 6: parent / guardian consent
  for (const name of PARENT_CONSENTS) {
    v[name] = yesNo(name);
    if (MUST_BE_YES[name] && v[name] === "no") errors.push(MUST_BE_YES[name]);
  }
  if (official) {
    v.c_photo_child = ["yes", "no"].includes(text(d.c_photo_child)) ? text(d.c_photo_child) : null;
    if (missing) errors.unshift("Please complete all the required answers.");
    return { errors: [...new Set(errors)], value: v };
  }
  v.parent_signature = get("parent_signature");
  v.parent_signed_date = today;   // signed on the day the form is received

  // Section 7: the player's own consent, ages 12–16 on the day the form is received
  v.c_photo_child = null;
  v.child_signature = null;
  v.child_signed_date = null;
  if (v.child_dob && isRealDate(v.child_dob)) {
    const age = ageOn(v.child_dob, today);
    if (age >= 12 && age <= 16) {
      v.c_photo_child = yesNo("c_photo_child");
      v.child_signature = get("child_signature");
      v.child_signed_date = today;
    }
  }

  if (missing) errors.unshift("Please complete all the required answers.");
  return { errors: [...new Set(errors)], value: v };
}

// ---- saving ----------------------------------------------------------------------

// All statements run as one batch (a single transaction), so a form is never half stored.
// Later statements find the new player's id with max(id): D1 runs the batch on its own,
// with no other writes in between.
function insertStatements(db, f, duplicateOf) {
  const PLAYER = "(SELECT max(id) FROM players)";

  const playerCols = ["form_version", "possible_duplicate_of", "leaves_on",
    "child_name", "child_dob", "school_year",
    "parent_name", "parent_relationship", "address", "postcode", "email", "mobile", "home_tel", "work_tel",
    "played_before", "played_where", "played_club", "played_other",
    ...PARENT_CONSENTS, "parent_signature", "parent_signed_date",
    "c_photo_child", "child_signature", "child_signed_date"];
  const playerValues = { ...f, form_version: FORM_VERSION, possible_duplicate_of: duplicateOf };

  const statements = [
    db.prepare(`INSERT INTO players (${playerCols.join(", ")}) VALUES (${playerCols.map(() => "?").join(", ")})`)
      .bind(...playerCols.map((c) => playerValues[c] ?? null)),

    db.prepare(`INSERT INTO player_medical (player_id, disability, disability_types, disability_other, medical, doctor, doctor_tel)
                VALUES (${PLAYER}, ?, ?, ?, ?, ?, ?)`)
      .bind(f.disability, f.disability_types, f.disability_other, f.medical, f.doctor, f.doctor_tel),
  ];

  for (const c of f.contacts) {
    statements.push(
      db.prepare(`INSERT INTO contacts (player_id, kind, name, relationship, phone, email, work_tel, address)
                  VALUES (${PLAYER}, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(c.kind, c.name, c.relationship ?? null, c.phone, c.email ?? null, c.work_tel ?? null, c.address ?? null),
    );
  }

  // First entries in the consent history: what the parent (and player) agreed to on this form.
  const consents = [...PARENT_CONSENTS, ...(f.c_photo_child ? ["c_photo_child"] : [])];
  for (const field of consents) {
    statements.push(
      db.prepare(`INSERT INTO consent_history (player_id, field, old_value, new_value, source)
                  VALUES (${PLAYER}, ?, NULL, ?, 'form')`)
        .bind(field, f[field]),
    );
  }

  statements.push(
    db.prepare(`INSERT INTO fees (player_id, season)
                VALUES (${PLAYER}, (SELECT value FROM settings WHERE key = 'current_season'))`),
  );

  return statements;
}
