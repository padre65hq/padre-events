import "server-only";

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { db as socialDb, type Db } from "@/lib/social/db";

/**
 * Settings behind the site index (events.padre65.com/index): which addresses are
 * hidden, forwarded or moved. Kept in the `site` schema of the shared database.
 *
 * Locally the schema migrates itself on first use; in production it is applied by
 * `npm run site:migrate`, so a deploy never changes the database.
 */

export type Host = "events" | "club";

export type RouteSetting = {
  host: Host;
  path: string;
  hidden: boolean;
  redirect_to: string | null;
  moved_to: string | null;
  note: string | null;
  updated_at: string;
};

const globalKey = Symbol.for("padre65.site.migrated");
type Holder = { ready?: Promise<void> };
const holder = ((globalThis as Record<symbol, Holder>)[globalKey] ??= {});

async function sitedb(): Promise<Db> {
  const d = await socialDb();
  if (!process.env.VERCEL) {
    holder.ready ??= migrateSite(d).then(() => undefined).catch((err) => {
      holder.ready = undefined;
      throw err;
    });
    await holder.ready;
  }
  return d;
}

export async function migrateSite(d: Db): Promise<string[]> {
  const dir = path.join(process.cwd(), "db", "site", "migrations");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  await d.query("create schema if not exists site");
  await d.query(
    "create table if not exists site.schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await d.query<{ name: string }>("select name from site.schema_migrations")).map((r) => r.name));
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(dir, file), "utf8");
    await d.tx(async (tx) => {
      await tx.script(sql);
      await tx.query("insert into site.schema_migrations (name) values ($1)", [file]);
    });
    applied.push(file);
  }
  return applied;
}

export async function listSettings(): Promise<RouteSetting[]> {
  const d = await sitedb();
  const rows = await d.query<RouteSetting>(
    "select host, path, hidden, redirect_to, moved_to, note, updated_at::text as updated_at from site.route_settings order by host, path",
  );
  return rows.map((r) => ({ ...r, hidden: r.hidden === true || (r.hidden as unknown) === "t" }));
}

/** Addresses that must always answer, so the index can never lock itself out. */
export const PROTECTED = ["/index", "/site-index", "/admin", "/admin/login", "/api/admin/site", "/_next"];

export function isProtected(p: string): boolean {
  return PROTECTED.some((x) => p === x || p.startsWith(x + "/"));
}

export type Change =
  | { action: "hide" | "show"; host: Host; path: string }
  | { action: "redirect"; host: Host; path: string; target: string }
  | { action: "move"; host: Host; path: string; target: string }
  | { action: "clear"; host: Host; path: string };

export function cleanPath(p: string): string | null {
  const s = p.trim();
  if (!/^\/[A-Za-z0-9\-._~/%:@!$&'()*+,;=]*$/.test(s) || s.length > 300 || s.includes("//")) return null;
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

export function cleanTarget(t: string): string | null {
  let s = t.trim();
  if (s.startsWith("/")) return cleanPath(s);
  // "club.padre65.com" or "padre65.com/pages/x" without the https:// is fine too.
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(s)) s = "https://" + s;
  if (s.startsWith("http://")) s = "https://" + s.slice(7);
  try {
    const u = new URL(s);
    return u.protocol === "https:" && s.length <= 300 ? u.toString() : null;
  } catch {
    return null;
  }
}

export async function applyChange(c: Change): Promise<void> {
  const d = await sitedb();
  const key = [c.host, c.path];
  const upsert = async (field: "hidden" | "redirect_to" | "moved_to", value: unknown) => {
    await d.query(
      `insert into site.route_settings (host, path, ${field}, updated_at) values ($1, $2, $3, now())
       on conflict (host, path) do update set ${field} = excluded.${field}, updated_at = now()`,
      [...key, value],
    );
  };
  switch (c.action) {
    case "hide":
      await upsert("hidden", true);
      break;
    case "show":
      await upsert("hidden", false);
      break;
    case "redirect":
      await upsert("redirect_to", c.target);
      await d.query("update site.route_settings set moved_to = null where host = $1 and path = $2", key);
      break;
    case "move":
      await upsert("moved_to", c.target);
      await d.query("update site.route_settings set redirect_to = null where host = $1 and path = $2", key);
      break;
    case "clear":
      await d.query(
        "update site.route_settings set redirect_to = null, moved_to = null, updated_at = now() where host = $1 and path = $2",
        key,
      );
      break;
  }
  // A row with nothing left to say is removed, so the table only holds real settings.
  await d.query(
    "delete from site.route_settings where host = $1 and path = $2 and hidden = false and redirect_to is null and moved_to is null",
    key,
  );
}
