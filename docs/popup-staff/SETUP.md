# Pop-up staff tool — events.padre65.com/staff

An internal phone tool for pop-up staff. It covers customer-interest capture
and follow-ups, stock lookup with box locations, and item requests between the
front and back of house. It is not a CRM, a till or a stock system: Shopify
stays the source of truth, and nothing here ever writes to Shopify.

## Architecture (short)

| Piece | Choice | Why |
|---|---|---|
| App | Part of this Next.js 16 app, at `/staff` (`app/staff/`, `lib/popup-staff/`) | Same deploy and conventions as Padre65 Social; no new service |
| Database | Same Supabase Postgres as Social, in its own schemas: `staff` (live) and `staff_demo` (demo) | Persistent and shared across devices. Demo and live records can't mix because every query takes its schema from the session |
| Lock-down | RLS on, no policies, `anon`/`authenticated` revoked; the browser never talks to the database | Same as Social |
| Device access | No sign-in screen. Each phone is set up once by opening the private link `events.padre65.com/staff/unlock#<STAFF_DEVICE_KEY>`, which leaves a year-long cookie (`Path=/staff`, HttpOnly) for one shared "Pop-up team" identity. Without it every endpoint returns 401 | Daniel asked for no PIN (20 Nov). The link keeps customer details private without any typing; the key sits after `#`, so it never reaches server logs |
| Shopify | GraphQL Admin API **2026-10**, from the server only. Read-only scopes: `read_products`, `read_inventory`, `read_locations` | — |
| Stock cache | `products` / `variants` / `stock` tables. Phones read only these | Phones never call Shopify |
| Scheduler | Supabase **pg_cron + pg_net** calls `/staff/api/cron` once a minute | Vercel Hobby cron is daily only |
| Overlap guard | A lease on the settings row (one atomic `UPDATE … RETURNING`). Scheduler, "Refresh now" and the read-path fallback all go through it | At most one sync at a time, across all instances |
| Shared queue | Phones poll the app's own API every 4 s (paused when the screen is hidden) | Cheap, dependable, and needs no websocket service |

**Stock sync.** Every minute while *Pop-up active* is on, one paged query reads
`location.inventoryLevels → quantities(names: ["available"])` for the chosen
location only. The catalogue (products, variants, images, inventory item IDs)
is fetched only during setup, when the location changes, and on "Sync products
+ stock". Pages hold 100 items. HTTP 429 and `THROTTLED` errors wait for the
cost bucket to refill; 5xx and network errors back off at 1, 2, 4 and 8 seconds.
If a refresh fails, the last good figures stay and every screen shows a stale
warning.

The stock states are kept separate, never folded into zero:

- **N here:** the available quantity at the pop-up location.
- **Not stocked at pop-up:** the location has no inventory level for this item.
- **Not tracked:** Shopify doesn't count inventory for this item.
- **Stock unknown:** no figures have been fetched for this location yet.

Changing the location deletes the cached figures, so stock from another
location is never shown as the pop-up's.

**Fallback trigger.** When a phone loads stock and the minute refresh is
overdue, the server runs the same lease-guarded refresh after it has replied.
This is the same sync with the same lease, not a second sync system. It keeps
stock moving if pg_cron is late.

**POS shortcut: not built.** Shopify documents deep links only from inside
POS UI extensions and into the admin's POS editor. There is no supported way
to open the POS app from a browser page. Per the brief, the button is left
out: staff switch to Shopify POS themselves. Setup says so.

## Grouping by the shop's collections (24 Nov 2026)

Stock and Customer Details group products by the shop's own **type
collections** (`groupOf` in `lib/popup-staff/shopify.ts`). These are the
same groups as the website: T Shirts 12, Caps 7, Foulards 6, Outerwear 6,
Tracksuits 4 and Jeans 3, covering all 38 active products, with none left
under Other.

- **Skipped collections:** All Products, Homepage, empty ones, and seasons
  ("Spring '26").
- **Fallback:** Shopify's category is used only for a product in no type
  collection.
- **Why:** Shopify's category had three tees uncategorised, and named the
  tracksuits "Loungewear Bottoms".
- **Changes from before:** Hoodies and Jackets are now one group,
  **Outerwear**, matching the collection.
- **New products:** add a product to the right collection in Shopify, and
  the hourly sync places it.

## Always live (22 Nov 2026)

