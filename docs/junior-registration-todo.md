# Junior registration: suggestions and to-do

This tracks improvement ideas and open tasks for the junior registration form (`junior-registration.html`) and the officials' area. For how the form works, see [junior-registration.md](junior-registration.md). The steps for going live (Cloudflare, email, the live database and the club's decisions) are in the **Go-live checklist** in [registration-database-schema.md](registration-database-schema.md#go-live-checklist), and aren't repeated here.

Last updated: 14 December 2026.

## To do before real families use it

- [ ] **Confirm the Welfare Officer details.** The name, email and phone in `junior-registration.html` are placeholders (`[Welfare Officer name]`, `welfare@example.com`, `07700 900001`), marked with a `TODO` comment.
- [ ] **Fill in "What you'll need".** The collapsible gold box under the GDPR note says only "TBC". Replace it in `junior-registration.html` (marked with a `TODO` comment) with what parents should have to hand, e.g. the GP's name and number and emergency contact details.
- [ ] **Link the privacy statement.** The GDPR note at the top of the form mentions the club's privacy statement but doesn't link to it. Add the link once the statement is published.
- [ ] **Set up Cloudflare billing alerts.** Zero Trust (used for the officials' login) is on the Free plan, but a card is on file and Cloudflare's terms say it can be charged for "usage that exceeds free limits". In the Cloudflare dashboard: check **Zero Trust → Settings → Billing** shows the Free plan at £0, and add a billing / usage-based billing alert under **Manage account → Notifications** if one is offered. Also turn on seat expiration in Zero Trust so officials who stop logging in free their seat.

## Suggested improvements

- [ ] **Show form errors next to the field.** Errors are listed at the top of the form; showing each one beside its field too would make them quicker to fix.
- [ ] **Register siblings without retyping.** Add "Register another child" to the thank-you screen, keeping the parent, address and emergency contact details. This saves families with several juniors a lot of typing.
- [ ] **Ask whether it's new or a renewal.** Ask at the start whether this is a new registration or a renewal. Returning families could be told to update only what has changed. (The officials' area already spots likely updates of an existing child.)
- [ ] **Explain what happens next.** Add to the thank-you screen how fees are paid, when training starts and what kit is needed.
- [ ] **Name both parents in the thank-you message.** It currently names only the first parent.

**Not recommended for now:**
- **"Save your progress".** It would help on a long form, but it would keep a child's medical details stored in the browser, which is risky on a shared family computer.
- **Suggesting an age group from the date of birth.** Left out because children can play for more than one team; teams are chosen by an official instead. It would also need the club's cut-off date.

## Small design follow-ups

- [ ] **Progress bar's resting position.** Before the parent scrolls, the green progress bar sits between the GDPR note and section 1, and there its square top corners look slightly unfinished. One option is to round all four corners in that position and switch to the tab shape once it sticks under the header.
- [ ] **Home page stats band contrast.** The stats band at the bottom of the home page hero is close in colour to the hero behind it. It still stands out thanks to its gold top edge, but it could go to the darker green-900 if more contrast is wanted.

## Housekeeping

- [ ] **Ignore Word's lock files.** Add `~$*` to `.gitignore`, so the temporary file Word creates while the template is open is never committed by accident.

## Done

- [x] Junior registration form built from the Word template, with all six sections and the player's own consent for ages 12–17
- [x] Optional second parent/guardian and second emergency contact
- [x] Link to the club policies on Play-Cricket, in an info box in section 6
- [x] Club Welfare Officer contact card, with placeholder details
- [x] Progress indicator ("Step 3 of 6 · Disability") that stays under the header while scrolling
- [x] Styling refresh (green-800 header and footer, 6px gold line, green-700 progress bar)
- [x] Word template committed to the repo
- [x] Submissions saved to the club's own database (Cloudflare D1) instead of being emailed in
- [x] Spam protection: honeypot field, Cloudflare Turnstile, rate limiting, and the answers checked again on the server
- [x] Officials' area: sign-in, review / merge / edit, teams, officials, coach view, fees, downloads, Activity log, Actions and Players pages
- [x] "What you'll need" box (gold, collapsible, closed until opened)
- [x] School-year check removed (the school year is for information only)
