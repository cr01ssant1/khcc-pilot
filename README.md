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
- `npm run dev` – run the site and the form's server code at http://127.0.0.1:8787 (uses the local database)
- `npm run db:migrate:dev` – apply new migrations to the dev site's database on Cloudflare

The officials' area is at `/admin` (http://127.0.0.1:8787/admin locally). On Cloudflare it's behind a Cloudflare Access login (email code); locally there's no login, so put `DEV_ADMIN_EMAIL=<your email>` in `.dev.vars` to act as that official. Officials must also be in the database's `staff` table. Admins and the Welfare Officer can review, edit and merge records; the server code for this is in `src/admin.js`, `src/admin-ui.js` and `src/records.js`.

Server code is in `src/`, database changes in `migrations/`. The plan is in `docs/registration-database-schema.md`.

## Notes

The junior registration notes, displayed as a formatted page on GitHub:
https://github.com/cr01ssant1/khcc-pilot/blob/Live/docs/junior-registration.md
