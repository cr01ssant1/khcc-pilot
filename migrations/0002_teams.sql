-- Stage 3c: a player can play for more than one team, teams get a fixed order,
-- and the club's team list (every junior age group, plus Girls).
-- Plan: docs/registration-database-schema.md (Teams and officials).

-- Order teams are listed in (youngest first). New teams go to the end.
ALTER TABLE teams ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;

-- Extra teams a child also plays for, e.g. playing up an age group.
-- players.team stays the child's main team (their own age group).
CREATE TABLE player_extra_teams (
  player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  team       TEXT NOT NULL REFERENCES teams(name),
  PRIMARY KEY (player_id, team)
);
CREATE INDEX idx_extra_teams_team ON player_extra_teams(team);

-- The club's team list. INSERT OR IGNORE keeps any team already there.
INSERT OR IGNORE INTO teams (name) VALUES
  ('All Stars'), ('Dynamos'), ('U9'), ('U10'), ('U11'), ('U12'), ('U13'), ('U14'), ('U15'), ('U16'), ('Girls');
UPDATE teams SET sort = CASE name
  WHEN 'All Stars' THEN 1  WHEN 'Dynamos' THEN 2  WHEN 'U9'  THEN 3  WHEN 'U10' THEN 4
  WHEN 'U11'       THEN 5  WHEN 'U12'     THEN 6  WHEN 'U13' THEN 7  WHEN 'U14' THEN 8
  WHEN 'U15'       THEN 9  WHEN 'U16'     THEN 10 WHEN 'Girls' THEN 11
  ELSE 100 END;
