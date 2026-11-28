"use client";

import { useMemo, useState } from "react";

import styles from "./index.module.css";

export type Host = "events" | "club";
export type CatalogRoute = {
  host: Host;
  path: string;
  kind: "page" | "tool" | "api" | "file" | "forward";
  title: string;
  area: string;
  source: string;
  target?: string;
};
type Setting = {
  host: Host;
  path: string;
  hidden: boolean;
  redirect_to: string | null;
  moved_to: string | null;
  note: string | null;
};

const DOMAIN: Record<Host, string> = { events: "events.padre65.com", club: "club.padre65.com" };
const KIND_LABEL: Record<CatalogRoute["kind"], string> = {
  page: "Page",
  tool: "Staff or admin",
  api: "Data route",
  file: "File",
  forward: "Forwards",
};
const FILTERS = [
  { key: "all", label: "Everything" },
  { key: "page", label: "Pages" },
  { key: "tool", label: "Staff and admin" },
  { key: "changed", label: "Hidden or forwarded" },
  { key: "api", label: "Data routes" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];

const KIND_ORDER: CatalogRoute["kind"][] = ["page", "file", "forward", "tool", "api"];

// Current things first, past events after, plumbing last.
const AREA_ORDER = [
  "Front page",
  "Padre65 Club",
  "Photos app (Padre65 Social)",
  "Pop-up staff app",
  "Model search",
  "Padre65 × Kiez (17 Oct 2026)",
  "Pop-up shop (Sept 2026)",
  "Admin and signups",
  "Other",
];

const keyOf = (host: Host, path: string) => `${host} ${path}`;
const isDynamic = (path: string) => path.includes(":");
const PROTECTED = /^\/(index|site-index|admin|admin\/login|api\/admin\/site)(\/|$)/;

export default function IndexConsole({
  routes,
  builtAt,
  initialSettings,
  loadError,
}: {
  routes: CatalogRoute[];
  builtAt: string;
  initialSettings: Setting[];
  loadError: string;
}) {
  const [settings, setSettings] = useState<Setting[]>(initialSettings);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [editing, setEditing] = useState<{ key: string; mode: "redirect" | "move" } | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [newFrom, setNewFrom] = useState({ host: "events" as Host, path: "", target: "" });

  const byKey = useMemo(() => new Map(settings.map((s) => [keyOf(s.host, s.path), s])), [settings]);

  // Settings for addresses that aren't pages in the code: redirects someone added by hand.
  const custom = useMemo(() => {
    const known = new Set(routes.map((r) => keyOf(r.host, r.path)));
    return settings.filter((s) => !known.has(keyOf(s.host, s.path)));
  }, [routes, settings]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return routes.filter((r) => {
      const s = byKey.get(keyOf(r.host, r.path));
      if (filter === "changed" && !s) return false;
      if (filter !== "all" && filter !== "changed") {
        if (filter === "page" ? !(r.kind === "page" || r.kind === "file" || r.kind === "forward") : r.kind !== filter) return false;
      }
      if (filter !== "api" && filter !== "changed" && r.kind === "api" && !q) return false;
      if (!q) return true;
      return `${DOMAIN[r.host]}${r.path} ${r.title} ${r.area} ${KIND_LABEL[r.kind]}`.toLowerCase().includes(q);
    });
  }, [routes, byKey, query, filter]);

  const groups = useMemo(() => {
    const out: { host: Host; areas: { area: string; rows: CatalogRoute[] }[] }[] = [];
    for (const host of ["events", "club"] as Host[]) {
      const rows = visible.filter((r) => r.host === host);
      if (!rows.length) continue;
      const areas = new Map<string, CatalogRoute[]>();
      for (const r of rows) areas.set(r.area, [...(areas.get(r.area) ?? []), r]);
      const rank = (a: string) => {
        const i = AREA_ORDER.indexOf(a);
        return i === -1 ? AREA_ORDER.length : i;
      };
      out.push({
        host,
        areas: [...areas]
          .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
          .map(([area, rows]) => ({
            area,
            rows: [...rows].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.path.localeCompare(b.path)),
          })),
      });
    }
    return out;
  }, [visible]);

  async function send(body: Record<string, string>, label: string) {
    setBusy(label);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/site", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ text: data.error ?? "That didn't save. Try again.", error: true });
        return false;
      }
      setSettings(data.settings);
      setMessage({ text: "Saved. The live site picks it up within 30 seconds." });
      setEditing(null);
      setDraft("");
      return true;
    } catch {
      setMessage({ text: "Couldn't reach the server. Check the connection and try again.", error: true });
      return false;
    } finally {
      setBusy("");
    }
  }

  function status(r: { host: Host; path: string }) {
    const s = byKey.get(keyOf(r.host, r.path));
    if (!s) return null;
    if (s.hidden) return <span className={`${styles.status} ${styles.hidden}`}>Hidden</span>;
    if (s.redirect_to) return <span className={`${styles.status} ${styles.moved}`}>Forwards to {s.redirect_to}</span>;
    if (s.moved_to) return <span className={`${styles.status} ${styles.moved}`}>Moved to {s.moved_to}</span>;
    return null;
  }

  function actions(r: { host: Host; path: string; kind?: CatalogRoute["kind"] }) {
    const k = keyOf(r.host, r.path);
    const s = byKey.get(k);
    if (PROTECTED.test(r.path)) return <span className={styles.locked}>Always on</span>;
    if (isDynamic(r.path)) return <span className={styles.locked}>One per item</span>;
    const label = `${DOMAIN[r.host]}${r.path}`;
    return (
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.action}
          disabled={!!busy}
          aria-label={`${s?.hidden ? "Show" : "Hide"} ${label}`}
          onClick={() => send({ action: s?.hidden ? "show" : "hide", host: r.host, path: r.path }, k)}
        >
          {busy === k ? "Saving…" : s?.hidden ? "Show" : "Hide"}
        </button>
        {s?.redirect_to || s?.moved_to ? (
          <button
            type="button"
            className={styles.action}
            disabled={!!busy}
            onClick={() => send({ action: "clear", host: r.host, path: r.path }, k)}
          >
            {s.redirect_to ? "Stop forwarding" : "Move back"}
          </button>
        ) : r.kind === "forward" ? null : (
          <>
            <button
              type="button"
              className={styles.action}
              disabled={!!busy}
              onClick={() => {
                setEditing({ key: k, mode: "redirect" });
                setDraft("");
              }}
            >
              Forward…
            </button>
            {r.kind === "page" || r.kind === "tool" ? (
              <button
                type="button"
                className={styles.action}
                disabled={!!busy}
                onClick={() => {
                  setEditing({ key: k, mode: "move" });
                  setDraft("");
                }}
              >
                New address…
              </button>
            ) : null}
          </>
        )}
      </div>
    );
  }

  function editor(r: { host: Host; path: string }) {
    const k = keyOf(r.host, r.path);
    if (editing?.key !== k) return null;
    const move = editing.mode === "move";
    const id = `edit-${k.replace(/[^a-z0-9]/gi, "-")}`;
    return (
      <form
        className={styles.editor}
        onSubmit={(e) => {
          e.preventDefault();
          send({ action: editing.mode, host: r.host, path: r.path, target: draft }, k);
        }}
      >
        <label htmlFor={id} className={styles.editorLabel}>
          {move
            ? `New address on ${DOMAIN[r.host]}. The old one will forward to it.`
            : "Send visitors to (a path like /kiez, or a full https:// link)"}
        </label>
        <div className={styles.editorRow}>
          <input
            id={id}
            className={styles.input}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={move ? "/december" : "https://padre65.com"}
            autoFocus
            required
          />
          <button type="submit" className={styles.primary} disabled={!!busy}>
            {busy === k ? "Saving…" : "Save"}
          </button>
          <button type="button" className={styles.action} onClick={() => setEditing(null)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  const total = routes.filter((r) => r.kind !== "api").length;
  const apis = routes.length - total;

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <h1 className={styles.title}>Site index</h1>
        <p className={styles.lede}>
          Every address on events.padre65.com and club.padre65.com: {total} pages and tools, plus {apis} data routes.
          The list updates itself on every deploy (last built{" "}
          {new Date(builtAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}).
        </p>
      </div>

      {loadError ? <p className={`${styles.message} ${styles.error}`}>{loadError}</p> : null}
      {message ? (
        <p className={`${styles.message} ${message.error ? styles.error : ""}`} role="status">
          {message.text}
        </p>
      ) : null}

      <div className={styles.tools}>
        <label htmlFor="site-search" className="visually-hidden">
          Search addresses
        </label>
        <input
          id="site-search"
          type="search"
          className={styles.search}
          placeholder="Search by address, page name or event"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className={styles.filters} role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={`${styles.filter} ${filter === f.key ? styles.filterOn : ""}`}
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {groups.length === 0 ? <p className={styles.empty}>Nothing matches “{query}”.</p> : null}

      {groups.map((g) => (
        <section key={g.host} className={styles.domain} aria-labelledby={`domain-${g.host}`}>
          <h2 id={`domain-${g.host}`} className={styles.domainTitle}>
            {DOMAIN[g.host]}
          </h2>
          {g.areas.map((a) => (
            <div key={a.area} className={styles.area}>
              <h3 className={styles.areaTitle}>{a.area}</h3>
              <ul className={styles.list}>
                {a.rows.map((r) => {
                  const s = byKey.get(keyOf(r.host, r.path));
                  const href = `https://${DOMAIN[r.host]}${r.path.replace(/:[a-z]+/gi, "…")}`;
                  return (
                    <li key={keyOf(r.host, r.path)} className={`${styles.row} ${s?.hidden ? styles.rowOff : ""}`}>
                      <div className={styles.rowMain}>
                        {isDynamic(r.path) || r.kind === "api" ? (
                          <code className={styles.path}>{r.path}</code>
                        ) : (
                          <a className={styles.path} href={href} target="_blank" rel="noreferrer">
                            {r.path}
                          </a>
                        )}
                        <span className={styles.meta}>
                          <span className={styles.kind}>{KIND_LABEL[r.kind]}</span>
                          {r.title ? <span className={styles.pageTitle}>{r.title}</span> : null}
                          {r.target ? <span className={styles.pageTitle}>→ {r.target}</span> : null}
                          {status(r)}
                          {s?.note ? <span className={styles.note}>{s.note}</span> : null}
                        </span>
                      </div>
                      {actions(r)}
                      {editor(r)}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      ))}

      <section className={styles.domain} aria-labelledby="custom-title">
        <h2 id="custom-title" className={styles.domainTitle}>
          Your redirects
        </h2>
        <p className={styles.lede}>
          Forward any address, including ones that aren&rsquo;t pages, like an old link from a poster.
        </p>
        {custom.length ? (
          <ul className={styles.list}>
            {custom.map((s) => (
              <li key={keyOf(s.host, s.path)} className={styles.row}>
                <div className={styles.rowMain}>
                  <code className={styles.path}>
                    {DOMAIN[s.host]}
                    {s.path}
                  </code>
                  <span className={styles.meta}>{status(s)}</span>
                </div>
                {actions(s)}
                {editor(s)}
              </li>
            ))}
          </ul>
        ) : null}
        <form
          className={styles.newRedirect}
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await send(
              { action: "redirect", host: newFrom.host, path: newFrom.path, target: newFrom.target },
              "new",
            );
            if (ok) setNewFrom({ host: newFrom.host, path: "", target: "" });
          }}
        >
          <label className={styles.editorLabel} htmlFor="new-from">
            From
          </label>
          <div className={styles.editorRow}>
            <select
              id="new-host"
              aria-label="Domain"
              className={styles.input}
              value={newFrom.host}
              onChange={(e) => setNewFrom({ ...newFrom, host: e.target.value as Host })}
            >
              <option value="events">events.padre65.com</option>
              <option value="club">club.padre65.com</option>
            </select>
            <input
              id="new-from"
              className={styles.input}
              placeholder="/old-link"
              value={newFrom.path}
              onChange={(e) => setNewFrom({ ...newFrom, path: e.target.value })}
              required
            />
          </div>
          <label className={styles.editorLabel} htmlFor="new-to">
            To
          </label>
          <div className={styles.editorRow}>
            <input
              id="new-to"
              className={styles.input}
              placeholder="/kiez or https://padre65.com"
              value={newFrom.target}
              onChange={(e) => setNewFrom({ ...newFrom, target: e.target.value })}
              required
            />
            <button type="submit" className={styles.primary} disabled={!!busy}>
              {busy === "new" ? "Saving…" : "Add redirect"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
