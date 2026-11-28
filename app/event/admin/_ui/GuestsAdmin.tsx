"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError, when } from "../../_ui/client";
import admin from "../admin.module.css";
import CodesPanel, { type IssuedCode } from "./CodesPanel";

type Guest = {
  id: string;
  label: string;
  first_name: string;
  last_name: string;
  email: string | null;
  email_ack_at: string | null;
  email_ack_source: string | null;
  contact_note: string | null;
  display_label_override: string | null;
  status: string;
  label_conflict: boolean;
  is_test: boolean;
  has_code: boolean;
  code: string | null;
  code_issued_at: string | null;
  code_shared_at: string | null;
  last_login_at: string | null;
  sessions: number;
  tagged: number;
  logins: number;
  likes: number;
  comments: number;
  views: number;
  downloads: number;
  shares: number;
  uploads: number;
};

type SortKey =
  | "label"
  | "name"
  | "email"
  | "code"
  | "last_login"
  | "logins"
  | "tagged"
  | "likes"
  | "comments"
  | "views"
  | "downloads"
  | "shares"
  | "uploads";

/** What each sortable column sorts by. Text sorts A to Z first; numbers and dates biggest / newest first. */
const SORT: Record<SortKey, { value: (g: Guest) => string | number; text?: boolean }> = {
  label: { value: (g) => g.label, text: true },
  name: { value: (g) => `${g.first_name} ${g.last_name}`, text: true },
  email: { value: (g) => g.email ?? "", text: true },
  // No code, then issued but not shared, then shared.
  code: { value: (g) => (!g.has_code ? 0 : g.code_shared_at ? 2 : 1) },
  last_login: { value: (g) => (g.last_login_at ? Date.parse(g.last_login_at) : 0) },
  logins: { value: (g) => g.logins },
  tagged: { value: (g) => g.tagged },
  likes: { value: (g) => g.likes },
  comments: { value: (g) => g.comments },
  views: { value: (g) => g.views },
  downloads: { value: (g) => g.downloads },
  shares: { value: (g) => g.shares },
  uploads: { value: (g) => g.uploads },
};

const ACTIVITY: [Exclude<SortKey, "label" | "name" | "email" | "code" | "last_login">, string, string][] = [
  ["logins", "Sign-ins", "Times they signed in with their code"],
  ["tagged", "Tagged", "Photos they are tagged in"],
  ["likes", "Likes", "Photos they liked"],
  ["comments", "Comments", "Comments they wrote"],
  ["views", "Views", "Photos they looked at for at least 3 seconds"],
  ["downloads", "Downloads", "Full-quality downloads"],
  ["shares", "Shares", "Times they shared or saved a photo"],
  ["uploads", "Uploads", "Photos they uploaded"],
];
const COLS = 6 + ACTIVITY.length + 1;

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();

