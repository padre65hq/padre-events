// Builds the list of every address this app answers on, for the site index
// (events.padre65.com/index). Runs before every `next dev` and `next build`, so a
// new page shows up in the index on its next deploy without anyone adding it.
//
//   node scripts/site-index-build.mjs   ->  lib/site-index/routes.generated.json
//
// Sources: app/**/page.tsx and route.ts (pages and data routes), public/**/*.html
// and a few public files, plus the rewrites and forwarding rules in next.config.ts.

import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const APP = path.join(ROOT, "app");
const PUB = path.join(ROOT, "public");

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

/** app/event/admin/(console)/photos/[id]/page.tsx -> /event/admin/photos/:id */
function routeOf(file) {
  const rel = path.relative(APP, path.dirname(file)).split(path.sep).filter(Boolean);
  if (rel.some((s) => s.startsWith("_"))) return null; // private folders
  const segs = rel.filter((s) => !(s.startsWith("(") && s.endsWith(")"))).map((s) => s.replace(/^\[\.{0,3}(.+)\]$/, ":$1"));
  return "/" + segs.join("/");
}

async function titleOf(file) {
  const text = await readFile(file, "utf8").catch(() => "");
  const m = file.endsWith(".html")
    ? text.match(/<title>([^<]{2,90})<\/title>/i)
    : text.match(/title:\s*["'`]([^"'`]{2,90})["'`]/);
  return m ? m[1].replace(/\s+/g, " ").trim() : "";
}

function hostOf(p) {
  return p === "/event" || p.startsWith("/event/") ? "club" : "events";
}

function kindOf(p) {
  if (/^\/(admin|index|site-index)(\/|$)/.test(p) || /^\/staff(\/|$)/.test(p) || /^\/event\/admin(\/|$)/.test(p)) return "tool";
  return "page";
}

const AREA = [
  [/^\/(api\/)?kiez|^\/kiez-guestlist|^\/api\/door/, "Padre65 × Kiez (17 Oct 2026)"],
  [/^\/(api\/)?popup/, "Pop-up shop (Sept 2026)"],
  [/^\/(api\/)?model-search/, "Model search"],
  [/^\/staff/, "Pop-up staff app"],
  [/^\/event/, "Photos app (Padre65 Social)"],
  [/^\/club|^\/$/, "Padre65 Club"],
  [/^\/social/, "Photos app (Padre65 Social)"],
  [/^\/(api\/)?admin|^\/index|^\/api\/(rsvp|newsletter)/, "Admin and signups"],
];
const areaOf = (p) => (AREA.find(([re]) => re.test(p)) || [null, "Other"])[1];

const routes = [];
const add = (r) =>
  routes.push({
    area: r.host === "events" && r.path === "/" ? "Front page" : r.path === "/site-index" ? "Admin and signups" : areaOf(r.path),
    title: "",
    ...r,
  });

for (const f of await walk(APP)) {
  const base = path.basename(f);
  if (/^page\.(t|j)sx?$/.test(base)) {
    const p = routeOf(f);
    if (p) add({ host: hostOf(p), path: p, kind: kindOf(p), title: await titleOf(f), source: path.relative(ROOT, f).replaceAll("\\", "/") });
  } else if (/^route\.(t|j)s$/.test(base)) {
    const p = routeOf(f);
    if (p) add({ host: hostOf(p), path: p, kind: "api", source: path.relative(ROOT, f).replaceAll("\\", "/") });
  }
}

// Static pages in public/. index.html files are served without the file name by the
// rewrites in next.config.ts; other .html and downloadable files keep their name.
for (const f of await walk(PUB)) {
  const rel = "/" + path.relative(PUB, f).replaceAll("\\", "/");
  const source = "public" + rel;
  if (rel.endsWith("/index.html")) {
    const p = rel.slice(0, -"/index.html".length) || "/";
    // The club pages live only on club.padre65.com: public/club/index.html at its root,
    // public/club/<name>/index.html at /<name> (e.g. /v2).
    if (p === "/club" || p.startsWith("/club/")) {
      add({ host: "club", path: p.slice("/club".length) || "/", kind: "page", title: await titleOf(f), source });
    } else {
      add({ host: "events", path: p, kind: "page", title: await titleOf(f), source });
    }
  } else if (/\.(html|csv|pdf)$/i.test(rel)) {
    add({ host: "events", path: rel, kind: "file", title: await titleOf(f), source });
    if (rel.startsWith("/club/")) add({ host: "club", path: rel, kind: "file", title: await titleOf(f), source });
  }
}

// Forwarding addresses written in next.config.ts (not pages of their own).
const config = await readFile(path.join(ROOT, "next.config.ts"), "utf8");
for (const m of config.matchAll(/\{\s*source:\s*"([^"]+)",\s*has:\s*events,\s*destination:\s*"([^"]+)"/g)) {
  if (m[1].includes(":path")) continue;
  add({ host: "events", path: m[1], kind: "forward", target: m[2], source: "next.config.ts" });
}

routes.sort((a, b) => a.host.localeCompare(b.host) || a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path));
const seen = new Set();
const unique = routes.filter((r) => {
  const k = r.host + r.path;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});

await writeFile(
  path.join(ROOT, "lib", "site-index", "routes.generated.json"),
  JSON.stringify({ builtAt: new Date().toISOString(), routes: unique }, null, 1) + "\n",
);
console.log(`site index: ${unique.length} addresses`);
