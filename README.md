# KHCC Pilot

Keymer & Hassocks Cricket Club (est. 1896).

Pilot website for the cricket club. Plain HTML/CSS/JS – no build step.

- `index.html` – page content
- `css/styles.css` – styling (green & gold colours are defined at the top)
- `js/main.js` – fixtures & results data (edit the lists at the top), menu and form behaviour

To preview locally, open `index.html` in a browser.



## Branches & publishing

- `dev` – work in progress, published at https://cr01ssant1.github.io/khcc-pilot/dev/
- `Live` – the public site, published at https://cr01ssant1.github.io/khcc-pilot/

Make changes on `dev`, push, and check them on the dev site. When happy, merge `dev` into `Live`.
Publishing is done automatically by `.github/workflows/pages.yml` (see the Actions tab on GitHub).

## Cloudflare

The site is also deployed to Cloudflare (Workers), connected to this GitHub repo:

- `Live` – production, https://khcc-pilot.toggle-envies-3b.workers.dev
- `dev` – preview, https://dev-khcc-pilot.toggle-envies-3b.workers.dev (needs "Enable Preview Builds" ticked in the Worker's Build settings)

Settings are in `wrangler.jsonc`. Files that must not be published (docs, IDE settings, etc.) are listed in `.assetsignore` – add any new non-website files there.

## GIT links

  The website:                                                                                                                                                                                                
  - Home page: https://cr01ssant1.github.io/khcc-pilot/                                                                                                                                                       
  - Registration form: https://cr01ssant1.github.io/khcc-pilot/junior-registration.html                                                                                                                       
                                                                                                                                                                                                              
  The home page includes the new links to the form.                                                                                                                                                           
                                                                                                                                                                                                              
  The notes doc on GitHub, which displays the Markdown as a formatted page:                                                                                                                                   
  - https://github.com/cr01ssant1/khcc-pilot/blob/Live/docs/junior-registration.md    