At Daniel's request the app is now continuously live, not just on pop-up
days:
- **Pop-up active is left on**, so stock refreshes from Shopify every
  minute, all the time.
- **Products, prices and photos refresh once an hour** in the same minute
  run (`refreshIfDue` in `lib/popup-staff/sync.ts`), so new products appear
  without anyone pressing "Sync products + stock". After a failure it waits
  15 minutes before trying again.
- **To pause it**, turn Pop-up active off in Setup.
- **Load on Shopify:** about one small read a minute, plus one larger read
  an hour.
- **Load on Vercel:** about 43,000 calls a month, the same number as before
  (the timer already ran every minute).

Verified live: the first run synced products and stock at 16:11 (all 134
sizes, with options stored correctly), then stock refreshed again at 16:13
and 16:14.

## Tiles (20 Nov 2026, late)

- **Stock** chooses with picture tiles: Type, then Product (or style), then
  Colour where a style has several. Each tile shows a product shot, the name
  and the price. The sizes page stays as rows, with stock and Request.
- **Customer Details** picks the item the same way: Type tiles, Product
  tiles, then **Size** tiles plus "Not sure". The size is saved
  (`variant_id` / `variant_title`) and appears in the Shopify note as
  "Size: …". From a product page (either button) it opens straight on the
  sizes, with "Change" to go back.
- The shared code is in `app/staff/_ui/tiles.tsx`.

## Access: password (latest, 20 Nov 2026)

