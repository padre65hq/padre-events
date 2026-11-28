// Applies db/social/migrations/*.sql to the Supabase database, once each, in
// order. The local database migrates itself; this is for test and production.
//
//   SOCIAL_DATABASE_URL=postgres://... npm run social:migrate
//
// Use the *session* pooler or direct connection string for this (port 5432):
// migrations run several statements at once, which the transaction pooler
// (port 6543, the one the app uses) does not allow.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import postgres from "postgres";

const url = process.env.SOCIAL_MIGRATE_URL || process.env.SOCIAL_DATABASE_URL;
if (!url) {
  console.error("Set SOCIAL_MIGRATE_URL (or SOCIAL_DATABASE_URL) to the database connection string.");
  process.exit(1);
}

const sql = postgres(url, { max: 1, ssl: url.includes("localhost") ? false : "require", onnotice: () => {} });
const dir = path.join(process.cwd(), "db", "social", "migrations");

try {
  await sql`create schema if not exists social`;
  await sql`create table if not exists social.schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const done = new Set((await sql`select name from social.schema_migrations`).map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  let applied = 0;
  for (const file of files) {
    if (done.has(file)) continue;
    const text = await readFile(path.join(dir, file), "utf8");
    await sql.begin(async (t) => {
      await t.unsafe(text);
      await t`insert into social.schema_migrations (name) values (${file})`;
    });
    console.log(`applied ${file}`);
    applied++;
  }
  console.log(applied ? `${applied} migration(s) applied.` : "Already up to date.");
} catch (err) {
  console.error("Migration failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
