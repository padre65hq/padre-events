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
  last_login_at: string | null;
  sessions: number;
  tagged: number;
};

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();

export default function GuestsAdmin() {
  const [guests, setGuests] = useState<Guest[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "no_code" | "conflict" | "suspended">("all");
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
    return guests.filter((g) => {
      if (filter === "no_code" && g.has_code) return false;
      if (filter === "conflict" && !g.label_conflict) return false;
      if (filter === "suspended" && g.status !== "suspended") return false;
      if (!t) return true;
      return fold(`${g.first_name} ${g.last_name} ${g.label} ${g.email ?? ""}`).includes(t);
    });
  }, [guests, q, filter]);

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
                <th>Shown as</th>
                <th>Full name</th>
                <th>Email</th>
                <th>Code</th>
                <th>Last sign-in</th>
                <th>Tagged</th>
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
                      )}</td>
                    <td className={`${admin.small} ${admin.nowrap}`}>
                      {g.last_login_at ? when(g.last_login_at) : "never"}
                      {g.sessions > 0 && ` · ${g.sessions} active`}
                    </td>
                    <td className={admin.mono}>{g.tagged}</td>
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
                      </div>
                    </td>
                  </tr>
                ),
              )}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={8} className={admin.small}>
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
      <td colSpan={8}>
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
