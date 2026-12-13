# Junior registration – database plan

Status: **plan only**. Nothing is built yet. Decisions agreed 9 December 2026.

This plan covers storing junior registration forms on Cloudflare, and the officials' area for looking after them. It follows the hosting plan in the Claude doc *KHCC Members Database: Hosting & Security Plan* (28 Nov 2026), updated for how the site is actually hosted now:
- A Cloudflare **Worker** (`khcc-pilot`) serves the site and runs the server code.
- **D1** (SQLite) holds the data.
- **Cloudflare Access** is the login gate for officials.
- **Turnstile** and other checks keep spam out.

When we build it, the SQL below becomes the first migration file (`migrations/0001_init.sql`), run with Wrangler, so every change to the database structure is recorded in the repo.

## Agreed decisions

### Records
- **One permanent record per child**, kept year on year and corrected when things change. Parents don't re-register every season.
- **"Last confirmed" date** on each record: when the details were last checked as correct. It's updated when a re-sent form is merged, or when an official records that a parent confirmed by phone or email that nothing has changed. Records not confirmed in the last **12 months** are highlighted for the club to chase up.
- **Consent history:** every change to a consent answer is kept (old value, new value, when, who or what changed it). That way the club can show what a parent had agreed to at any time. Medical changes are logged as "medical details updated by X on date", without keeping the old medical text.
- **No "season" on the player record.** Season only appears on fee records (see *Fees*).

### Who can register, and when a player ages out
- **Junior section = up to the end of Year 11.** A player's last junior season is the summer they are, or will be, 16.
- **Leaving date** is worked out from the date of birth, using England's 1 September school-year cut-off:
  - born January–August → **31 October of the year they turn 16**
  - born September–December → **31 October of the year after they turn 16**
  - Example: born October 2010 → Year 11 in 2026/27 → plays summer 2027 → aged out 31 October 2027.
- **31 October** is a setting (`age_out_day` in the `settings` table), not code. It's set well after the season ends so nobody is cut off mid-season. The club can move it.
- **The form accepts a child only if their leaving date hasn't passed yet.** That replaces the current "under 18" check.
- **Admin override:** for a child who is a year ahead or behind at school, an admin can set the leaving date by hand.
- **School year is for information only.** It isn't checked against the date of birth (decided December 2026): it doesn't matter if a parent's answer is a year out.
- **"Aged out"** shows on the record automatically once the leaving date passes. An admin can also mark a child as **left** on a date. Either one starts the retention clock.

