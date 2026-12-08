# Junior registration – database schema (plan)

Status: **plan only**. Nothing is built yet.

This is the proposed table structure for storing junior registration forms once the site moves to Cloudflare. It follows the hosting plan in the Claude doc *KHCC Members Database: Hosting & Security Plan* (28 Nov 2026):
- Cloudflare Pages hosts the site.
- Workers / Pages Functions run the server code.
- D1 (SQLite) holds the data.
- Cloudflare Access is the login gate for officials.

When we build it, this SQL becomes the first migration file (e.g. `migrations/0001_init.sql`), run with Wrangler, so changes to the database structure are recorded in the repo.

## Overview

| Table | One row per | Holds | Who can see it |
|---|---|---|---|
| `registrations` | submitted form | child, main parent, cricket experience, consents, signatures, club admin fields | Admin, Welfare Officer; coaches see their own team's rows, without medical details |
| `registration_medical` | submitted form | disability and medical details, GP | Admin, Welfare Officer; coaches only the match-day medical notes for their own team |
| `contacts` | extra person | second parent, emergency contact(s) | Same as `registrations` |
| `staff` | official | email, role and team, for the server's role checks | Admin |
| `audit_log` | view, change or export | who did what, and when | Admin |

**Why medical details have their own table**
- It's easy to keep them out of everything except the roles allowed to see them.
- They can be deleted sooner than the rest of the record, as the hosting plan's retention policy proposes.

## SQL (D1 / SQLite)

```sql
PRAGMA foreign_keys = ON;

-- One row per submitted registration form
CREATE TABLE registrations (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  season                TEXT NOT NULL,                 -- e.g. '2027'
  form_version          TEXT NOT NULL,                 -- which wording of the form was signed

  -- Club admin fields (not on the form)
  status                TEXT NOT NULL DEFAULT 'new'
                        CHECK (status IN ('new','reviewed','active','left','archived')),
  team                  TEXT,                          -- age group / team, set by an admin; drives coach access
  fee_status            TEXT,                          -- for the Treasurer, if used
  left_at               TEXT,                          -- date the player left; starts the retention clock

  -- Section 1: child
  child_name            TEXT NOT NULL,
  child_dob             TEXT NOT NULL,                 -- YYYY-MM-DD
  school_year           TEXT NOT NULL,                 -- Reception … Year 11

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
  played_where          TEXT,                          -- JSON list, e.g. ["Club","County"]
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
  parent_signature      TEXT NOT NULL,                 -- typed full name
  parent_signed_date    TEXT NOT NULL,

  -- Section 7: player's own consent (ages 12–17 only, otherwise NULL)
  c_photo_child         TEXT CHECK (c_photo_child IN ('yes','no')),
  child_signature       TEXT,
  child_signed_date     TEXT
);
CREATE INDEX idx_registrations_season ON registrations(season);
CREATE INDEX idx_registrations_team   ON registrations(team);

-- Sections 3 and 5: disability and medical details (special category data under UK GDPR)
CREATE TABLE registration_medical (
  registration_id   INTEGER PRIMARY KEY REFERENCES registrations(id) ON DELETE CASCADE,
  disability        TEXT NOT NULL CHECK (disability IN ('yes','no')),
  disability_types  TEXT,                              -- JSON list, e.g. ["Visual impairment","Other"]
  disability_other  TEXT,
  medical           TEXT,                              -- allergies, conditions, medication, diet, injuries
  doctor            TEXT NOT NULL,
  doctor_tel        TEXT NOT NULL
);

-- Second parent and emergency contacts (0–3 rows per registration)
CREATE TABLE contacts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id  INTEGER NOT NULL REFERENCES registrations(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL CHECK (kind IN ('parent2','emergency','emergency2')),
  name             TEXT NOT NULL,
  relationship     TEXT,                               -- required on the form for emergency contacts
  phone            TEXT NOT NULL,                      -- mobile (parent 2) or telephone (emergency)
  email            TEXT,                               -- parent 2 only
  work_tel         TEXT,                               -- parent 2 only
  address          TEXT,                               -- parent 2, only if different
  UNIQUE (registration_id, kind)
);

-- Officials allowed into the members area. Cloudflare Access checks who they are;
-- this table says what they may see. Removing a row removes their access.
CREATE TABLE staff (
  email       TEXT PRIMARY KEY COLLATE NOCASE,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('admin','welfare','coach','treasurer')),
  team        TEXT,                                    -- coaches only: the team they can see
  added_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every view, change and export, kept for admins to review
CREATE TABLE audit_log (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  at               TEXT NOT NULL DEFAULT (datetime('now')),
  staff_email      TEXT NOT NULL,                      -- who (from Cloudflare Access)
  action           TEXT NOT NULL CHECK (action IN ('view','create','update','delete','export')),
  registration_id  INTEGER,                            -- no foreign key, so the log survives deletions
  detail           TEXT                                -- e.g. which fields changed; never the data itself
);
CREATE INDEX idx_audit_at ON audit_log(at);
```

## How the form maps to the tables

| Form section | Table |
|---|---|
| 1. Young player & parent / legal guardian | `registrations` |
| 1. Second parent / guardian (optional) | `contacts` (`kind = 'parent2'`) |
| 2. Emergency contact (+ optional second) | `contacts` (`emergency`, `emergency2`) |
| 3. Disability | `registration_medical` |
| 4. Cricket experience | `registrations` |
| 5. Medical information | `registration_medical` |
| 6. Parent / legal guardian consent | `registrations` |
| 7. Player's own consent (12–17) | `registrations` |

A submission is saved in one go (a D1 batch), so a form is never half stored.

## Design notes

- **Tick-box answers** (disability type, where they've played) are stored as a JSON list in one column. D1 can still search them with SQLite's JSON functions. Separate tables would add work for no real gain at club size.
- **`form_version`** records which wording of the consent questions a parent agreed to, in case the wording changes later.
- **`season`** lets the club see each year's registrations. A returning player gets a new row each season, which also refreshes their consents and medical details.
- **Deleting a registration** removes its medical row and contacts too (`ON DELETE CASCADE`). That makes a GDPR deletion request a single step. The audit log keeps only the ID and action, not the data.
- **Retention:** `left_at` starts the clock. A scheduled job (a Cloudflare Cron Trigger) can delete `registration_medical` rows and then whole records once the committee's retention periods pass.
- **Not stored:** IP addresses, browser details or other tracking data.
- **All queries use prepared statements**, as the hosting plan requires.

## Open questions

- [ ] Should a returning player be linked across seasons (a separate `players` table), or is one row per season enough for now?
- [ ] Which teams / age groups should `team` use (e.g. All Stars, U9 … U15, Girls)?
- [ ] Will the Treasurer role be used? If not, `fee_status` can be dropped.
- [ ] The retention periods for medical details and for whole records (a committee decision in the hosting plan).
- [ ] Should anyone be emailed when a form arrives? If so, the email should only say a form arrived, with no child or medical details in it.
