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
  forward: "Redirect",
};
const FILTERS = [
  { key: "all", label: "Everything" },
  { key: "page", label: "Pages" },
  { key: "redirect", label: "Redirects" },
  { key: "tool", label: "Staff and admin" },
  { key: "hidden", label: "Hidden" },
  { key: "api", label: "Data routes" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];

const KIND_ORDER: CatalogRoute["kind"][] = ["page", "file", "tool", "api", "forward"];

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
/** Rows grouped by first path segment: /event, /event/request, /event/upload -> one group. */
function clusters(list: CatalogRoute[]): { head: CatalogRoute; subs: CatalogRoute[] }[] {
  const bySeg = new Map<string, CatalogRoute[]>();
  for (const r of list) {
    const seg = r.path.split("/")[1] ?? "";
    bySeg.set(seg, [...(bySeg.get(seg) ?? []), r]);
  }
  return [...bySeg.values()].map((group) => {
    const sorted = [...group].sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path));
    const [head, ...subs] = sorted;
    return { head, subs: subs.sort((a, b) => a.path.localeCompare(b.path)) };
  });
}

const rank = (a: string) => {
  const i = AREA_ORDER.indexOf(a);
  return i === -1 ? AREA_ORDER.length : i;
};

/** A full address without the https://, e.g. club.padre65.com/event */
function full(host: Host, target: string): string {
  return target.startsWith("/") ? `${DOMAIN[host]}${target}` : target.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

/** An address shown with its domain, the domain quieter than the path. */
function Address({ host, path, link = true }: { host: Host; path: string; link?: boolean }) {
  const inner = (
    <>
      <span className={styles.dom}>{DOMAIN[host]}</span>
      {path === "/" ? "" : path}
    </>
  );
  if (!link || isDynamic(path)) return <code className={styles.path}>{inner}</code>;
  return (
    <a className={styles.path} href={`https://${DOMAIN[host]}${path}`} target="_blank" rel="noreferrer">
      {inner}
    </a>
  );
}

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

  // Everything in the code, plus addresses that only exist as a setting (redirects added here).
  const rows = useMemo<CatalogRoute[]>(() => {
    const known = new Set(routes.map((r) => keyOf(r.host, r.path)));
    const extra = settings
      .filter((s) => !known.has(keyOf(s.host, s.path)))
      .map((s) => ({
        host: s.host,
        path: s.path,
        kind: (s.redirect_to || s.moved_to ? "forward" : "page") as CatalogRoute["kind"],
        title: "",
        area: "Other",
        source: "site index",
      }));
    return [...routes, ...extra];
  }, [routes, settings]);

  /** Where a redirect goes, as a full address, or null if the address isn't a redirect. */
  const targetOf = useMemo(
    () => (r: CatalogRoute) => {
      const s = byKey.get(keyOf(r.host, r.path));
      if (s?.redirect_to) return full(r.host, s.redirect_to);
      if (s?.moved_to) return full(r.host, s.moved_to);
      if (r.kind === "forward" && r.target) return full(r.host, r.target);
      return null;
    },
    [byKey],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      const s = byKey.get(keyOf(r.host, r.path));
      const redirect = targetOf(r) !== null;
      if (filter === "page" && (redirect || !(r.kind === "page" || r.kind === "file"))) return false;
      if (filter === "redirect" && !redirect) return false;
      if (filter === "tool" && (redirect || r.kind !== "tool")) return false;
      if (filter === "hidden" && !s?.hidden) return false;
      if (filter === "api" && r.kind !== "api") return false;
      if (filter !== "api" && filter !== "hidden" && r.kind === "api" && !q) return false;
      if (!q) return true;
      return `${DOMAIN[r.host]}${r.path} ${targetOf(r) ?? ""} ${r.title} ${r.area} ${KIND_LABEL[r.kind]}`
        .toLowerCase()
        .includes(q);
    });
  }, [rows, byKey, query, filter, targetOf]);

  const groups = useMemo(() => {
    return (["events", "club"] as Host[])
      .map((host) => {
        const mine = visible.filter((r) => r.host === host);
        const redirects = mine.filter((r) => targetOf(r) !== null).sort((a, b) => a.path.localeCompare(b.path));
        const areas = new Map<string, CatalogRoute[]>();
        for (const r of mine.filter((r) => targetOf(r) === null)) areas.set(r.area, [...(areas.get(r.area) ?? []), r]);
        return {
          host,
          redirects,
          areas: [...areas]
            .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
            .map(([area, list]) => ({
              area,
              rows: list.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.path.localeCompare(b.path)),
            })),
        };
      })
      .filter((g) => g.redirects.length || g.areas.length);
  }, [visible, targetOf]);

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

  /** A page can only be given a new address if nothing lives under it (e.g. /event/...):
   *  "New address" moves one exact address, so subpages and sign-in would be left behind. */
  const canMove = (r: CatalogRoute) =>
    (r.kind === "page" || r.kind === "tool") &&
    r.path !== "/" &&
    !rows.some((o) => o.host === r.host && o.path.startsWith(r.path + "/"));

  function actions(r: CatalogRoute) {
    const k = keyOf(r.host, r.path);
    const s = byKey.get(k);
    if (PROTECTED.test(r.path)) return <span className={styles.locked}>Always on</span>;
    if (isDynamic(r.path)) return <span className={styles.locked}>One per item</span>;
    const label = `${DOMAIN[r.host]}${r.path}`;
    const hideBtn = (
      <button
        type="button"
        className={styles.action}
        disabled={!!busy}
        aria-label={`${s?.hidden ? "Show" : "Hide"} ${label}`}
        onClick={() => send({ action: s?.hidden ? "show" : "hide", host: r.host, path: r.path }, k)}
      >
        {busy === k ? "Saving…" : s?.hidden ? "Show" : "Hide"}
      </button>
    );
    // A redirect written in the code can be switched off but not edited here.
    if (r.kind === "forward" && !s?.redirect_to && !s?.moved_to) {
      return (
        <div className={styles.actions}>
          <span className={styles.locked}>Set in the code</span>
          {hideBtn}
        </div>
      );
    }
    return (
      <div className={styles.actions}>
        {s?.redirect_to || s?.moved_to ? (
          <button
            type="button"
            className={styles.action}
            disabled={!!busy}
            onClick={() => send({ action: "clear", host: r.host, path: r.path }, k)}
          >
            {s.redirect_to ? "Remove redirect" : "Move back"}
          </button>
        ) : (
          <>
            {hideBtn}
            <button
              type="button"
              className={styles.action}
              disabled={!!busy}
              onClick={() => {
                setEditing({ key: k, mode: "redirect" });
                setDraft("");
              }}
            >
              Redirect…
            </button>
            {canMove(r) ? (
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

  function editor(r: CatalogRoute) {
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
            ? `New address on ${DOMAIN[r.host]}. The old one will redirect to it.`
            : "Send visitors to (a path on the same domain like /kiez, or an address like club.padre65.com)"}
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

  function pageRow(r: CatalogRoute) {
    const s = byKey.get(keyOf(r.host, r.path));
    return (
      <li key={keyOf(r.host, r.path)} className={`${styles.row} ${s?.hidden ? styles.rowOff : ""}`}>
        <div className={styles.rowMain}>
          <Address host={r.host} path={r.path} link={r.kind !== "api"} />
          <span className={styles.meta}>
            <span className={styles.kind}>{KIND_LABEL[r.kind]}</span>
            {r.title ? <span className={styles.pageTitle}>{r.title}</span> : null}
            {s?.hidden ? <span className={`${styles.status} ${styles.hidden}`}>Hidden</span> : null}
            {s?.note ? <span className={styles.note}>{s.note}</span> : null}
          </span>
        </div>
        {actions(r)}
        {editor(r)}
      </li>
    );
  }

  function redirectRow(r: CatalogRoute) {
    const s = byKey.get(keyOf(r.host, r.path));
    const to = targetOf(r) ?? "";
    return (
      <li key={keyOf(r.host, r.path)} className={`${styles.row} ${s?.hidden ? styles.rowOff : ""}`}>
        <div className={styles.rowMain}>
          <span className={styles.redirect}>
            <Address host={r.host} path={r.path} />
            <span className={styles.arrow} aria-label="redirects to">
              →
            </span>
            <a className={styles.path} href={`https://${to}`} target="_blank" rel="noreferrer">
              {to}
            </a>
          </span>
          <span className={styles.meta}>
            <span className={styles.kind}>{s?.moved_to ? "Moved page" : "Redirect"}</span>
            {r.title ? <span className={styles.pageTitle}>{r.title}</span> : null}
            {s?.hidden ? <span className={`${styles.status} ${styles.hidden}`}>Hidden</span> : null}
            {s?.note ? <span className={styles.note}>{s.note}</span> : null}
          </span>
        </div>
        {actions(r)}
        {editor(r)}
      </li>
    );
  }

  const pageCount = rows.filter((r) => r.kind !== "api" && targetOf(r) === null).length;
  const redirectCount = rows.filter((r) => targetOf(r) !== null).length;
  const apis = rows.filter((r) => r.kind === "api").length;

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <h1 className={styles.title}>Site index</h1>
        <p className={styles.lede}>
          Every address on events.padre65.com and club.padre65.com: {pageCount} pages and tools, {redirectCount}{" "}
          redirects, and {apis} data routes. The list updates itself on every deploy (last built{" "}
          {new Date(builtAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}).
        </p>
      </div>

      {loadError ? <p className={`${styles.message} ${styles.error}`}>{loadError}</p> : null}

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

      {groups.length === 0 ? <p className={styles.empty}>Nothing matches.</p> : null}

      {groups.map((g) => (
        <section key={g.host} className={styles.domain} aria-labelledby={`domain-${g.host}`}>
          <h2 id={`domain-${g.host}`} className={styles.domainTitle}>
            {DOMAIN[g.host]}
          </h2>

          {g.areas.length ? (
            <div className={styles.part}>
              <h3 className={styles.partTitle}>Pages</h3>
              {g.areas.map((a) => (
                <div key={a.area} className={styles.area}>
                  <h4 className={styles.areaTitle}>{a.area}</h4>
                  <ul className={styles.list}>
                    {clusters(a.rows).map(({ head, subs }) =>
                      subs.length ? (
                        <li key={keyOf(head.host, head.path) + "-group"} className={styles.group}>
                          <ul className={styles.list}>{pageRow(head)}</ul>
                          <details className={styles.subs} open={!!query.trim()}>
                            <summary className={styles.subsToggle}>
                              {subs.length} {subs.length === 1 ? "subpage" : "subpages"} under{" "}
                              <span className={styles.dom}>{DOMAIN[head.host]}</span>/{head.path.split("/")[1]}/
                            </summary>
                            <ul className={`${styles.list} ${styles.subList}`}>{subs.map(pageRow)}</ul>
                          </details>
                        </li>
                      ) : (
                        pageRow(head)
                      ),
                    )}
                  </ul>
                </div>
              ))}
            </div>
          ) : null}

          {g.redirects.length ? (
            <div className={styles.part}>
              <h3 className={styles.partTitle}>Redirects</h3>
              <p className={styles.lede}>Addresses that send visitors somewhere else.</p>
              <ul className={styles.list}>{g.redirects.map(redirectRow)}</ul>
            </div>
          ) : null}
        </section>
      ))}

      <section className={styles.domain} aria-labelledby="new-title">
        <h2 id="new-title" className={styles.domainTitle}>
          Add a redirect
        </h2>
        <p className={styles.lede}>Any address, including ones that aren&rsquo;t pages, like an old link from a poster.</p>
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
              placeholder="/kiez, club.padre65.com or a full link"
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
      {/* Saved / error messages sit at the bottom of the screen, so they're seen wherever you are. */}
      <div className={styles.toastSlot} aria-live="polite">
        {message ? (
          <p className={`${styles.toast} ${message.error ? styles.toastError : ""}`} role={message.error ? "alert" : "status"}>
            <span>{message.text}</span>
            <button type="button" className={styles.toastClose} onClick={() => setMessage(null)} aria-label="Dismiss">
              ×
            </button>
          </p>
        ) : null}
      </div>
    </div>
  );
}