### Player's own consent
- Section 7 (the player's own consent) is for ages **12–16**, worked out on the date the form is submitted.
- A child registered under 12 is flagged **"now 12 – needs player's own consent"** once they turn 12, to be collected at the next yearly check.

### Reviewing new forms
- Every new form starts as **New – not reviewed**. An admin or the Welfare Officer reviews it and either:
  - **Approves** it: status becomes **Active**, and the team can be set at the same time. Logged in the audit log (who, when).
  - **Rejects and deletes** it: for spam that got past the checks, a form sent twice by mistake, or a child the club can't take. It asks for confirmation first, then deletes the form completely (medical details, contacts, consent history and fees too). The audit log keeps only that a form was deleted, never its details.
- **A possible update can't be approved directly.** It must first be **merged** into the existing record or **kept as a separate child**, so the same child never has two active records.
- New forms with a disability or any medical information show a **"medical details to read"** marker. This is a reminder, not a required step.
- **No email to the parent on approval.** They already get a "we've received it" email, and the coach will be in touch.
- Approval doesn't depend on fees. Fees are tracked separately.

### Parents updating details
- At launch there are two routes:
  1. The parent contacts the club, and an official makes the change in the admin screens. The change is logged.
  2. The parent sends the form again. It's flagged as a **possible update** when the child's name and date of birth match an existing record (ignoring capitals and extra spaces). Nothing is merged automatically: an official compares the two and either **merges** (replaces the old details, records consent changes in the history, updates "last confirmed") or keeps them as **separate children**.
- **Later stage:** parents edit their own record through an emailed one-time secure link. This needs the club's domain and parent-facing security, so it comes after go-live.

### Emails
These use the club's domain, `keymerandhassockscc.co.uk`. Both are sent from `juniors@keymerandhassockscc.co.uk`.
- **To the club** (`juniors@keymerandhassockscc.co.uk`, forwarded to the junior section officials): "a new junior registration has arrived – log in to view it", or "…possibly an update to an existing player". **No names or details** in the email.
- **To the parent:** "we've received [child's first name]'s registration". Nothing else: no medical details, no copy of their answers. Parents can still print their answers from the thank-you page.

### Fees (Treasurer)
- **Per child, per season:** status (**unpaid / paid / waived**), date paid, and an optional note (e.g. "sibling discount").
- No fee amounts and no online payment. Fee levels stay wherever the club keeps them now.
- **Starting a season:** an admin clicks "start 2028 season". That creates an *unpaid* fee entry for every current child (not left or aged out). New registrations that season get one automatically.
- Admins and the Treasurer can change fee status.

### Teams and officials
- **Team list:** every junior age group plus Girls: All Stars, Dynamos, U9, U10, U11, U12, U13, U14, U15, U16, Girls (loaded by migration `0002_teams.sql`). Admins add, rename, retire and bring back teams on the Teams screen. A retired team stays on the records that have it but can't be chosen any more.
- **Main team plus "also plays for":** each child has one **main team** (their own age group), chosen when the form is approved and changed afterwards in the **Teams** box on the child's record (not on the Edit details form), and moved up by hand each year. A child can also be linked to **other teams**, e.g. playing up an age group when a team is short, or a girl in U13 who also plays for Girls. Fees, the Treasurer's list and downloads use the main team.
- **Coaches can be linked to several teams**, and see every child whose main team *or* extra team is one of theirs.
- **No age-group suggestion for now.** Suggesting a team from the date of birth was left out, because playing up makes it less useful. *Open:* add it later if the club wants it (the ECB's rule is the child's age on 31 August before the season).
- **At least two admins** from the start, so nobody is locked out. The Officials screen won't remove or downgrade the last admin, and warns while there is only one.
- **Adding an official takes two steps:** add them on the Officials screen (name, email, role, teams for coaches) **and** add the same email to the Cloudflare Access login list in the Cloudflare dashboard. Removing someone also takes both. The Worker is deliberately not given a Cloudflare key that could change Access itself.

### Spam protection
See *Spam protection* below. The rate limit is **10 forms a minute per connection**, generous enough for a club sign-up evening where many families share the clubhouse Wi-Fi. (We agreed "about 20 per 10 minutes", but Cloudflare's limiter only counts per 10 or 60 seconds.)

### Environments and testing
- **Two databases:** `khcc-registrations` (public site, `Live` branch) and `khcc-registrations-dev` (dev site and other previews). The dev site cannot reach the live database.
- **Live data is never copied into the dev database**, not even for debugging. The dev database may be wiped at any time.
- **The work is built on `dev`.** Because of that, **`dev` is not merged into `Live` until the go-live checklist is done.** Any urgent fix to the public site before then is made directly on `Live` and copied back to `dev`.
- Testing happens first on your PC (Wrangler with a local database; needs Node.js), then on the dev site, which shows the TEST SITE banner.

## Who sees what

| Role | Sees | Can change |
|---|---|---|
| Admin | Everything | Everything, including staff, teams, leaving-date overrides, merges |
| Welfare Officer | Everything, including medical | Records, medical, confirmations, merges |
| Coach | Active players in their own teams (main or extra team): names, phone numbers and emails of parents and emergency contacts, consents, and the **full disability and medical section** (for emergencies). Not home addresses, fees, signatures, consent history, new forms or children who have left. | Nothing (read only) |
| Treasurer | Child's name, team, parent's name, email and mobile, fee status. No medical, consents, emergency contacts or address. | Fee status |

Every view, change, merge and export is written to the audit log.

**Activity (the audit log), admins only:** an **Activity** page lists everything officials have done, newest first, in UK time: who, what, which child and the details (never the child's data itself). It can be filtered by official, by kind of action and by child. Views are hidden unless "Include views" is ticked. Each child's record also shows its last 10 changes and how many times it has been viewed, with a link to the full list. Nothing on these pages can change or delete a log entry.

**Downloads** (CSV spreadsheet files, each one logged as an export):
- Admins and the Welfare Officer: all players, **without** medical details.
- The Welfare Officer only: all players **with** disability and medical details.
- Admins and the Treasurer: one season's fees, with the Treasurer's columns only.
- Coaches: none.

Values that a spreadsheet would run as a formula (starting with `=`, `+`, `-` or `@`, other than plain phone numbers) are turned into plain text.

**Coaches' medical details – decided (December 2026):** coaches see the whole medical box for children in their own teams, so they have it in an emergency. **Open question:** should the Welfare Officer write a short coach-safe note per child instead (e.g. "carries an inhaler"), so coaches see only what they need? That would need one new field and a change to the coach's record page. Revisit if the committee or the Welfare Officer prefers it.

## Overview of tables

| Table | One row per | Holds |
|---|---|---|
| `players` | child | child, main parent, cricket experience, consents, signatures, leaving date, team, status, last confirmed |
| `player_medical` | child | disability and medical details, GP |
| `contacts` | extra person | second parent, emergency contact(s) |
| `consent_history` | consent change | old and new answer, when, who |
| `fees` | child per season | paid / unpaid / waived, date paid, note |
| `teams` | team | the club's team list, in order |
| `player_extra_teams` | child–extra team link | other teams a child also plays for (e.g. playing up) |
| `staff` | official | email, name, role |
| `staff_teams` | coach–team link | which teams a coach can see |
| `settings` | setting | current season, age-out day |
| `audit_log` | view, change, merge or export | who did what, and when |

**Why medical details have their own table**
- It's easy to keep them out of everything except the roles allowed to see them.
- They can be deleted sooner than the rest of the record, if the committee's retention policy says so.

## SQL (D1 / SQLite)

```sql
PRAGMA foreign_keys = ON;

-- Settings the club can change without new code
CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES
  ('current_season', '2027'),   -- used for fees; changed by "start new season"
  ('age_out_day',    '10-31');  -- MM-DD a player ages out after their Year 11 summer

-- The club's team list
CREATE TABLE teams (
  name    TEXT PRIMARY KEY,                       -- e.g. 'All Stars', 'U9', 'U11', 'Girls'
  active  INTEGER NOT NULL DEFAULT 1,
  sort    INTEGER NOT NULL DEFAULT 0              -- listing order, youngest first (added in 0002)
);

-- Other teams a child also plays for, e.g. playing up (added in 0002).
-- players.team stays the child's main team.
CREATE TABLE player_extra_teams (
  player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  team       TEXT NOT NULL REFERENCES teams(name),
  PRIMARY KEY (player_id, team)
);

-- One permanent row per child
CREATE TABLE players (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
  form_version          TEXT NOT NULL,              -- wording of the form last agreed to

  -- Club admin fields (not on the form)
  status                TEXT NOT NULL DEFAULT 'new'
                        CHECK (status IN ('new','active','left')),  -- 'aged out' is worked out from leaves_on
  possible_duplicate_of INTEGER REFERENCES players(id),             -- set when a new form matches an existing child
  team                  TEXT REFERENCES teams(name),
  leaves_on             TEXT NOT NULL,              -- YYYY-MM-DD, worked out from child_dob
  leaves_on_override    INTEGER NOT NULL DEFAULT 0, -- 1 if an admin set leaves_on by hand
  left_at               TEXT,                       -- date an admin marked the child as left
  last_confirmed_at     TEXT NOT NULL DEFAULT (datetime('now')),
  last_confirmed_how    TEXT NOT NULL DEFAULT 'form'
                        CHECK (last_confirmed_how IN ('form','merge','phone','email','in person')),
  last_confirmed_by     TEXT,                       -- staff email; NULL when it was the parent's form

  -- Section 1: child
  child_name            TEXT NOT NULL,
  child_dob             TEXT NOT NULL,              -- YYYY-MM-DD
  school_year           TEXT NOT NULL,              -- Reception … Year 11, as entered by the parent

  -- Section 1: main parent / legal guardian
  parent_name           TEXT NOT NULL,
  parent_relationship   TEXT NOT NULL,
  address               TEXT NOT NULL,
  postcode              TEXT NOT NULL,
  email                 TEXT NOT NULL,
  mobile                TEXT NOT NULL,
  home_tel              TEXT,
  work_tel              TEXT,

  -- Section 4: cricket experience
  played_before         TEXT NOT NULL CHECK (played_before IN ('yes','no')),
  played_where          TEXT,                       -- JSON list, e.g. ["Club","County"]
  played_club           TEXT,
  played_other          TEXT,

  -- Section 6: parent / guardian consent (each 'yes' or 'no')
  c_legal               TEXT NOT NULL CHECK (c_legal IN ('yes','no')),
  c_accurate            TEXT NOT NULL CHECK (c_accurate IN ('yes','no')),
  c_participate         TEXT NOT NULL CHECK (c_participate IN ('yes','no')),
  c_medical             TEXT NOT NULL CHECK (c_medical IN ('yes','no')),
  c_no_other_conditions TEXT NOT NULL CHECK (c_no_other_conditions IN ('yes','no')),
  p_changing            TEXT NOT NULL CHECK (p_changing IN ('yes','no')),
  p_conduct             TEXT NOT NULL CHECK (p_conduct IN ('yes','no')),
  p_transport           TEXT NOT NULL CHECK (p_transport IN ('yes','no')),
  p_helmets             TEXT NOT NULL CHECK (p_helmets IN ('yes','no')),
  p_photography         TEXT NOT NULL CHECK (p_photography IN ('yes','no')),
  c_responsibilities    TEXT NOT NULL CHECK (c_responsibilities IN ('yes','no')),
  c_photo_parent        TEXT NOT NULL CHECK (c_photo_parent IN ('yes','no')),
  parent_signature      TEXT NOT NULL,              -- typed full name
  parent_signed_date    TEXT NOT NULL,

  -- Section 7: player's own consent (ages 12–16, otherwise NULL)
  c_photo_child         TEXT CHECK (c_photo_child IN ('yes','no')),
  child_signature       TEXT,
  child_signed_date     TEXT
);
CREATE INDEX idx_players_team      ON players(team);
CREATE INDEX idx_players_status    ON players(status);
CREATE INDEX idx_players_leaves_on ON players(leaves_on);
-- For spotting possible duplicates: same name (ignoring case) and date of birth
CREATE INDEX idx_players_match     ON players(lower(child_name), child_dob);

-- Sections 3 and 5: disability and medical details (special category data under UK GDPR)
CREATE TABLE player_medical (
  player_id         INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  disability        TEXT NOT NULL CHECK (disability IN ('yes','no')),
  disability_types  TEXT,                           -- JSON list, e.g. ["Visual impairment","Other"]
  disability_other  TEXT,
  medical           TEXT,                           -- allergies, conditions, medication, diet, injuries
  doctor            TEXT NOT NULL,
  doctor_tel        TEXT NOT NULL
);

-- Second parent and emergency contacts (0–3 rows per player)
CREATE TABLE contacts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id     INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('parent2','emergency','emergency2')),
  name          TEXT NOT NULL,
  relationship  TEXT,                               -- required on the form for emergency contacts
  phone         TEXT NOT NULL,                      -- mobile (parent 2) or telephone (emergency)
  email         TEXT,                               -- parent 2 only
  work_tel      TEXT,                               -- parent 2 only
  address       TEXT,                               -- parent 2, only if different
  UNIQUE (player_id, kind)
);

-- Every change to a consent answer
CREATE TABLE consent_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  at          TEXT NOT NULL DEFAULT (datetime('now')),
  field       TEXT NOT NULL,                        -- e.g. 'p_photography'
  old_value   TEXT,                                 -- NULL for the first answer
  new_value   TEXT,
  source      TEXT NOT NULL CHECK (source IN ('form','merge','admin')),
  changed_by  TEXT                                  -- staff email; NULL when it was the parent's form
);
CREATE INDEX idx_consent_history_player ON consent_history(player_id);

-- Fees: one row per child per season
CREATE TABLE fees (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  season     TEXT NOT NULL,                         -- e.g. '2027'
  status     TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid','waived')),
  paid_on    TEXT,                                  -- YYYY-MM-DD
  note       TEXT,                                  -- e.g. 'sibling discount'
  UNIQUE (player_id, season)
);

-- Officials allowed into the members area. Cloudflare Access checks who they are;
-- this table says what they may see. Removing a row removes their access.
CREATE TABLE staff (
  email     TEXT PRIMARY KEY COLLATE NOCASE,
  name      TEXT NOT NULL,
  role      TEXT NOT NULL CHECK (role IN ('admin','welfare','coach','treasurer')),
  added_at  TEXT NOT NULL DEFAULT (datetime('now'))
  -- added by 0003: confirmed as on the Cloudflare Access Officials policy (NULL = not yet; listed on Actions)
  -- access_confirmed_at TEXT, access_confirmed_by TEXT
);

-- Which teams each coach can see (a coach can have several)
CREATE TABLE staff_teams (
  staff_email  TEXT NOT NULL REFERENCES staff(email) ON DELETE CASCADE,
  team         TEXT NOT NULL REFERENCES teams(name),
  PRIMARY KEY (staff_email, team)
);

-- Every view, change, merge and export, kept for admins to review
CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  at           TEXT NOT NULL DEFAULT (datetime('now')),
  staff_email  TEXT NOT NULL,                       -- who (from Cloudflare Access)
  action       TEXT NOT NULL CHECK (action IN ('view','create','update','delete','merge','confirm','export')),
  player_id    INTEGER,                             -- no foreign key, so the log survives deletions
  detail       TEXT                                 -- e.g. which fields changed; never the data itself
);
CREATE INDEX idx_audit_at ON audit_log(at);
```

## How the form maps to the tables

| Form section | Table |
|---|---|
| 1. Young player & parent / legal guardian | `players` |
| 1. Second parent / guardian (optional) | `contacts` (`kind = 'parent2'`) |
| 2. Emergency contact (+ optional second) | `contacts` (`emergency`, `emergency2`) |
| 3. Disability | `player_medical` |
| 4. Cricket experience | `players` |
| 5. Medical information | `player_medical` |
| 6. Parent / legal guardian consent | `players` (+ first entries in `consent_history`) |
| 7. Player's own consent (12–16) | `players` (+ first entries in `consent_history`) |

A submission is saved in one go (a D1 batch), so a form is never half stored. On a new form the server also:
- works out `leaves_on` from the date of birth, and turns the form down if that date has passed
- checks for an existing child with the same name and date of birth, and sets `possible_duplicate_of` if there is one
- creates a fee row for the current season
- sends the two emails (see *Emails*)

## Spam protection

Bots send their data straight to the submit address and skip the page's JavaScript. So every check below is done by the Worker before anything is written to D1. Checks that run only in the browser stop no one.

Cheapest first:

1. **Honeypot field.** A hidden input (e.g. `website`) that people never see or fill in. Bots fill in every field. If it has a value, the Worker answers as if the form was saved, but throws it away, so the bot doesn't learn it was caught.
2. **Time check.** A hidden field holds the time the page loaded. A form sent back in under about 5 seconds came from a bot. No parent can finish this form that fast.
3. **Cloudflare Turnstile.** Cloudflare's free CAPTCHA replacement. Most people never see a puzzle, and it doesn't track visitors the way reCAPTCHA does, which suits GDPR. The page gets a token, and the Worker checks it with Cloudflare's `siteverify` API. The secret key is stored as a Worker secret (`wrangler secret put`), never in the repo. **This is the main protection.**
4. **Rate limiting.** The Workers rate-limit binding on the submit route: at most **10 submissions per connection a minute**, generous enough for a sign-up evening on shared Wi-Fi. Cloudflare does the counting, so no IP addresses are kept in D1 (see *Not stored* below).
5. **Check the answers again on the server.** Required fields, lengths, formats (date of birth, email, postcode), the leaving-date rule, the age 12–16 rule for section 7, and the three consents that must be Yes (`c_legal`, `c_accurate`, `c_participate`). The table `CHECK` rules are a last safety net, not the main check.

Layers 3–5 do the real work. Layers 1 and 2 cost almost nothing and stop the simplest bots before Turnstile is even called. Build all five together with the submit Worker.

## Changes needed to the form

- Intro text: "For players under 18" becomes something like "For players up to the end of Year 11".
- Date-of-birth check: replace "under 18" with the leaving-date rule above.
- Section 7 (player's own consent): show for ages 12–16, not 12–17.
- Add the hidden honeypot and page-load time fields, and the Turnstile widget.
- Send the answers to the server, and show the thank-you screen only once they're saved. If saving fails, show an error and keep the answers on screen.

## Design notes

- **Tick-box answers** (disability type, where they've played) are stored as a JSON list in one column. D1 can still search them with SQLite's JSON functions. Separate tables would add work for no real gain at club size.
- **`form_version`** records which wording of the consent questions a parent last agreed to. It's a fixed setting in the code, changed when the wording changes. A form sent from an out-of-date page (e.g. left open overnight after a change) is turned down with "please reload the page".
- **Merging a possible duplicate** copies the new form's answers onto the existing record, writes any consent changes to `consent_history`, updates "last confirmed", logs a `merge` in the audit log, then deletes the new row.
- **Deleting a player** removes their medical row, contacts, consent history and fees too (`ON DELETE CASCADE`). That makes a GDPR deletion request a single step. The audit log keeps only the ID and action, not the data.
- **Retention:** the clock starts at `left_at` or `leaves_on`, whichever comes first. A scheduled job (a Cloudflare Cron Trigger) deletes medical details, then whole records, once the committee's retention periods pass.
- **Not stored:** IP addresses, browser details or other tracking data.
- **All queries use prepared statements**, as the hosting plan requires.

## Build stages

1. **Stage 2 – saving forms (dev only).** D1 databases and tables, the submit Worker with all five spam checks, server-side checks, possible-duplicate flagging, fee row creation, the two emails (placeholder domain), and the form changes above. Saved test data is checked through Cloudflare's D1 console.
2. **Stage 3 – officials' area.** Built in three parts:
   - **3a (built):** Access login (email code) on `/admin`, the server re-checks the Access token and the `staff` table, new forms list, all players, full record view for admins and the Welfare Officer, every view in the audit log. Read only. Coaches and the Treasurer see "coming soon".
   - **3b (built):** reviewing new forms (approve with team / reject and delete), comparing and merging possible updates (or keeping them separate), editing every answer (same checks as the parent's form), "parent confirmed details" (phone / email / in person), marking left and undoing it, leaving-date override, flags (aged out, not confirmed in 12 months, 12+ without own photo consent, medical details to read; a school-year check was removed in December 2026). Changes are accepted only from the admin pages (Origin check), are refused if someone else saved the record in the meantime, and are written to the audit log in the same transaction. The team list in the dev database is a placeholder (All Stars, U9, U11, U13, U15, Girls); the real list comes with 3c.
   - **3c and 3d (built together):** Teams screen (add, rename, retire, bring back); Officials screen (add, change role, link coaches to teams, remove; never fewer than one admin; seat count out of 50 with a warning from 40; reminder to update the Access login list); "also plays for" extra teams on each record; coach's view (their teams' active players, full record including medical, read only); Fees for admins and the Treasurer (unpaid / paid / waived, date paid, note; by season, filter by status); "Start new season" for admins; logged CSV downloads. The Treasurer's start page is Fees; the coach's is My teams.
   - **Added after 3d (December 2026):** an **Activity** page for admins (the audit log, with filters) and each record's recent activity; a **Teams** box on each record for the main team and "also plays for" (the team is no longer on Edit details); the start page split into **Actions** (new forms to review; unpaid fees for the current season, admins only; aged out but still active; no team set; not confirmed in 12 months; now 12+ needing own photo consent; a warning while there's only one admin) and **Players** (every child, with search by child's or parent's name and filters for status, team, including "also plays for", and flag). The school-year check was removed: the school year is for information only. On the Officials page the team boxes show only when the role is Coach; officials not yet confirmed as added to the Cloudflare Officials policy are listed on the Actions page (admins) with an "Added in Cloudflare" button (migration 0003; the add form has an "already added" tick box).

   Overall scope: Cloudflare Access login, role checks from the `staff` table, audit log, and admin screens:
   - new forms list, with a count of unreviewed forms
   - possible duplicates: compare and merge
   - player records: edit, confirm, mark left, leaving-date override
   - flags: not confirmed in 12 months, now 12 (needs own consent), turns 16 / aged out
   - teams and staff
   - fees and "start new season"
   - admin-only, logged downloads (no medical details unless the Welfare Officer is downloading)

   **Keeping under Cloudflare Access's free user limit (50 seats):**
   - The Access login rule allows only named email addresses (the officials), not "anyone", so only they can ever use a seat.
   - The Officials screen shows how many officials there are, out of 50, with a warning from 40 (built).
   - Once club email is set up: a weekly check (Cron Trigger) emails the admins if the count reaches 40 (not built yet).
   - In Zero Trust settings, seat expiration is turned on (e.g. 3 months), so people who stop logging in free their seat.
3. **Later stages:** parents editing their own record by emailed link; moving to a club-owned Cloudflare account; longer backups.

## Go-live checklist

`dev` is not merged into `Live` until all of these are done:

- [ ] Stage 3 finished and tested on the dev site: officials' login, role checks, audit log
- [ ] Privacy notice published on the site. The form already says data is used "in accordance with the privacy statement on our website".
- [ ] Committee has agreed retention periods for medical details and for whole records
- [ ] Committee sign-off that the club, as data controller, is happy to hold this data online
- [x] Club domain bought in Cloudflare: `keymerandhassockscc.co.uk`
- [x] Placeholder domain replaced in the code: email addresses in `wrangler.jsonc`, the live address in `js/test-site.js` and the README, and the domain attached to the Worker (`routes` in `wrangler.jsonc`, takes effect when `Live` is deployed)
- [ ] `www.keymerandhassockscc.co.uk` redirects to `keymerandhassockscc.co.uk` (Cloudflare dashboard → the domain → Rules → "Redirect from WWW to root" template). The rule needs a proxied DNS record for `www` to act on, e.g. `AAAA www → 100::` like the `dev` one; there is none yet.
- [ ] Live Turnstile widget created (Cloudflare dashboard → Turnstile) for hostnames `keymerandhassockscc.co.uk` and `khcc-pilot.toggle-envies-3b.workers.dev`; its site key set in `js/junior-registration.js` and its secret set with `wrangler secret put TURNSTILE_SECRET`
- [ ] Email forwarding for `juniors@` (and `welfare@`) set up, and the `EMAIL` sending binding added to `wrangler.jsonc` (see `src/email.js`)
- [ ] **Emails reach inboxes, not junk** (the two emails in `src/email.js`):
  - [ ] SPF and DKIM records added for the domain (Cloudflare offers to add them when email sending is set up)
  - [ ] DMARC record added, starting at `p=none` with reports going to a club address; moved to `p=reject` after a few weeks of clean reports
  - [ ] `FROM_EMAIL` is a real address that receives replies (e.g. `juniors@`, not `noreply@`), forwarded to an official, with the same sender name every time: "Keymer & Hassocks Cricket Club"
  - [ ] Emails stay plain: no attachments or images, and any link points to the club's own domain (never a link shortener)
  - [ ] Test registrations sent to Gmail, Outlook/Hotmail and iCloud addresses land in the inbox, and mail-tester.com shows no setup problems
  - [ ] Thank-you page tells parents to check junk for the confirmation email and mark it "not spam" if it's there
  - [ ] DMARC reports are being read (e.g. Cloudflare's DMARC Management)
  - [ ] Until email is set up, `keymerandhassockscc.co.uk` itself has the same "sends no email" records (`v=spf1 -all`, `p=reject` DMARC); added December 2026. **Replace them** with the real SPF and DMARC records when email sending is set up, or the club's own emails will be rejected.
  - [x] Any second domain the club owns has "sends no email" records (`v=spf1 -all`, `p=reject` DMARC), so it can't be used to fake club emails. Done for `keymerandhassocks.cc` (unused, expires December 2027).
- [ ] Live Access application for `/admin` created (One-time PIN login, policy listing officials' emails only), with **session duration 2 hours** (the default is 24 hours), and its AUD tag set as `ACCESS_AUD` in `wrangler.jsonc`. The dev application already has a 2-hour session.
- [ ] At least two admins added to `staff`
- [ ] Team list loaded into `teams` (migration `0002_teams.sql` does this when it's applied to the live database)

## Still needed from the club

- [ ] The team list (e.g. All Stars, U9, U11, U13, U15, Girls)
- [ ] (Only if a suggested age group is wanted later) the age-group cut-off date
- [ ] Retention periods (committee)
- [ ] The privacy notice
- [x] The domain: `keymerandhassockscc.co.uk` (bought)
- [ ] Which officials' inboxes `juniors@` and `welfare@` forward to
- [ ] Whether the club wants proper mailboxes on the domain or Cloudflare's free forwarding. The club is a CASC, not a registered charity, so Google's and Microsoft's free nonprofit offers don't apply. Options: Cloudflare forwarding (free; officials reply from personal addresses), Zoho Mail's free plan (real mailboxes, small number of users), or one paid Microsoft 365 / Google Workspace mailbox with `welfare@` etc. as extra addresses. Decide before the email DNS records are set up, because forwarding and mailboxes need different records.
- [ ] Who the first two admins are
- [x] What medical information coaches see: the full medical section for their own teams (see *Who sees what*, including the open question about a coach-safe note)

## Known risks

- **Backups:** D1's built-in restore (Time Travel) covers only **7 days** on the free plan. The Workers Paid plan (about $5 a month) raises it to 30 days. To be raised with the club; not a blocker for building.
- **Email deliverability:** a brand-new domain has no sending history, so inboxes are more cautious with it at first. Keep the registration emails separate from any future newsletters or bulk emails: send those through a separate service on a subdomain (e.g. `news.`), so spam complaints about them can't affect the registration emails.
- **Account ownership:** the Worker, database and GitHub repo are in personal accounts. If that person steps back, the club could lose access to its members' data. Moving to a club-owned Cloudflare account, with two admins, is deferred to a later stage.
