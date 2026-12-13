# KHCC Pilot

Keymer & Hassocks Cricket Club (est. 1896).

Pilot website for the cricket club. Plain HTML/CSS/JS – no build step.

- `index.html` – home page content
- `junior-registration.html` – junior registration form (`js/junior-registration.js` for its behaviour)
- `css/styles.css` – styling (green & gold colours are defined at the top)
- `js/main.js` – fixtures & results data (edit the lists at the top), menu and form behaviour
- `docs/` – notes and plans (not published on the website)

To preview locally, open `index.html` in a browser.

## Websites

| Branch | Site | Address |
|---|---|---|
| `Live` | Public site | https://keymerandhassockscc.co.uk (from go-live; until then https://khcc-pilot.toggle-envies-3b.workers.dev) |
| `dev` | Work in progress | https://dev.keymerandhassockscc.co.uk (redirects to https://dev-khcc-pilot.toggle-envies-3b.workers.dev) |

The registration form is at `/junior-registration` on either site.

## Making changes

1. Make changes on `dev` and push. The dev site updates automatically within a minute or two.
2. Check them on the dev site.
3. When happy, merge `dev` into `Live`. The public site updates automatically.

## Hosting (Cloudflare)

The site is hosted on Cloudflare as a Worker called `khcc-pilot`, connected to this GitHub repo. Every push is built and deployed by Cloudflare:

- `Live` is the production branch.
- Other branches (e.g. `dev`) get a preview site at `<branch>-khcc-pilot.toggle-envies-3b.workers.dev`.

Settings are in `wrangler.jsonc`. Files that must not be published (docs, IDE settings, config) are listed in `.assetsignore` – add any new non-website files there.

## Domains

Both are registered with Cloudflare Registrar, in the same Cloudflare account as the Worker.

- **`keymerandhassockscc.co.uk`** – the club's domain. Auto-renews each year.
  - The public site attaches to it when `Live` is deployed (`routes` in `wrangler.jsonc`).
  - `dev.keymerandhassockscc.co.uk` is a link for sending to people previewing the dev site. It is not a separate site: a DNS record (`AAAA dev → 100::`, proxied) and a Redirect Rule called "Dev preview" (Dynamic, 302, `concat("https://dev-khcc-pilot.toggle-envies-3b.workers.dev", http.request.uri.path)`, query string kept) send visitors to the dev preview, so the address bar then shows the workers.dev address.
- **`keymerandhassocks.cc`** – bought by mistake in December 2026 and not used. Auto-renew is off, so it expires in December 2027. It has "sends no email" records (`v=spf1 -all` and a `p=reject` DMARC record) so it can't be used to fake club emails. Nothing else needs doing.

If a change doesn't appear, check the build in the Cloudflare dashboard: Workers & Pages → `khcc-pilot` → pick the branch in the dropdown at the top → Deployments → click **Build** on the latest row to see its log.

## Running it on your PC

Needs Node.js. Once, after cloning: `npm install`.

- `npm run db:migrate:local` – create or update the tables in a local test database (kept in `.wrangler/`, never uploaded)
- `npm run dev` – run the site and the form's server code at http://127.0.0.1:8787 (uses the local database). It runs `wrangler dev --infer-origin-from-routes=false`: without that flag, local requests look as if they're for the club's domain, so the local `/admin` sign-in and its changes are refused.
- `npm run db:migrate:dev` – apply new migrations to the dev site's database on Cloudflare

The officials' area is at `/admin` (http://127.0.0.1:8787/admin locally). On Cloudflare it's behind a Cloudflare Access login (email code); locally there's no login, so put `DEV_ADMIN_EMAIL=<your email>` in `.dev.vars` to act as that official. Officials must also be in the database's `staff` table. To try another role locally, add a test official to the local database and run `npx wrangler dev --infer-origin-from-routes=false --var DEV_ADMIN_EMAIL:<their email>`.

What each role sees (details in the plan, *Who sees what*):
- **Admin:** Actions (the start page: new forms, unpaid fees, flags to sort out), Players (search and filters), Fees, Teams, Officials, Downloads, Activity (the audit log).
- **Welfare Officer:** Actions (without fees), Players, records including medical, Downloads.
- **Treasurer:** Fees and the fees download.
- **Coach:** My teams, read only.

Server code for `/admin`:
- `src/admin.js` – routing, roles, and the player record pages (review, merge, edit, teams)
- `src/admin-lists.js` – the Actions and Players pages
- `src/admin-staff.js` – Teams and Officials screens
- `src/admin-coach.js` – the coach's view
- `src/admin-fees.js` – Fees and "start new season"
- `src/admin-downloads.js` – CSV downloads
- `src/admin-activity.js` – the Activity page (audit log) and each record's activity list
- `src/admin-ui.js`, `src/admin-data.js`, `src/records.js` – shared page, database and record helpers

Adding an official takes two steps: the Officials screen, **and** the Cloudflare Access login list for the site (Cloudflare dashboard → Zero Trust → Access controls → Applications → click **Officials** in the Policies column → Edit → add the email under Include → Save). The dev site's Access application is `dev-khcc-pilot`; its policy is called Officials. Until someone presses **Added in Cloudflare** (or ticks "already added" when adding them), the new official is listed on the Actions page as a reminder.

Server code is in `src/`, database changes in `migrations/`. The plan is in `docs/registration-database-schema.md`.

## Notes

The junior registration notes, displayed as a formatted page on GitHub:
https://github.com/cr01ssant1/khcc-pilot/blob/Live/docs/junior-registration.md
