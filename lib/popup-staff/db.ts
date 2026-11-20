import "server-only";

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { db as socialDb, type Db } from "@/lib/social/db";

/**
 * The pop-up staff tool shares Padre65 Social's database connection (same
 * Supabase project in production, same PGlite file locally) but keeps every
 * table in its own schema:
 *
 *   staff       live records
 *   staff_demo  sample data for reviewing the workflows
 *
 * A session belongs to one of the two, and every query names its schema from
 * that session, so demo and live data cannot be mixed.
 */

export type Space = "live" | "demo";
export const SCHEMA: Record<Space, string> = { live: "staff", demo: "staff_demo" };

export type { Db };

/** Fully-qualified table name. Only ever built from the fixed SCHEMA map. */
export function t(space: Space, table: string): string {
  if (!/^[a-z_]+$/.test(table)) throw new Error("bad table name");
  return `${SCHEMA[space]}.${table}`;
}

const globalKey = Symbol.for("padre65.staff.migrated");
type Holder = { ready?: Promise<void> };
const holder = ((globalThis as Record<symbol, Holder>)[globalKey] ??= {});

export async function sdb(): Promise<Db> {
  const d = await socialDb();
  // Locally the schema migrates itself on first use; in production it is
  // applied by `npm run staff:migrate`, so a deploy never changes it.
  if (!process.env.VERCEL) {
    holder.ready ??= (async () => {
      await migrateStaff(d);
      const { seedDemoIfEmpty } = await import("./demo");
      await seedDemoIfEmpty(d);
    })().catch((err) => {
      holder.ready = undefined;
      throw err;
    });
    await holder.ready;
  }
  return d;
}

export async function migrateStaff(d: Db): Promise<string[]> {
  const dir = path.join(process.cwd(), "db", "popup-staff", "migrations");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];
  for (const schema of Object.values(SCHEMA)) {
    await d.query(`create schema if not exists ${schema}`);
    await d.query(
      `create table if not exists ${schema}.schema_migrations (name text primary key, applied_at timestamptz not null default now())`,
    );
    const done = new Set(
      (await d.query<{ name: string }>(`select name from ${schema}.schema_migrations`)).map((r) => r.name),
    );
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = (await readFile(path.join(dir, file), "utf8")).replaceAll("__S__", schema);
      await d.tx(async (tx) => {
        await tx.script(sql);
        await tx.query(`insert into ${schema}.schema_migrations (name) values ($1)`, [file]);
      });
      applied.push(`${schema}/${file}`);
    }
  }
  return applied;
}
