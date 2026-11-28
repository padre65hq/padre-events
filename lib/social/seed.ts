import "server-only";

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Db } from "./db";
import { lastKey, relabelAll } from "./guests";
import { storePhotoMedia } from "./media";
import { nameKey } from "./names";
import { createInvite } from "./admin-auth";
import { makeCodeVerifier, newGuestCode, randomId, seal } from "./secrets";

/**
 * Local demonstration data. Fictional guests only — chosen to exercise the
 * awkward cases: two Alexes who need "Alex Bro" / "Alex Bry", identical full
 * names, a guest with no surname, accents, missing emails, a test account.
 *
 * Photos are the event site's own existing images, run through the real
 * derivative pipeline. They are a stand-in for the owner's test folder and are
 * only ever written to the local store.
 *
 * Codes and the local admin invite link are written once to
 * .social-data/seed-credentials.txt (git-ignored) and never logged.
 */

const GUESTS: { first: string; last: string; email?: string; test?: boolean }[] = [
  { first: "Alex", last: "Brown", email: "alex.brown@example.com" },
  { first: "Alex", last: "Bryant" },
  { first: "Alex", last: "Smith", email: "asmith@example.com" },
  { first: "Sam", last: "Lee", email: "sam.lee@example.com" },
  { first: "Sam", last: "Lee" },
  { first: "Zoë", last: "Ávila", email: "zoe@example.com" },
  { first: "Jordan", last: "" },
  { first: "Priya", last: "Shah", email: "priya@example.com" },
  { first: "Marco", last: "Rossi" },
  { first: "Lucía", last: "Fernández", email: "lucia@example.com" },
  { first: "Tom", last: "Okafor", email: "tom@example.com" },
  { first: "Ella", last: "Moore" },
  { first: "Test", last: "Guest", email: "test@example.com", test: true },
];

const IMAGES = [
  "public/kiez/images/hero-crowd-2000.jpg",
  "public/kiez/images/venue-1800.jpg",
  "public/popup/images/collection-01@2x.jpg",
  "public/popup/images/collection-02@2x.jpg",
  "public/kiez/images/hero-portrait.jpg",
  "public/popup/images/collection-03@2x.jpg",
  "public/popup/images/event-01.jpg",
  "public/popup/images/collection-04@2x.jpg",
  "public/popup/images/event-02.jpg",
  "public/kiez/images/gallery-caps.jpg",
  "public/popup/images/collection-05@2x.jpg",
  "public/popup/images/event-03.jpg",
  "public/popup/images/collection-06@2x.jpg",
  "public/popup/images/event-04.jpg",
  "public/popup/images/event-05.jpg",
  "public/kiez/images/hero.jpg",
];
/** Enough photos for two pages at the default page size of 24. */
const PHOTO_COUNT = 30;

export async function seedIfEmpty(d: Db) {
  const [row] = await d.query<{ n: number }>(`select count(*)::int as n from social.guests`);
  if (row.n > 0) return false;
  await seed(d);
  return true;
}

