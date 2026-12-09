-- Junior registration database: first version.
-- Plan and reasons: docs/registration-database-schema.md
-- D1 enforces foreign keys by default, so no PRAGMA is needed.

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
  active  INTEGER NOT NULL DEFAULT 1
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
