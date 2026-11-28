import "server-only";

import generated from "./routes.generated.json";
import { isProtected, listSettings, type Host, type RouteSetting } from "./store";

/**
 * What the proxy does with each request, from the settings saved in the index.
 *
 * The settings are read at most every 20 seconds per server instance, so a switch in
 * the index takes effect within about half a minute. If the database cannot be
 * reached the site answers as if nothing were set: a settings problem must never
 * take the site down.
 */

const TTL_MS = 20_000;
const TIMEOUT_MS = 1_500;

type Cache = { at: number; rows: RouteSetting[]; loading?: Promise<void> };
const key = Symbol.for("padre65.site.rules");
const cache = ((globalThis as Record<symbol, Cache>)[key] ??= { at: 0, rows: [] });

async function load(): Promise<void> {
  try {
    const rows = await Promise.race([
      listSettings(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)),
    ]);
    cache.rows = rows;
  } catch {
    // Keep the last good rules (or none) and try again after the TTL.
  } finally {
    cache.at = Date.now();
  }
}

async function rules(): Promise<RouteSetting[]> {
  if (Date.now() - cache.at > TTL_MS) {
    cache.loading ??= load().finally(() => (cache.loading = undefined));
    await cache.loading;
  }
  return cache.rows;
}

export function hostOf(header: string | null): Host {
  return (header ?? "").toLowerCase().split(":")[0] === "club.padre65.com" ? "club" : "events";
}

export type Decision =
  | { type: "none" }
  | { type: "hide" }
  | { type: "redirect"; to: string; keepQuery?: boolean }
  | { type: "rewrite"; to: string };

/** Every address the code answers on, per domain, from the site index's own list. */
type Known = { exact: Set<string>; patterns: RegExp[] };
const known: Record<Host, Known> = { events: { exact: new Set(), patterns: [] }, club: { exact: new Set(), patterns: [] } };
for (const r of (generated as { routes: { host: Host; path: string; kind: string }[] }).routes) {
  if (r.kind === "forward") continue;
  if (r.path.includes(":")) {
    const re = r.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:[A-Za-z]+/g, "[^/]+");
    known[r.host].patterns.push(new RegExp(`^${re}$`));
  } else known[r.host].exact.add(r.path);
}
function isKnown(host: Host, path: string): boolean {
  return known[host].exact.has(path) || known[host].patterns.some((re) => re.test(path));
}
/** Files (images, fonts, robots.txt…) and Next's own paths are left alone. */
function isFileOrInternal(path: string): boolean {
  return /\.[A-Za-z0-9]{1,5}$/.test(path) || path.startsWith("/__next") || path.startsWith("/.well-known/");
}
const isData = (path: string) => /^\/(api|event\/api|staff\/api)(\/|$)/.test(path);

/**
 * `strict` is true on the real domains. On a local run or a Vercel preview, both apps share
 * one address, so an address known on either domain counts as known there.
 */
export async function decide(host: Host, rawPath: string, strict = true): Promise<Decision> {
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, "") : rawPath;
  if (isProtected(path)) return { type: "none" };
  const all = await rules();
  const own = all.find((r) => r.host === host && r.path === path);
  // A hidden page goes to its domain's front page; hidden data answers "not found".
  if (own?.hidden) return isData(path) || path === "/" ? { type: "hide" } : { type: "redirect", to: "/" };
  if (own?.redirect_to) return { type: "redirect", to: own.redirect_to };
  if (own?.moved_to) return { type: "redirect", to: own.moved_to };
  const movedHere = all.find((r) => r.host === host && r.moved_to === path && !r.hidden);
  if (movedHere) return { type: "rewrite", to: movedHere.path };

  // Addresses that don't exist go to the front page of the same domain instead of
  // "not found" (Daniel, 28 Nov 2026). On club.padre65.com, an address that belongs to
  // the events site forwards there, as it always has.
  if (host === "club") {
    if (path.startsWith("/club/") || isKnown("club", path)) return { type: "none" };
    if (isFileOrInternal(path) || isKnown("events", path)) return { type: "redirect", to: `https://events.padre65.com${path}`, keepQuery: true };
    return { type: "redirect", to: "/" };
  }
  if (isFileOrInternal(path) || isKnown("events", path) || (!strict && isKnown("club", path))) return { type: "none" };
  return { type: "redirect", to: "/" };
}

export const NOT_FOUND_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Not found — Padre65</title>
<style>body{margin:0;min-height:100svh;display:grid;place-items:center;background:#12100e;color:#f4f1ea;
font:15px/1.5 system-ui,sans-serif;text-align:center;padding:24px}a{color:#d35e5e}</style></head>
<body><main><p style="letter-spacing:.32em;text-transform:uppercase;font-size:11px;color:#8f857a">Padre65</p>
<h1 style="font-weight:400;font-size:28px;margin:8px 0 16px">Page not found</h1>
<p><a href="https://padre65.com">padre65.com</a></p></main></body></html>`;
