import "server-only";

import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";

/**
 * The one way the app reaches the database.
 *
 * Production: Supabase Postgres over its connection pooler (postgres.js,
 * transaction mode, so no prepared statements). Local: PGlite — real Postgres
 * compiled to WebAssembly, running inside the dev server and saved to
 * .social-data/. Same SQL, same constraints, no installs, no account needed.
 *
 * Every statement is parameterised. Table names are written out in full
 * (`social.photos`) rather than relying on search_path, which a transaction
 * pooler does not carry between statements.
 */

export type Row = Record<string, unknown>;

export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  /** Runs a multi-statement script with no parameters (migrations only). */
  script(text: string): Promise<void>;
}

type Driver = "postgres" | "pglite";

function driver(): Driver {
  const d = process.env.SOCIAL_DB_DRIVER ?? (process.env.SOCIAL_DATABASE_URL ? "postgres" : "pglite");
  if (d !== "postgres" && d !== "pglite") throw new Error("SOCIAL_DB_DRIVER must be postgres or pglite");
  if (d === "pglite" && process.env.VERCEL) throw new Error("The local database driver cannot run on Vercel");
  return d;
}

const globalKey = Symbol.for("padre65.social.db");
type Holder = { db?: Promise<Db> };
const holder = ((globalThis as Record<symbol, Holder>)[globalKey] ??= {});

export function db(): Promise<Db> {
  holder.db ??= open().catch((err) => {
    holder.db = undefined;
    throw err;
  });
  return holder.db;
}

async function open(): Promise<Db> {
  return driver() === "postgres" ? openPostgres() : openPglite();
}

async function openPostgres(): Promise<Db> {
  const { default: postgres } = await import("postgres");
  const url = process.env.SOCIAL_DATABASE_URL;
  if (!url) throw new Error("SOCIAL_DATABASE_URL is not set");
  const sql = postgres(url, {
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: url.includes("localhost") ? false : "require",
    // Never let a query parameter (which may be a token hash or an email) reach
    // the logs through a notice.
    onnotice: () => {},
  });

  type Exec = { unsafe: (q: string, p?: unknown[]) => Promise<unknown> };
  const wrap = (exec: Exec, inTx: boolean): Db => ({
    async query<T>(text: string, params: unknown[] = []) {
      return (await exec.unsafe(text, params as never[])) as unknown as T[];
    },
    async tx<T>(fn: (d: Db) => Promise<T>) {
      if (inTx) return fn(wrap(exec, true));
      return (await sql.begin((t) => fn(wrap(t as unknown as Exec, true)))) as T;
    },
    async script(text: string) {
      // No parameters → postgres.js uses the simple protocol, which accepts
      // several statements at once.
      await exec.unsafe(text);
    },
  });
  return wrap(sql as unknown as Exec, false);
}

async function openPglite(): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = path.join(process.cwd(), ".social-data", "pglite");
  await mkdir(dir, { recursive: true });
  const pg = await PGlite.create(dir);

  type Exec = {
    query: (q: string, p?: unknown[]) => Promise<{ rows: unknown[] }>;
    exec: (q: string) => Promise<unknown>;
  };
  // PGlite is a single connection, so statements are serialised through one
  // queue; a transaction holds the queue until it finishes.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  };

  const wrap = (exec: Exec, inTx: boolean): Db => ({
    async query<T>(text: string, params: unknown[] = []) {
      const run = async () => (await exec.query(text, params)).rows as T[];
      return inTx ? run() : serial(run);
    },
    async tx<T>(fn: (d: Db) => Promise<T>) {
      if (inTx) return fn(wrap(exec, true));
      return serial(() => pg.transaction((t) => fn(wrap(t as unknown as Exec, true))));
    },
    async script(text: string) {
      const run = async () => void (await exec.exec(text));
      return inTx ? run() : serial(run);
    },
  });

  const local = wrap(pg as unknown as Exec, false);
  await migrate(local);
  // First run on a fresh machine fills the demo data (a few seconds, once).
  if (process.env.SOCIAL_SEED !== "off") {
    const { seedIfEmpty } = await import("./seed");
    await seedIfEmpty(local);
  }
  return local;
}

/**
 * Applies db/social/migrations/*.sql in order, once each. Used automatically
 * for the local database; production runs the same files through
 * `npm run social:migrate` so a deploy never changes the schema by surprise.
 */
export async function migrate(d: Db): Promise<string[]> {
  await d.query(`create schema if not exists social`);
  await d.query(
    `create table if not exists social.schema_migrations (name text primary key, applied_at timestamptz not null default now())`,
  );
  const dir = path.join(process.cwd(), "db", "social", "migrations");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set(
    (await d.query<{ name: string }>(`select name from social.schema_migrations`)).map((r) => r.name),
  );
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(dir, file), "utf8");
    await d.tx(async (t) => {
      await t.script(sql);
      await t.query(`insert into social.schema_migrations (name) values ($1)`, [file]);
    });
    applied.push(file);
  }
  return applied;
}