export default function GuestsAdmin() {
  const [guests, setGuests] = useState<Guest[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "no_code" | "not_shared" | "conflict" | "suspended">("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [codes, setCodes] = useState<IssuedCode[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api<{ guests: Guest[] }>("/event/api/admin/guests");
      setGuests(r.guests);
      setError("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t load guests.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    load();
  }, [load]);

  const shown = useMemo(() => {
    if (!guests) return [];
    const t = fold(q.trim());
    const list = guests.filter((g) => {
      if (filter === "no_code" && g.has_code) return false;
      if (filter === "not_shared" && (!g.has_code || g.code_shared_at)) return false;
      if (filter === "conflict" && !g.label_conflict) return false;
      if (filter === "suspended" && g.status !== "suspended") return false;
      if (!t) return true;
      return fold(`${g.first_name} ${g.last_name} ${g.label} ${g.email ?? ""}`).includes(t);
    });
    const { value, text } = SORT[sort.key];
    const byName = (a: Guest, b: Guest) => fold(`${a.first_name} ${a.last_name}`).localeCompare(fold(`${b.first_name} ${b.last_name}`));
    return list.sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const c = text ? fold(String(x)).localeCompare(fold(String(y))) : (x as number) - (y as number);
      return c * sort.dir || byName(a, b);
    });
  }, [guests, q, filter, sort]);

  const sortBy = (key: SortKey) =>
    setSort((cur) => (cur.key === key ? { key, dir: cur.dir === 1 ? -1 : 1 } : { key, dir: SORT[key].text ? 1 : -1 }));

  const th = (key: SortKey, label: string, title?: string) => (
    <th key={key} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined} title={title}>
      <button type="button" className={admin.sortBtn} onClick={() => sortBy(key)}>
        {label}
        <span aria-hidden="true">{sort.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</span>
      </button>
    </th>
  );

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setNotice("");
    try {
      await fn();
      if (done) setNotice(done);
      await load();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const issue = (ids: string[], mode: "missing" | "reset") =>
    act(async () => {
      const r = await api<{ codes: IssuedCode[] }>("/event/api/admin/guests/codes", { body: { guestIds: ids, mode } });
      setCodes(r.codes);
      setSelected(new Set());
    });

  const guestAction = (id: string, body: Record<string, unknown>, done: string) =>
    act(() => api(`/event/api/admin/guests/${id}`, { body }), done);

  const counts = useMemo(() => {
    const g = guests ?? [];
    return {
      total: g.length,
      noCode: g.filter((x) => !x.has_code).length,
      notShared: g.filter((x) => x.has_code && !x.code_shared_at).length,
      signedIn: g.filter((x) => x.last_login_at).length,
      conflict: g.filter((x) => x.label_conflict).length,
    };
  }, [guests]);

  const allShownSelected = shown.length > 0 && shown.every((g) => selected.has(g.id));
  const selectedIds = [...selected];
  const selectedWithoutCode = (guests ?? []).filter((g) => selected.has(g.id) && !g.has_code).map((g) => g.id);

  return (
    <>
      <h1 className={admin.h1}>Guests</h1>
      <div className={admin.counts} style={{ marginBottom: 16 }}>
        <span>
          <strong>{counts.total}</strong> guests
        </span>
        <span>
          <strong>{counts.noCode}</strong> without a code
        </span>
        <span>
          <strong>{counts.notShared}</strong> codes not shared yet
        </span>
        <span>
          <strong>{counts.signedIn}</strong> have signed in
        </span>
        {counts.conflict > 0 && (
          <span>
            <strong>{counts.conflict}</strong> identical names need a label
          </span>
        )}
      </div>

      {codes && <CodesPanel codes={codes} onClose={() => setCodes(null)} />}

      <div className={admin.toolbar}>
        <input className={`${styles.input} ${admin.search}`} style={{ minHeight: 40 }} placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search guests" />
        <select className={admin.select} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Filter">
          <option value="all">Everyone</option>
          <option value="no_code">Without a code</option>
          <option value="not_shared">Code not shared yet</option>
          <option value="conflict">Identical names</option>
          <option value="suspended">Suspended</option>
        </select>
        <Link className={`${styles.btn} ${styles.btnPrimary}`} href="/event/admin/guests/import?source=kiez">
          Sync from Kiez RSVPs
        </Link>
        <Link className={styles.btn} href="/event/admin/guests/import">
          Import CSV
        </Link>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a CSV download, not a page */}
        <a className={styles.btn} href="/event/api/admin/guests/export" download>
          Export CSV
        </a>
      </div>

      <div className={admin.toolbar}>
        <span className={admin.small}>{selected.size} selected</span>
        <button
          className={`${styles.btn} ${styles.btnPrimary} ${admin.mini}`}
          disabled={busy || !counts.noCode}
          onClick={() => issue((guests ?? []).filter((g) => !g.has_code).map((g) => g.id), "missing")}
        >
          Create codes for everyone without one ({counts.noCode})
        </button>
        <button className={`${styles.btn} ${admin.mini}`} disabled={busy || !selectedWithoutCode.length} onClick={() => issue(selectedWithoutCode, "missing")}>
          Create codes for selected
        </button>
        <button
          className={`${styles.btn} ${admin.mini}`}
          disabled={busy || !selected.size}
          onClick={() => {
            if (confirm(`Replace the codes of ${selected.size} guest(s)? Their old codes stop working and they are signed out.`)) issue(selectedIds, "reset");
          }}
        >
          Reset codes for selected
        </button>
        {busy && <Loader label="Working" />}
        {notice && <span className={admin.small} role="status">{notice}</span>}
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error} <button className={styles.linkBtn} onClick={load}>Retry</button>
        </p>
      )}
      {!guests && !error && <Loader label="Loading guests" large />}

      {guests && (
        <div className={admin.tableWrap}>
          <table className={admin.table}>
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Select all shown"
                    checked={allShownSelected}
                    onChange={() => setSelected(allShownSelected ? new Set() : new Set(shown.map((g) => g.id)))}
                  />
                </th>
                {th("label", "Shown as")}
                {th("name", "Full name")}
                {th("email", "Email")}
                {th("code", "Code", "Sorts by: no code, not shared yet, shared")}
                {th("last_login", "Last sign-in")}
                {ACTIVITY.map(([k, label, title]) => th(k, label, title))}
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((g) =>
                editing === g.id ? (
                  <EditRow key={g.id} g={g} onCancel={() => setEditing(null)} onSave={(body) => guestAction(g.id, { action: "edit", ...body }, "Saved.").then(() => setEditing(null))} />
                ) : (
                  <tr key={g.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${g.first_name} ${g.last_name}`}
                        checked={selected.has(g.id)}
                        onChange={() =>
                          setSelected((s) => {
                            const n = new Set(s);
                            if (n.has(g.id)) n.delete(g.id);
                            else n.add(g.id);
                            return n;
                          })
                        }
                      />
                    </td>
                    <td>
                      {g.label}{" "}
                      {g.label_conflict && <span className={`${admin.badge} ${admin.badgeWarn}`}>needs a label</span>}
                      {g.status === "suspended" && <span className={`${admin.badge} ${admin.badgeWarn}`}>suspended</span>}
                      {g.is_test && <span className={admin.badge}>test</span>}
                    </td>
                    <td>
                      {g.first_name} {g.last_name}
                      {g.contact_note && <div className={admin.small}>{g.contact_note}</div>}
                    </td>
                    <td>
                      {g.email ?? <span className={admin.small}>none</span>}{" "}
                      {g.email_ack_at && <span className={`${admin.badge} ${admin.badgeOk}`} title={`Guest ${g.email_ack_source} it ${when(g.email_ack_at)}. Not verified.`}>confirmed by guest</span>}
                    </td>
                    <td className={admin.nowrap}>{g.code ? (
                        <>
                          <span className={admin.mono} style={{ fontSize: 16, letterSpacing: "0.12em" }}>{g.code}</span>
                          <br />
                          <span className={admin.small}>issued {g.code_issued_at ? when(g.code_issued_at) : ""}</span>
                        </>
                      ) : g.has_code ? (
                        <span className={admin.small} title="Issued before codes were kept. Reset it to get one you can see here.">
                          issued {g.code_issued_at ? when(g.code_issued_at) : ""} · reset to view
                        </span>
                      ) : (
                        <span className={`${admin.badge} ${admin.badgeWarn}`}>none</span>
                      )}
                      {g.has_code && (
                        <div style={{ marginTop: 6 }}>
                          {g.code_shared_at ? (
                            <>
                              <span className={`${admin.badge} ${admin.badgeOk}`}>shared {when(g.code_shared_at)}</span>{" "}
                              <button
                                className={styles.linkBtn}
                                style={{ minHeight: 24, fontSize: 12 }}
                                disabled={busy}
                                onClick={() => guestAction(g.id, { action: "code_shared", shared: false }, "Marked as not shared.")}
                              >
                                Undo
                              </button>
                            </>
                          ) : (
                            <button
                              className={`${styles.btn} ${admin.mini}`}
                              disabled={busy}
                              onClick={() => guestAction(g.id, { action: "code_shared", shared: true }, `Marked ${g.first_name}’s code as shared.`)}
                            >
                              Code shared
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className={`${admin.small} ${admin.nowrap}`}>
                      {g.last_login_at ? when(g.last_login_at) : "never"}
                      {g.sessions > 0 && ` · ${g.sessions} active`}
                    </td>
                    {ACTIVITY.map(([k]) => (
                      <td key={k} className={admin.mono}>
                        {g[k]}
                      </td>
                    ))}
                    <td>
                      <div className={admin.rowActions}>
                        <button className={`${styles.btn} ${admin.mini}`} onClick={() => setEditing(g.id)}>
                          Edit
                        </button>
                        {g.status === "active" ? (
                          <button
                            className={`${styles.btn} ${admin.mini}`}
                            onClick={() => confirm(`Suspend ${g.first_name}? They are signed out and can’t sign in until reactivated.`) && guestAction(g.id, { action: "suspend" }, "Suspended.")}
                          >
                            Suspend
                          </button>
                        ) : (
                          <button className={`${styles.btn} ${admin.mini}`} onClick={() => guestAction(g.id, { action: "activate" }, "Reactivated.")}>
                            Reactivate
                          </button>
                        )}
                        {g.sessions > 0 && (
                          <button className={`${styles.btn} ${admin.mini}`} onClick={() => guestAction(g.id, { action: "revoke_sessions" }, "Signed out everywhere.")}>
                            Sign out
                          </button>
                        )}
                        <button className={`${styles.btn} ${admin.mini}`} title="Clears a lockout after too many wrong codes" onClick={() => guestAction(g.id, { action: "clear_lock" }, "Lockout cleared.")}>
                          Unlock
                        </button>
                        <button
                          className={`${styles.btn} ${admin.mini}`}
                          title="A one-time link (7 days) for them to set their own code for club.padre65.com. Copied for you to send."
                          disabled={!g.email}
                          onClick={() =>
                            act(async () => {
                              const r = await api<{ link: string }>(`/event/api/admin/guests/${g.id}`, { body: { action: "member_code_link" } });
                              await navigator.clipboard.writeText(r.link).catch(() => {});
                              setNotice(`Code link for ${g.first_name} copied: ${r.link}`);
                            })
                          }
                        >
                          Code link
                        </button>
                      </div>
                    </td>
                  </tr>
                ),
              )}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={COLS} className={admin.small}>
                    No guests match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function EditRow({ g, onCancel, onSave }: { g: Guest; onCancel: () => void; onSave: (b: Record<string, string>) => void }) {
  const [f, setF] = useState({
    firstName: g.first_name,
    lastName: g.last_name,
    email: g.email ?? "",
    contactNote: g.contact_note ?? "",
    labelOverride: g.display_label_override ?? "",
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const field = (k: keyof typeof f, label: string, hint?: string) => (
    <label className={styles.field}>
      <span className={styles.label}>{label}</span>
      <input className={styles.input} style={{ minHeight: 38, fontSize: 14 }} value={f[k]} onChange={set(k)} />
      {hint && <span className={admin.small}>{hint}</span>}
    </label>
  );
  return (
    <tr>
      <td colSpan={COLS}>
        <form
          className={admin.panel}
          style={{ marginBottom: 0 }}
          onSubmit={(e) => {
            e.preventDefault();
            onSave(f);
          }}
        >
          <div className={admin.grid2}>
            {field("firstName", "First name")}
            {field("lastName", "Last name")}
            {field("email", "Email", g.email_ack_at ? "Changing it clears the guest’s confirmation." : undefined)}
            {field("labelOverride", "Label shown to guests (optional)", "Only needed for identical names. Never an email.")}
            {field("contactNote", "Contact note (admins only)")}
          </div>
          <div className={styles.row}>
            <button className={`${styles.btn} ${styles.btnPrimary} ${admin.mini}`}>Save</button>
            <button type="button" className={`${styles.btn} ${admin.mini}`} onClick={onCancel}>
              Cancel
            </button>
          </div>
        </form>
      </td>
    </tr>
  );
}
