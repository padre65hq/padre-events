// Applies db/site/migrations/*.sql (the site index settings) to the Supabase
// database, once each. The local database migrates itself.
//
//   SOCIAL_MIGRATE_URL=postgres://... npm run site:migrate
//
// Use the session pooler or direct connection (port 5432), as for social:migrate.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import postgres from "postgres";

const url = process.env.SOCIAL_MIGRATE_URL || process.env.SOCIAL_DATABASE_URL;
if (!url) {
  console.error("Set SOCIAL_MIGRATE_URL (or SOCIAL_DATABASE_URL) to the database connection string.");
  process.exit(1);
}

const sql = postgres(url, { max: 1, ssl: url.includes("localhost") ? false : "require", onnotice: () => {} });
const dir = path.join(process.cwd(), "db", "site", "migrations");

try {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  await sql.unsafe("create schema if not exists site");
  await sql.unsafe(
    "create table if not exists site.schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await sql.unsafe("select name from site.schema_migrations")).map((r) => r.name));
  let applied = 0;
  for (const file of files) {
    if (done.has(file)) continue;
    const text = await readFile(path.join(dir, file), "utf8");
    await sql.begin(async (t) => {
      await t.unsafe(text);
      await t.unsafe("insert into site.schema_migrations (name) values ($1)", [file]);
    });
    console.log(`applied site/${file}`);
    applied++;
  }
  console.log(applied ? `${applied} migration(s) applied.` : "Already up to date.");
} catch (err) {
  console.error("Migration failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
