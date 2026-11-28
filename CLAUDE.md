# Padre events — events.padre65.com

Next.js app. Brand-wide rules live in `../CLAUDE.md` and load automatically.

Serves a front page listing what's on (since 28 Nov 2026), the Padre65 × Kiez page
at /kiez, the archived pop-up page, the model search competition page, the staff app,
the club page and photos app on club.padre65.com, and the APIs behind them.

Lives in padre65hq (public repo, so Vercel's free plan can deploy it): never commit
keys, passwords or guest data. Local copy: `C:\Claude Apps\Padre65\hq\padre-events`
(the old `events-popups\event-rsvp` address is a shortcut). HQ's auto-sync only fetches
this repo, never auto-commits it.

## Site index — events.padre65.com/site-index (/index forwards there)

Every address on both domains, shown in full with its domain, split per domain into Pages
(subpages fold under their first part, e.g. /event/...) and Redirects (both ends shown). A switch per address: hide (answers "not found"),
forward somewhere else, or give it a new address (the old one forwards). Same password
as /admin. Search box and filters.

- The list is built from the code before every `next dev`/`next build`
  (`scripts/site-index-build.mjs` -> `lib/site-index/routes.generated.json`), so new
  pages appear on their next deploy.
- Settings: `site.route_settings` in the shared database (`lib/site-index/store.ts`,
  migrations in `db/site/migrations/`, `npm run site:migrate` for Supabase). Applied by
  `proxy.ts` on every request, cached 20 seconds; if the database is unreachable the
  site behaves as if nothing were set.
- Addresses that don't exist go to their domain's front page (not "not found"); on
  club.padre65.com an address that exists on events forwards there. Hidden pages also go
  to the front page; hidden data routes answer 404. Decided in `lib/site-index/rules.ts`
  from the generated list, so it is always up to date.
- The bare /event and /social redirects (photos app moved to the club) are settings since
  28 Nov, so they can be removed; deeper /event/... links still redirect in next.config.ts.
- `/index`, `/site-index`, `/admin`, `/admin/login` and the index's own API can't be hidden or moved.
- The front page (`app/page.tsx`) lists events-domain pages that are switched on. Its only
  words are the pages' own titles: no new copy.
- 28 Nov clean-up, switched off (not deleted): Kiez door list + its API, club design
  variants (both domains), example guest CSV; /club forwards to club.padre65.com.

```
public/kiez/                Padre65 × Kiez (17 Oct 2026) — served at /kiez
app/api/kiez/               Kiez RSVP endpoint (+ calendar/, photo-drop/)
lib/kiez-sheets.ts          Kiez tabs in the Kiez spreadsheet
app/admin/KiezDashboard.tsx /admin lands on Kiez
app/api/popup/              pop-up signup endpoint
app/api/model-search/       model search signup endpoint
app/api/model-search/calendar/
app/admin/PopupDashboard.tsx
public/popup/               the pop-up page + its fonts, images, media
public/model-search/        the model search page + its fonts and images
lib/popup-types.ts
```

## Padre65 Social — club.padre65.com/event (was /social)

Private photo gallery for invited guests (brief: Padre65 Social v1.0, 15 Oct
2026). Read `docs/social/ARCHITECTURE.md` first: decisions, implementation
checklist, known limitations. Owner steps: `docs/social/OWNER-SETUP.md`.

- Code: `app/event/` (pages, `_ui/`, `api/`), `lib/social/`, migrations in
  `db/social/migrations/`. Not "Kiez" anywhere in its name or copy.
- Browser never touches the database: route handlers check the session, then
  query the `social` schema (RLS on, no policies, API roles revoked).
- Locally, with no Supabase/R2 variables, it runs on PGlite + disk in
  `.social-data/` with fictional demo guests; codes in
  `.social-data/seed-credentials.txt`. Delete the folder to reseed.
- `.vercelignore` keeps `.social-data` out of `vercel deploy` uploads (the CLI
  ignores `.gitignore`). Owner keys go in `../social-keys.env`, outside this
  folder, never in chat.
- Tests: `npm run social:test`. Schema to Supabase: `npm run social:migrate`.
- Vercel team is on Hobby (non-commercial terms) — raised with Daniel, not changed.

## Pop-up staff tool — events.padre65.com/staff

Phone app for the pop-up (redesigned 20 Nov 2026): one shared view with three
buttons — Stock (category → product → sizes, box dots, Request), Customer
Details (simple form) and Requests (open-request alert on every screen).
One shared password (`STAFF_PASSWORD`, in the keys file and Vercel), entered once
per phone, unlocks everything including `/staff/setup` and the customer CSV
(Daniel, 20 Nov 2026). The old `/staff/unlock#<STAFF_DEVICE_KEY>` link still works.
Per-connection caps on sends. Product pages have Register Customer Interest (red)
and Does Not Fit (ink), which presets the form. Read `docs/popup-staff/SETUP.md`.

- Code: `app/staff/` (pages, `_ui/`, `api/`), `lib/popup-staff/`, migrations in
  `db/popup-staff/migrations/` applied to two schemas, `staff` (live) and
  `staff_demo` (demo). Shares Social's database connection and secrets.
- Shopify: products read-only, customers write (Admin API 2026-10). Phones read
  the app's cache. Supabase pg_cron hits `/staff/api/cron` every minute; with
  "Pop-up active" left on (since 22 Nov 2026) stock refreshes every minute and
  products/prices every hour, continuously.
- Tests: `npm run staff:test`. Schema: `npm run staff:migrate`.

## Padre65 Club — club.padre65.com

**club.padre65.com** (`public/club/index.html`) is the version built as /v2 (live as the front
page since 28 Nov 2026; /v2 redirects to /). The first page is archived at /v1
(`public/club/v1/index.html`), hidden in the site index. Larger header links with icons; Sign in turns the card over (the same flip as "Coming soon") to a sign-in side that uses
the photos app's own sign-in (find your name, four-digit code: `/event/api/auth/lookup`,
`/event/api/auth/login`), and the pill then shows the guest's name; Join the Club (red
underlined text) turns the card to a Join side (name, email, Instagram optional, Request) that posts to
`/event/api/requests`, so requests land in the photos admin; Event photos is a small box
without a picture; no address. Wording is published copy or Daniel's own.
Every club request (Join the Club, source `club`; Request a profile in the photos app,
source `photos`) is saved in `social.profile_requests` (approve it at
club.padre65.com/event/admin/requests) and also sent to Shopify as a customer tagged
**Club request** (`lib/social/request-shopify.ts`): no marketing consent; an existing
customer with the same email gets the tag and a note, never a duplicate. The staff app's
minute timer (`/staff/api/cron`) retries anything Shopify couldn't take.

