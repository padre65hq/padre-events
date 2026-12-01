# STATUS — event-rsvp
Brand: Padre65
Branch: events-popups
Phase: Live (events site, photos app, pop-up staff app)
Updated: 2026-12-01

## Goal
events.padre65.com and club.padre65.com: Kiez page, pop-up and model search pages, Padre65 Social photos (/event), and the pop-up staff tool (/staff). Details in CLAUDE.md.

## Done
- Pop-up staff tool built (17 Nov 2026): enquiries + follow-ups, Shopify stock/box lookup, front/back-of-house requests, demo mode. All 12 acceptance checks pass locally on demo data; production build passes. Guide: docs/popup-staff/SETUP.md
- Staff tool redesigned (20 Nov 2026): no PIN (one-time device link instead), one view with Stock / Customer Details / Requests, Padre wordmark, Superclarendon with Sanchez fallback, open-request alert
- Staff tool connected to Padre65's Shopify (20 Nov 2026), locally: Dev Dashboard app with read_products/read_inventory/read_locations only; store 2401d1-3.myshopify.com; location "Shop location"; 38 active products, 147 sizes sync in under 2 s. Grouped by Shopify category, then style › colour
- Customer Details → Shopify customers (20 Nov 2026): app scope write_customers granted; tested on Padre65's store: one customer created (not subscribed, tag Pop-up, details in notes), second visit appended to the same customer. Test customer "Pop-up Test" deleted afterwards. A local-only test row "Local Test" is still marked failed in the local DB; don't run the local cron against it
- Staff app LIVE at events.padre65.com/staff (20 Nov 2026): Supabase restored after being paused (also fixed the photos app), staff tables created, deployed, location "Shop location", first sync 38 products / 134 sizes, pg_cron job 'popup-stock-refresh' every minute (key in Supabase Vault) confirmed 200. Phone setup link is STAFF_PHONE_SETUP_LINK in ../../social-keys.env

- Staff app opened up (20 Nov 2026, evening): normal link works with no setup for Stock / Customer Details / Requests; per-connection caps on sends (tested: 60 requests then 429); Setup and customer CSV still need the phone setup link. Deployed and checked live

- Staff app password + Does Not Fit button (20 Nov 2026, late): whole app behind STAFF_PASSWORD (once per phone); black Does Not Fit button presets the form. Deployed; checked live (locked without, 401 on wrong, works with right)

- Tiles (20 Nov 2026, late): Stock and Customer Details choose by picture tiles; Customer Details goes Type > Product > Size, and the size is saved and sent to the Shopify note. Tested locally (size, no size, wrong size refused), deployed

- Fixed (20 Nov 2026, late): live product pages crashed because the live database had size options saved as text (the Postgres driver double-encoded the JSON); repaired 134 sizes / 38 products, saving now casts ::text::jsonb (proven on the live driver), reading tolerates old rows, and a signed-out phone now goes to the password screen instead of a removed page. Deployed

- Always live (22 Nov 2026): Pop-up active left on, so stock refreshes every minute continuously; products/prices/photos refresh hourly in the same run. Verified live (16:11, 16:13, 16:14)

- Grouping fixed (24 Nov 2026): products grouped by the shop's type collections (T Shirts 12, Caps 7, Foulards 6, Outerwear 6, Tracksuits 4, Jeans 3); nothing under Other. Live re-synced and verified

## In progress
- December pop-up RSVP page /darblay (1 Dec 2026): public/darblay/ + app/api/darblay + lib/darblay.ts. Rows to the pop-up sheet Signups tab (Source "darblay"), one row per email; unticked opt-in; "See you there" thank-you with Add to Calendar (.ics) and Google Calendar, which mark "Added to calendar". Each RSVP becomes a Shopify customer tagged "D'Arblay pop-up RSVP" after the reply is sent (no duplicates; subscribed only if ticked); column J says Sent/Failed and the minute cron retries. Tested locally (sheet stub, Shopify off) + unit tests (npm-free: node --test lib/darblay-shopify.test.ts) + GraphQL checked against the real store with dummy IDs. Not committed or deployed: waiting for Daniel's approval. Delete .env.development.local (stub settings) before deploying. After deploy, set the RSVP href in the email's build5.py and rebuild

## Next
- Before the next pop-up: set up boxes at /staff/setup and map products; switch Pop-up active on for the day
- Supabase free projects pause after ~a week idle: the minute timer now keeps it awake, but if it stops, both apps go down
- Commit the staff tool (currently uncommitted files in app/staff, lib/popup-staff, db/popup-staff, docs/popup-staff)

## Blockers / open decisions
- .env.local holds the Shopify keys for local runs (git-ignored, in .vercelignore)
- Superclarendon: no licensed webfont file, so iPhones show the Sanchez fallback — needs a .woff2 if it must match exactly
- "Thank you / Your details have been saved" on the customer form is new wording — Daniel to confirm or supply published copy
- Claude's Shopify connector still points at Italian Bear Chocolate (the staff app uses its own keys, so this no longer blocks it)
- Vercel team on Hobby (non-commercial terms) — raised, not changed
