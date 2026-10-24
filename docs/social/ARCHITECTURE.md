# Padre65 Social — architecture and implementation status

Brief: *Padre65 Social — Claude implementation brief*, v1.0, 15 Oct 2026.
Lives at `/social` inside the events.padre65.com Next.js app. Nothing outside
`/social` changed apart from two config additions (see "Changes to the existing
site").

## What the inspection found

| Item | Finding | Consequence |
|---|---|---|
| Framework | Next.js 16.3 (App Router, Turbopack), React 19, TypeScript, Zod. Deployed with `vercel deploy --prod`, not git. | `/social` is ordinary App Router pages and route handlers. |
| **Vercel plan** | The `padre` team is on **Hobby**. | **Vercel's Hobby plan is for personal, non-commercial use.** A brand's guest gallery is commercial use, and so arguably is the existing events site. Nothing has been changed. Pro is a paid upgrade per seat, so it's your call. Hobby also limits cron to once a day, which is why ranking rebuilds and cleanup are triggered by requests or by an admin, not by a timer. |
| **Superclarendon** | **There are no Superclarendon font files or licence anywhere in the Padre65 folders.** The Kiez, pop-up and model-search pages use **Sanchez** (self-hosted, `public/popup/fonts`) as the slab, with "Superclarendon" listed only as a fallback name. | Social does the same: Sanchez for brand headings, Inter for interface text, Cormorant for the one italic brand line. No font files were invented. If a licensed Superclarendon webfont exists, add the `.woff2` to `public/` and it's a one-line change in `app/social/layout.tsx`. |
| Logo | `public/media/padre-wordmark.svg` (the PADRE mark). | Reused as inline SVG in `currentColor`. |
| Palette | `app/globals.css` already defines dark counterparts: `#12100e` near-black, `#f4f1ea` bone, `#d35e5e` oxblood lifted for dark. | Social uses those, with no new brand colours. |
| Existing admin | One shared password, HMAC cookie (`lib/admin-session.ts`). | Not reused. Social admins get individual accounts with password plus TOTP (see below). |
| sharp | Bundled build decodes JPEG, PNG, WebP and AVIF. **It does not decode HEIC** (`sharp.format.heif` is AVIF only). | HEIC needs its own path. See "HEIC". |
| Instagram handle | `@_padre65` (root CLAUDE.md). | For the share CTA in stage 4. |

## Decisions

### Data access: server only (one strategy, not RLS-by-client)

The browser never talks to Supabase. Every read and write goes through a
`/social/api/*` route handler that has already checked the app session and role.
This is locked down three ways, and any one of them on its own would be enough:

1. Tables live in a `social` schema. Supabase's Data API exposes only `public`.
2. Row level security is **on** for every table, with **no** policies.
3. `anon` and `authenticated` are revoked on the schema, its tables and its sequences.

The server connects as the database owner over the Supabase **transaction
pooler**, using `postgres.js` with `prepare: false`. No Supabase client library
and no service-role key ever reach the browser bundle.

### Local development needs no accounts

With no Supabase or R2 variables set, the app runs on:

- **PGlite**, which is real Postgres compiled to WebAssembly and saved in
  `.social-data/pglite`. Migrations and constraints are the same as production.
- **Local file storage** in `.social-data/storage`, served through a signed
  development-only route, `/social/api/dev-media`. On Vercel that route returns 404.

The first request seeds the demo data: 13 fictional guests and 30 photos made
from the event site's own images. The local codes and the local admin password
are written to `.social-data/seed-credentials.txt`. To start from scratch,
delete `.social-data/`.

### Guest codes and sessions

- Codes are 4 random digits from `crypto.randomInt`, with leading zeros kept.
  The verifier is `scrypt(N=2^15, r=8)` over `HMAC(pepper, guestId‖code)`. A code
  only works with the guest it was issued to, and the database alone can't be
  brute-forced without the pepper. Since 24 Oct 2026, by the owner's decision,
  each code is also kept encrypted with `SOCIAL_SECRET_KEY` (`code_sealed`) so
  admins can see it on the Guests screen; sign-in still checks the hash.
- Throttling lives in `social.auth_throttle`. Each attempt is **reserved by
  one atomic upsert before the code is checked**, so parallel serverless
  instances can't race past the limit. The limits:
  - **Per guest:** 5 tries per 15 minutes. Lockouts escalate from 15 to 30 to
    60 to 120 minutes, never longer, and decay after a quiet period.
  - **Per IP:** 40 tries per 15 minutes, which allows for venue Wi-Fi.
  - **Global:** more than 150 failures across all guests in 10 minutes cuts
    the per-guest limit to 3.

  IPs are stored only as keyed hashes.
- Sessions use a random 256-bit cookie token, and only its SHA-256 is stored.
  The cookie is HttpOnly, Secure (in production), `SameSite=Lax`,
  `Path=/social`, and lasts 30 days from login. A session ends on sign-out, on
  expiry, when a guest is suspended, or when their code is reset: the session
  records the code version and stops working when that changes.
- CSRF: every request that changes something needs a same-origin `Origin`
  header and a JSON body.
- The email is shown only in the response to a correct code.
  `email_ack_at` and `email_ack_source` record the confirmation, and
  `email_verified` is held at false by a check constraint.

### Admin authentication

Per-admin accounts (`social.admins`) with a scrypt-hashed, peppered password and
a 12-hour session. Each account starts from a one-time invite link (48 hours)
where the admin chooses their own password; nobody else ever sets or sees it.
`scripts/social-admin-invite.mjs` creates or re-invites an admin, and an admin
can re-invite the other from inside the console API.

**Password only, by the owner's decision on 15 Oct 2026.** This reverses the
brief's preferred "password plus MFA". Any non-empty password is accepted.
What still protects the console: 5 wrong passwords per email per 15 minutes,
then escalating lockouts (which the right password can't bypass), plus the
per-IP limit. The TOTP code (`lib/social/totp.ts`, tested) and its database
columns are kept unused, so a second factor can be switched back on without a
schema change.

### Media

- Object keys come from the server: `originals/<photo-id>.<ext>`,
  `previews/<id>.webp`, `thumbnails/<id>.webp` and `staging/<upload-id>`.
  Original filenames are kept only as metadata.
- Derivatives are made by sharp. EXIF orientation is applied, colour goes to
  sRGB, and **all metadata including GPS is stripped**. The original is stored
  byte-for-byte and may keep its camera metadata. That's what "full quality"
  means, and it's documented as such.
  - **Thumbnail:** 640 px wide WebP. It steps down in quality to stay under
    about 110 KB.
  - **Preview:** 2048 px long edge WebP. It steps down to stay under about
    850 KB.
  - **Measured on the demo set:** thumbnails 12–39 KB and previews 43–155 KB.
    Those are small because the demo sources are already-compressed web
    images. Camera originals will produce larger derivatives. This needs
    re-measuring on the owner's test folder.
- Signed GET URLs are **time-bucketed**: the same URL holds for a 10-minute
  window and stays valid for 10–20 minutes. Browsers can then cache thumbnails
  instead of refetching them on every page. URLs are never logged.
- Downloads go through `/social/api/photos/:id/download`. That route checks the
  session, records an *issued* download, and 302s to a signed URL that carries
  `Content-Disposition: attachment` with the original filename.

### HEIC (decision needed in stage 3)

- **Guest uploads from iPhone:** when an `<input type="file">` accepts only
  `image/jpeg,image/png,image/webp`, iOS Safari converts HEIC to JPEG itself
  before upload. That costs nothing and is reliable. The trade-off is that the
  stored "original" is Apple's JPEG conversion, not the HEIC bytes. The plan is
  to use this and say so on the download label.
- **Admin batches on desktop:** a local preprocessing script will convert HEIC
  before upload and keep the HEIC as the original. The script will use the
  ffmpeg already installed on this PC, or Windows' HEIF extension. This still
  needs testing on real iPhone files.
- **Paid conversion is not needed.** If either path fails on real files, I'll
  come back with options before adopting anything that costs money.

### Hype Index

`lib/social/hype.ts` is the brief's formula exactly: R = 5L+3C+2D+0.1V, E as an
editorial percentile with unranked photos at 50, G on a log scale, α =
0.85·min(1, U/30), and H = (1−α)E + αG. Ties break by editorial rank, then
publication time, then id. The aggregates exclude uploaders, suspended
guests, test accounts and admins. Views don't count towards U.

Rebuilds are lazy. The first gallery request in each 5-minute bucket inserts the
bucket number into a table where it's unique, so exactly one instance rebuilds.
Configuration is append-only in `social.ranking_config`, which keeps its own
history. The gallery takes a **snapshot** of the ordered IDs per guest and tab,
reuses it across pages for up to 6 hours, and drops photos that have since been
withdrawn. A reload starts a fresh snapshot.

### Photos coming soon (17 Oct 2026)

Guests can sign in before the photos are ready. Until an admin presses
**Make photos live** (Admin → Photos), a signed-in guest sees a coming-soon
screen, and the gallery, photo, comment, upload, my-uploads and notification
routes return 403 `photos_not_live` (`lib/social/photos-live.ts`,
`requirePhotoGuest`). A browser that also holds an admin session always gets
the gallery. The switch is the `photos_live` row in `social.settings`
(migration `0006_photos_live.sql` seeds it as false); a missing row also means
"not live". Each change is written to the audit log. The coming-soon wording
in `app/social/_ui/ComingSoon.tsx` is a **COPY NEEDED** placeholder.
`GET /social/api/status` is public and read-only: `{"photosLive": boolean}`,
no-store, any origin. The club page uses it to choose between its own
coming-soon popup and sign-in.

## Changes to the existing site

- `next.config.ts`:
  - When `R2_ACCOUNT_ID` is set, the account's R2 endpoint is added to the CSP
    `img-src` and `connect-src`.
  - `/social` responses get `no-store` and `noindex`.
  - PGlite, sharp and postgres are marked as server-external packages.
- `tsconfig.json`: `allowImportingTsExtensions`, so the unit tests run with
  plain `node --test`.
- `.gitignore`: `.social-data/`.
- New dependencies: `postgres`, `aws4fetch`, `sharp` (already present
  indirectly through Next), and `@electric-sql/pglite`. PGlite only loads when
  no database URL is set, and it refuses to run on Vercel.

## Implementation checklist

Legend: ✅ done and checked · 🟡 built, not yet verified on real devices or
services · ⬜ not started.

### Stage 1: foundations
- ✅ Repo, fonts, routes and plan inspected (findings above)
- ✅ Versioned migration `db/social/migrations/0001_init.sql`: every entity in
  the brief, with foreign keys, unique constraints, indexes, RLS on and no
  policies
- ✅ Migration runner, applied automatically locally and by
  `npm run social:migrate` for Supabase
- ✅ Environment template (`.env.example`, Social block)
- ✅ CSV import template (`docs/social/guest-import-template.csv`)
- ✅ Local demo seed: duplicate first names, identical full names, no-surname,
  accented, missing-email and test-account guests, and 30 photos across 2 pages
- ✅ Owner setup checklist (`docs/social/OWNER-SETUP.md`)

### Stage 2: auth, storage, gallery
- ✅ Name finder: POST only, 2-character minimum, at most 6 results, labels only,
  throttled per IP
- ✅ Code login. Locally tested: wrong code, a lock after 5 tries that the right
  code can't bypass, leading-zero code `0982`, and a bad Origin refused
- ✅ Email confirm, edit or add after the code. Nothing is sent
- ✅ 30-day server sessions, sign-out, `Path=/social` HttpOnly cookie
- ✅ Display labels (Alex Bro / Alex Bry, identical names flagged), with unit tests
- ✅ Gallery: Your photos (admin person tags only) and All photos, 24 per page,
  numbered pages, snapshot ordering (30 unique photos across 2 pages verified),
  return to the same position
- ✅ Detail: preview, previous and next across page boundaries, arrow keys,
  focus moved for screen readers, Show tags overlay plus a text list, and a
  download labelled with the real size and type
- ✅ Likes: idempotent set (double POST leaves 1 like), counts match between
  grid and detail
- ✅ Comments: plain text, @mentions bound to IDs (keyboard and mouse), retry-safe
  via request ID (double POST makes 1 comment), delete own, paginated by 30
- ✅ Qualified views (3 s visible, first only) and issued-download records
- ✅ Profile request: reference number, awaiting-approval state, same answer
  whether or not the email is known
- ✅ Loader (an arc that draws and retracts, static with reduced motion);
  per-thumbnail placeholders and retry
- ✅ Private media through signed URLs. Unauthenticated gallery and download
  return 401, and a tampered media signature returns 403
- ✅ R2: both buckets created by the owner and checked with their own keys
  (upload, signed read, unsigned read refused, CORS, each key confined to its
  own bucket)
- ✅ Supabase: one **production** project, by the owner's decision on 15 Oct.
  This reverses the brief's separate test project, so test rows are flagged
  and cleared before launch. Region eu-west-1 (Ireland). Migrations 0001–0002
  applied; RLS on everywhere, no policies, no API-role grants (verified)
- ✅ Deployed to events.padre65.com/social on 15 Oct. Kiez, pop-up and
  model-search pages verified byte-identical before and after
- ⬜ Function region: Social routes declare `preferredRegion = "dub1"`, but on
  the Hobby plan Vercel runs every function in one project-wide region
  (currently Washington, `iad1`), so each database query crosses the Atlantic.
  Fix: set the project's function region to Dublin, which also moves the
  event APIs (left until after the 17 Oct event), or move to Pro
- ✅ **2b, admin sign-in:** invite link (48 h, single use, token removed from
  the address bar), then the admin's own password, then a 12-hour session.
  Password only, at the owner's request (see "Admin authentication")

### Stage 3
- ✅ Guests: list, search, filters. CSV import with column mapping and a
  per-row preview (new / same guest_id / same email / same name / error);
  each row's choice is explicit and the commit is re-checked on the server.
  Blank cells never erase data, confirmed emails are never overwritten, and
  imports never touch codes. Export in the template's shape, with guest_id
- ✅ Codes: create for guests who have none, or reset (signs them out and
  clears any lockout). Shown once, downloaded as CSV with leading zeros kept;
  the audit log records counts only
- ✅ Suspend / reactivate, sign out everywhere, clear lockout, edit names,
  email and label override (labels are checked and can never be an email)
- ✅ Requests: possible duplicates shown, approve as new or link to an
  existing guest, reject, admin notes, code shown once
- ✅ Upload (admins): browser → signed PUT straight to private R2 (3 at a
  time, progress, cancel, retry; same file asked twice returns the same job)
  → server checks arrival and size, sniffs the real type, builds derivatives,
  deletes the staged copy; atomic job claim so a double click can't process
  twice; failures keep a reason and retry. Lands as a draft. HEIC decoded with
  libheif (WASM, pinned 1.19.8); wide-gamut colour is not carried into
  previews. Tested on production R2 with JPEG and HEIC (then removed)
- ✅ Photos: drafts / published / problems, running order, bulk publish,
  unpublish, delete (removes every stored copy), abandoned-upload cleanup,
  storage used vs. the 8 GB app quota (`SOCIAL_STORAGE_QUOTA_GB`)
- ✅ Tagging: click to place person or product tags (stored as fractions of
  the photo); re-tagging a person moves the tag; publish needs a tag or an
  explicit "No people or products to tag"; published photos get the next
  running-order number
- ✅ Products: name + padre65.com link, available/hidden
- ⬜ Guest uploads with approval, notifications, reports, Hype admin view,
  analytics, settings
- ⬜ Local batch importer (folder → drafts) — not needed while the web upload works
- ⬜ Admin tagging editor (positioned person and product tags)
- ⬜ Uploads: signed direct-to-R2 PUT, bounded concurrency, progress, cancel,
  retry, idempotent finalise, re-validation, server-side derivatives with a
  job record, quotas, My uploads states, withdraw
- ⬜ Official batch import script (local preprocessing plus manifest), HEIC paths
- ⬜ Notifications: fan-out, grouping, dedupe, inbox, unread badge, modest polling
- ⬜ Reports: photo, comment and tag, with an admin queue. Admin comment removal
- ⬜ Hype admin view: E, R, G, α and H breakdown, preview, recalculate, config
  editing, CSV export
- ⬜ Staged or orphan object cleanup, and photo deletion that removes every derivative

### Stage 4
- ⬜ Device sharing (Web Share with files, then a fallback of download, copy the
  caption with @_padre65, and instructions)
- ⬜ iOS Safari and Android Chrome testing on real devices
- ⬜ Performance measurements (LCP, CLS, INP on mobile; preview at 10 Mbps)
- ⬜ Re-verify the R2, Supabase and Vercel free-tier limits on the day.
  **Not re-checked in this stage**; the brief's 15 Oct figures were taken as given
- ⬜ Security pass, backup and restore, admin guide

## Known limitations so far

- Notification, upload, share and admin controls are **not shown** to guests
  yet. They haven't been faked; they'll appear when they work.
- Interface text: the functional labels ("Find your name", "Enter your code",
  error messages and so on) are new interface microcopy, not brand copy. The
  brief supplied the key strings ("Is this your email?", "Your photos", "All
  photos", "Use @ to mention someone"). Please read the screens once to
  approve the rest.
- The name finder has to show a little: first names plus a surname prefix for
  anyone who shares a first name. That's inherent to the design in the brief.
- Signed URLs work for anyone who holds them until they expire (20 minutes at
  most). A downloaded copy can't be revoked.
- Supabase Free projects pause after a period with no activity. This needs a
  documented wake-up step, or a weekly ping, before launch.
