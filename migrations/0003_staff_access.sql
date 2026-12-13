-- Whether an official's email has been confirmed as added to the Cloudflare Access
-- "Officials" policy (a manual step in the Cloudflare dashboard). Officials still to be
-- confirmed are listed on the Actions page. Existing officials can already sign in.
ALTER TABLE staff ADD COLUMN access_confirmed_at TEXT;   -- NULL until confirmed
ALTER TABLE staff ADD COLUMN access_confirmed_by TEXT;   -- staff email of whoever confirmed it
UPDATE staff SET access_confirmed_at = added_at, access_confirmed_by = 'already signing in (0003)';