export async function seed(d: Db) {
  const lines: string[] = [
    "Padre65 Social — LOCAL DEMO credentials",
    "Fictional guests. These codes work only on your own machine.",
    "",
  ];

  // Guests and codes
  const ids: string[] = [];
  const codes: string[] = [];
  for (const g of GUESTS) {
    const id = randomId();
    const code = newGuestCode();
    ids.push(id);
    codes.push(code);
    await d.query(
      `insert into social.guests (id, display_label, first_key, is_test) values ($1, $2, $3, $4)`,
      [id, g.first, nameKey(g.first), Boolean(g.test)],
    );
    await d.query(
      `insert into social.guest_private (guest_id, first_name, last_name, last_key, email) values ($1, $2, $3, $4, $5)`,
      [id, g.first, g.last, lastKey(g.last), g.email ?? null],
    );
    await d.query(`insert into social.code_verifiers (guest_id, verifier, code_sealed) values ($1, $2, $3)`, [
      id,
      await makeCodeVerifier(id, code),
      seal(code, "guest-code"),
    ]);
  }
  await relabelAll(d);
  const labels = new Map(
    (await d.query<{ id: string; display_label: string }>(`select id, display_label from social.guests`)).map((r) => [
      r.id,
      r.display_label,
    ]),
  );
  GUESTS.forEach((g, i) => {
    const who = `${g.first} ${g.last}`.trim();
    lines.push(`${labels.get(ids[i])!.padEnd(14)} ${codes[i]}   (${who}${g.email ? "" : ", no email"}${g.test ? ", test account" : ""})`);
  });

  // Admin: invited exactly as a real admin is, so the setup flow is exercised.
  const { adminId, path: invitePath } = await createInvite(d, "admin@localhost", "Local admin", null);
  lines.push(
    "",
    "Local admin: open this link once (valid 48 hours) to choose a password and",
    "scan the two-factor QR code into an authenticator app:",
    `  http://localhost:3000${invitePath}`,
    "Then sign in at http://localhost:3000/event/admin with admin@localhost.",
  );

  // Products
  await d.query(
    `insert into social.products (id, name, url) values ('demo-tee', 'Demo product', 'https://padre65.com/')`,
  );

  // Photos
  const photoIds: string[] = [];
  const cache = new Map<string, Uint8Array>();
  for (let i = 0; i < PHOTO_COUNT; i++) {
    const file = IMAGES[i % IMAGES.length];
    let bytes = cache.get(file);
    if (!bytes) {
      // Local-only demo data: keep the bundler from tracing the whole project.
      bytes = new Uint8Array(await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), file)));
      cache.set(file, bytes);
    }
    const id = randomId();
    photoIds.push(id);
    await d.query(
      `insert into social.photos (id, kind, status, processing, uploader_admin_id, original_filename,
         editorial_rank, no_tags_ack, published_at)
       values ($1, 'official', 'published', 'processing', $2, $3, $4, true, now() - make_interval(mins => $5::int))`,
      [id, adminId, `demo-${String(i + 1).padStart(2, "0")}${path.extname(file)}`, i < 24 ? i + 1 : null, PHOTO_COUNT - i],
    );
    await storePhotoMedia(d, id, bytes);
  }

  // Tags: Alex Brown is in five photos, Priya in three, a few others once.
  const tag = async (photo: number, guest: number, x: number, y: number) =>
    d.query(`insert into social.people_tags (id, photo_id, guest_id, x, y, created_by) values ($1, $2, $3, $4, $5, $6)`, [
      randomId(),
      photoIds[photo],
      ids[guest],
      x,
      y,
      adminId,
    ]);
  for (const [p, x, y] of [[0, 0.32, 0.45], [3, 0.5, 0.4], [7, 0.62, 0.35], [12, 0.4, 0.5], [26, 0.55, 0.3]] as const) {
    await tag(p, 0, x, y);
  }
  for (const p of [0, 4, 9]) await tag(p, 7, 0.7, 0.5);
  await tag(1, 3, 0.25, 0.6);
  await tag(1, 4, 0.75, 0.6);
  await tag(6, 5, 0.5, 0.45);
  await d.query(
    `insert into social.product_tags (id, photo_id, product_id, x, y, created_by) values ($1, $2, 'demo-tee', 0.45, 0.7, $3)`,
    [randomId(), photoIds[3], adminId],
  );

  // A little activity, so counts and ordering have something to show.
  const like = (p: number, g: number) =>
    d.query(`insert into social.likes (photo_id, guest_id) values ($1, $2) on conflict do nothing`, [photoIds[p], ids[g]]);
  for (const g of [1, 2, 3, 5, 7, 9]) await like(5, g);
  for (const g of [2, 8]) await like(0, g);
  await like(11, 10);
  await d.query(
    `insert into social.comments (id, photo_id, author_guest_id, body, client_request_id) values ($1, $2, $3, $4, $5)`,
    [randomId(), photoIds[0], ids[7], `What a night @[${ids[0]}]`, randomId()],
  );
  await d.query(
    `insert into social.comment_mentions (comment_id, guest_id)
       select id, $2 from social.comments where photo_id = $1 limit 1`,
    [photoIds[0], ids[0]],
  );

  await writeFile(path.join(process.cwd(), ".social-data", "seed-credentials.txt"), lines.join("\n") + "\n");
}