The whole app now sits behind one password (`STAFF_PASSWORD`; Daniel chose
it, and it's stored in the keys file and in Vercel, not in code). Each phone
enters it once and stays signed in for a year. Wrong guesses are capped at 8
per connection per 15 minutes, and 60 across everyone. Once signed in, Setup
and the customer download work too. The private setup link still works as
an alternative. The per-connection caps on sends stay.

Product pages have two buttons: **Register Customer Interest** (red) and
**Does Not Fit** (ink), which opens Customer Details preset to "Did not fit"
with the item chosen.

## Access (earlier the same day, superseded)

Daniel asked for the normal link to just work. **Stock, Customer Details and
Requests are open to anyone with events.padre65.com/staff**: no device setup.
To stop a bot pushing fake customers into Shopify through the open form, each
connection is capped (every 10 minutes): 20 customer forms, 60 requests and
120 request actions. Staff never get near these limits.

Still locked behind the one-time device link (`STAFF_PHONE_SETUP_LINK` in the
keys file): `/staff/setup` (boxes, location, Pop-up active) and the customer
CSV download, because one changes the shop's setup and the other is customer
personal data.

## Screens (redesigned 20 Nov 2026)

One view for everyone. The PADRE wordmark sits at the top of every screen and
goes back to the start, and every screen except the start has "‹ Home".

- **Start:** three buttons — Stock, Customer Details and Requests. Requests
  shows a red count of open requests.
- **Stock:** category → product → sizes. The category is Shopify's product
  type. The product page shows a small image, the name and the price. Each
  size shows its stock at the pop-up and has a **Request** button. The
  product's box dot sits top right; if the sizes are in different boxes,
  each size shows its own dot. **Register Customer Interest** opens Customer
  Details with this item selected.
- **Customer Details:** in this order:
  - Reason: Interested in item (the default), Did not fit, or General;
  - Item, chosen from a list grouped by category, preselected when you
    arrive from a product, and hidden for General;
  - First Name, Last Name, Email, Number and Instagram;
  - a large Notes box, then Submit.

  Nothing on screen lists saved customers, because customers may be holding
  the phone. They are downloaded as a CSV from Setup.
- **Requests:** open requests with the product, the size, the box dot and
  how long ago it was asked for. **Done** closes it; **Remove** cancels it.
- **Open-request alert:** every screen checks every 5 seconds. While any
  request is open, a red pill such as "2 requests" shows at the top right.
  When a new request arrives the pill pulses, the phone vibrates where the
  browser allows it, and the tab title shows the count.
- **Setup:** reached by direct link only (`/staff/setup`), with nothing on
  screen pointing to it. It has the Pop-up active switch, the Shopify
  location, Refresh now, sync status, boxes and box mapping, the customer
  CSV download, and the demo controls.

Removed on 20 Nov at Daniel's request:
- the personal codes and the sign-in screen;
- separate front-of-house, back-of-house and manager views;
- the follow-up queue;
- variant, desired size, follow-up permission and due date on the customer
  form;
- request claiming.

The database still has the follow-up columns: due dates and the next action
are filled automatically, but nothing on screen uses them yet.

## Customer details go to Shopify (20 Nov 2026)

At Daniel's request, each Customer Details submission also becomes a Shopify
customer. This reverses the original brief's "don't create Shopify
customers". Code: `lib/popup-staff/customers.ts`.

- **Native Shopify fields:** first name, last name, email, phone (UK numbers
  turned into +44…), and the tag **Pop-up**.
- **Everything else goes into the customer's note:**
  - a line "Pop-up enquiry · date, time";
  - the reason and the item;
  - Instagram;
  - the staff notes;
  - any email or number Shopify won't accept.
- **Existing customers:** if the email (then the phone) already belongs to a
  customer, the block is **appended** to that customer's note and the tag
  added. Names are filled only if blank. No duplicate is created.
- **Marketing:** no consent is ever set, so nobody is subscribed.
- **Order of events:** the app saves first, then sends to Shopify after
  replying. A failed send is retried by the minute timer (`/staff/api/cron`),
  backing off up to 12 tries. The CSV download shows each row's Shopify
  result.
- **Sample data** is never sent.
- **Shopify access needed:** scopes `read_customers` and `write_customers`,
  plus Name, Email and Phone switched on under *Protected customer data* in
  the Dev Dashboard. Custom apps switch this on themselves, with no Shopify
  review.

## Assumptions

- **Staff and enquiries.** Staff see and edit only the enquiries they took.
  Managers see all of them and handle follow-up, export and deletion.
- **Follow-up permission.** It starts as "not recorded" and is never
  preselected. It covers only this enquiry and isn't consent to marketing.
- **Due dates.** These are London calendar dates. "Next day" is calendar
  arithmetic on the London date, so it is correct across clock changes (tested
  in `lib/popup-staff/london.test.ts`).
- **Concurrent edits.** Each edit sends the version it loaded. If someone else
  saved in between, the edit is refused with "reload", not silently
  overwritten.
- **Colour as a separate product.** Where colour is a separate product, it is
  simply another product to search for. No catalogue restructuring is needed.
- **Box mapping.** Boxes are mapped by variant ID. A variant removed from
  Shopify keeps its mapping until it is reassigned.
- **Fonts.** Headings use Sanchez, the slab the event pages use as their
  Superclarendon stand-in; there is no licensed Superclarendon file. Interface
  text uses Inter.

## Connect Shopify (Daniel)

1. Go to **dev.shopify.com** (Dev Dashboard) → **Apps** → **Create app**.
   Name it "Pop-up staff tool".
2. Under **Versions**, set the access scopes to exactly `read_products`,
   `read_inventory` and `read_locations`, then **Release**.
3. **Install** it on the Padre65 store. The store must be in the same Dev
   Dashboard organisation.
4. Copy the **Client ID** and **Client secret** into `../social-keys.env`,
   never into chat:
   `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET`,
   `SHOPIFY_STORE_DOMAIN=<the store's>.myshopify.com`
5. Claude pushes them to Vercel and runs the rest.

## Deploy and scheduler (Claude can run all of this from the keys file)

1. **Variables.** Add these to Vercel (Production):
   - the three `SHOPIFY_*` values;
   - `STAFF_CRON_SECRET`: 32 random bytes in hex;
   - `STAFF_DEVICE_KEY`: 32 random bytes in hex. This is the device setup key.
2. **Schema.** Run `SOCIAL_MIGRATE_URL=… npm run staff:migrate`. It creates
   `staff` and `staff_demo`.
3. **Deploy.** Run `vercel deploy --prod`.
4. **Devices.** On each pop-up phone or tablet, open
   `https://events.padre65.com/staff/unlock#<STAFF_DEVICE_KEY>` once. To lock
   every device out, change the key and redeploy, then revoke the old sessions.
5. **Location and catalogue.** Go to Setup → **Choose Shopify location**, pick
   the pop-up's location, then press **Sync products + stock**.
6. **Scheduler.** Run this in the Supabase SQL editor once. The first
   statement stores the secret in Vault, so it is never written into the job:

   ```sql
   create extension if not exists pg_cron;
   create extension if not exists pg_net;
   select vault.create_secret('<STAFF_CRON_SECRET value>', 'staff_cron_secret');
   select cron.schedule('popup-stock-refresh', '* * * * *', $$
     select net.http_post(
       url := 'https://events.padre65.com/staff/api/cron',
       headers := jsonb_build_object('Authorization', 'Bearer ' ||
         (select decrypted_secret from vault.decrypted_secrets where name = 'staff_cron_secret')),
       body := '{}'::jsonb,
       timeout_milliseconds := 55000
     );
   $$);
   ```

   To check it: `select * from cron.job_run_details order by start_time desc limit 5;`
   To stop it: `select cron.unschedule('popup-stock-refresh');`
7. **Boxes.** In Setup, add the boxes and map products to them.
8. **On the day.** Turn **Pop-up active** on: stock refreshes immediately,
   then every minute. Turn it off afterwards.

**Costs and restrictions.**

- **Supabase free plan.** pg_cron and pg_net are included.
- **Vercel Hobby.** One small function call a minute is about 43,000 a month,
  well inside the free allowance. When pop-up mode is off, each call returns
  straight away.
- **No new paid services.** The Hobby plan's non-commercial terms were raised
  earlier for Social and apply here too. That is unchanged.
- **Function region.** Functions run in `dub1`, next to the database.

## Demo mode

Until Shopify is connected, the app shows sample data: fictional "Sample …"
products in six categories, six boxes and two waiting requests. All of it is
kept in the `staff_demo` schema, and a dark "Sample data — not live stock"
bar runs across the top. Once Shopify credentials are set, the app switches to
live data on its own. Set `STAFF_SPACE=demo` or `STAFF_SPACE=live` to force
one or the other.

## Verification of the redesign (20 Nov 2026)

Checked at 375 px:
- Stock: category → product → sizes.
- A size's Request reaches Requests, and the alert count goes up.
- Register Customer Interest preselects the item; "Did not fit" keeps it.
- Submit saves and shows a confirmation.
- Done closes a request.

Checked in production mode: with no device cookie, the stock, requests and
customer endpoints and the CSV download all return 401, and the page says the
device isn't set up. A wrong setup key is refused.

The production build passes and the date tests pass 5/5.

## Verification of the first version (17 Nov 2026, local, demo schema)

| # | Check | Result |
|---|---|---|
| 1 | Save either enquiry type with only a product | ✓ both; next action set per type |
| 2 | Desired size that isn't a variant ("Waist 38, 2cm longer") | ✓ saved as free text |
| 3 | Sleep on it defaults to the next London day | ✓ 2026-11-18; DST cases in unit tests (5/5 pass) |
| 4 | Visible on another authorised device | ✓ manager session sees the front-of-house person's enquiries |
| 5 | Request shows in back of house with variant, box, requester | ✓ "Navy / 32 · Box 4 · Alex"; a cap with no box shows "Box not assigned" |
| 6 | Two people claim at once | ✓ 3 runs: one 200, one 409 "Sam is already fetching this" |
| 7 | Fulfilling never changes Shopify stock | ✓ there's no Shopify write code at all; the cached stock is identical before and after |
| 8 | Stock uses the selected location's `available` | ✓ only that location is queried; changing location clears the cache. **Live Shopify not yet exercised.** |
| 9 | Sync failure marks stock stale | ✓ simulated outage → stale everywhere, cached figures kept; recovers on the next refresh |
| 10 | Failed save keeps the input; retry makes no duplicate | ✓ in the browser: reply lost after the server saved → form kept, retry → one record |
| 11 | Unauthorised users can't get customer data | ✓ no session 401; back-of-house staff get 404 on another person's enquiry; export 403; follow-up edit 403; cross-origin POST 403 |
| 12 | Usable on a narrow phone | ✓ checked at 375 px: stock, enquiry form, queue, follow-ups, setup |

The Shopify queries were checked field by field against the 2026-10 Admin
schema. This caught `InventoryItem.variant`, which no longer exists, so stock
is now matched by inventory item ID. They have not been run against the live
store yet.

## Not done / unverified

- No real Shopify call has been made yet: there are no credentials, and the
  Claude connector currently points at the wrong store. The first
  "Sync products + stock" after setup is the real test.
- pg_cron is not scheduled yet (step 6 above).
- The live `staff` schema doesn't exist in Supabase until `staff:migrate` runs.
- The POS shortcut is deliberately absent (see above).