**Sign-in is closed for now (Daniel, 28 Nov):** `SIGN_IN_OPEN = false` in the v2 script. The front
pill says **Request** and opens the request form; no Join the Club link; nobody is shown as signed
in; set-code links are ignored. Flip the switch (and the pill label) to open sign-in.

**Member sign-in on v2 (28 Nov 2026):** email + a 4-6 digit code the member chooses, no
name search (`lib/social/member-code.ts`, `/event/api/auth/member`, `.../member/set`,
`.../member/link`). Codes needn't be unique: each is checked only against guests with
that email; wrong email and wrong code give the same answer; same attempt limits as the
four-digit codes. A member sets their code from a one-time link (7 days): the photos
admin's **Code link** button on a guest copies one to send them (needs an email on the
guest). "Forgot your code?" emails a link only once mail is switched on (Graph keys
MAIL_GRAPH_TENANT_ID / _CLIENT_ID / _CLIENT_SECRET in Vercel, `lib/social/mail.ts`;
the email wording is a placeholder for Daniel to confirm); until then it shows "Lost
your code? Email info@padre65.com". The photos app's own /event sign-in is unchanged.

`public/club/index.html` — one static page, built from board 17 ("Night
Card") of the Club design canvas. Same deployment as events: a host rule in
`next.config.ts` serves it at the root of club.padre65.com, and every other
path on that host redirects to events.padre65.com. Its fonts and images live
in `public/club/` (it cannot borrow `/popup/…`, which that redirect sends
cross-origin). Only on club.padre65.com since 28 Nov: events.padre65.com/club redirects there (a site-index setting). Its Event photos
button asks `/event/api/status`: until an admin switches photos live it turns
the card over to "Coming soon" (back-of-card wording is Daniel's), after that it
goes to /event. No admin link on the page — /event and /event/admin are reached
by direct link. The full word list is set small (8px, 7px on phones) at Daniel's
request. Everything else on it is published copy.

**The photos app (Padre65 Social) lives at club.padre65.com/event** — code in
`app/event/` since 17 Oct 2026 (it was `app/social/` at /social).
events.padre65.com/social and /event redirect there, so cookies (Path=/event)
and the origin check only ever see the club host. Locally it is
localhost:3000/event.

## The Kiez page

`public/kiez/index.html` — same pattern as model search: one file, `CONFIG` at
the top of the script. Everything still unconfirmed lives there and renders
nothing until filled: `event.end` (null → start-only calendar entry),
`phase.cutoff` (null → never flips to the after-the-night layout on its own),
`audio.src` (empty → music module hidden), `faq[].a` (empty → question
omitted), `photos.published/url`.

Rows go to Kiez's own spreadsheet (`GOOGLE_KIEZ_SHEET_ID`, set in Vercel
since 4 Oct; it falls back to the pop-up's sheet if unset — the first test
rows are there), tabs "Kiez RSVPs" and "Kiez photo drop", each row stamped
`padre65-kiez-2026-10-17`. Visiting with `?test=kiez` writes to the
"(test)" twins of those tabs instead, which the admin never counts — use that
for any test against production. Duplicates (same request ID, same email in
any case, same mobile by its last nine digits) return the existing row.

**/kiez is the Instagram waitlist version of the same file.** A script in
the head sets `data-list="instagram"` when the path is `/kiez`: the buttons
and confirmation swap to waitlist wording (`.t-rsvp` / `.t-wl` spans), the
share link becomes /kiez, and signups post `list: "instagram"`, which writes
to the sheet's **"Instagram"** tab (and "Instagram (test)"). Admin shows it
as "Kiez waitlist". One file, so design changes reach both versions.

Vercel does not release sensitive env values to `vercel env pull`, so local
runs cannot reach the real sheet. Point `GOOGLE_SHEETS_API_URL` and
`GOOGLE_TOKEN_URL` at a local stub instead, and delete that `.env.local`
before any deploy.

Deploys are by `vercel deploy --prod` from this folder, not by git push.

## The model search page

`public/model-search/index.html` — one self-contained file, all CSS and JS
inline, with a `CONFIG` object at the top of the `<script>` holding dates,
hours, address, image paths and links. The markup is written from it at
runtime, so a date exists in one place only.

It resolves three things against this origin, which is why it cannot be lifted
elsewhere without work:

- `/popup/fonts/…` — Sanchez and Cormorant Garamond, shared with the pop-up
  page rather than duplicated
- `/popup/images/collection-0*.jpg` — the pop-up's own six frames
- `/api/model-search` — the form posts same-origin, so no CORS

There is an older copy of this page archived at
`../website/model-search/` (152,386 bytes, 19 Sept 17:25). **This folder holds
the newer one** (154,483 bytes, 18:30). This is the source of truth.

## Before it goes behind paid traffic

- **`CONFIG.rsvp.mode`** — in `"preview"` the flow runs end to end but
  **every registration is thrown away**. Never run paid traffic at it in
  preview.
- **The newsletter is opt-in.** Registering is not consent to be marketed at.
  The payload carries `newsletter: true|false`. Import only those who ticked.
- **Five `[CHECK]` markers in CONFIG** — public promises only Padre can
  confirm: Sunday's hours, the 18+ minimum, **what the prize covers** (flights
  and accommodation, or not — the single biggest reason someone decides the
  trip is real), when the winner is announced, and the promoter's registered
  name and address.

## Open Graph

Absolute URLs are hard-coded in the head, because a link scraper has no page to
resolve a relative path against. Every `https://events.padre65.com` has to
change if the page moves. The OG image is 1200×630 — the poster cropped to
landscape, because the poster is 4:5 and platforms would crop the type off.

The page is deliberately indexable; the pop-up page is `noindex, nofollow`.
