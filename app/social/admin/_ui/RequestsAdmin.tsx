"use client";

import { useCallback, useEffect, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError, when } from "../../_ui/client";
import admin from "../admin.module.css";

type Match = { id: string; name: string; email: string | null };
type Req = {
  id: string;
  reference: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  instagram: string | null;
  status: "pending" | "approved" | "rejected";
  admin_note: string | null;
  created_at: string;
  decided_at: string | null;
  matches: Match[];
};

export default function RequestsAdmin() {
  const [list, setList] = useState<Req[] | null>(null);
  const [error, setError] = useState("");
  const [issued, setIssued] = useState<{ name: string; email: string; code: string | null } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ requests: Req[] }>("/social/api/admin/requests");
      setList(r.requests);
      setError("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t load requests.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    load();
  }, [load]);

  const pending = (list ?? []).filter((r) => r.status === "pending");
  const decided = (list ?? []).filter((r) => r.status !== "pending");

  return (
    <>
      <h1 className={admin.h1}>Profile requests</h1>
      <p className={admin.sub}>
        Approving creates the profile (or links it to someone already on the list) and gives you their code. Nothing is sent: contact them yourself.
      </p>

      {issued && (
        <section className={`${admin.panel} ${admin.panelWarn}`} role="status">
          <h2 className={styles.sectionTitle}>Approved: {issued.name}</h2>
          {issued.code ? (
            <>
              <p>
                Their code is <strong className={admin.mono} style={{ fontSize: 22, letterSpacing: "0.2em" }}>{issued.code}</strong>
              </p>
              <p className={styles.hint}>
                Shown once. Send it to {issued.email} yourself. If it’s lost, reset it from the Guests page.
              </p>
            </>
          ) : (
            <p className={styles.hint}>They already had a code, so it hasn’t changed. Reset it on the Guests page if they’ve lost it.</p>
          )}
          <button className={styles.btn} onClick={() => setIssued(null)}>
            Done
          </button>
        </section>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {!list && !error && <Loader label="Loading requests" large />}

      {list && (
        <>
          <h2 className={styles.sectionTitle}>Waiting ({pending.length})</h2>
          {pending.length === 0 && <p className={admin.small}>No requests waiting.</p>}
          {pending.map((r) => (
            <PendingRequest key={r.id} r={r} onDone={(code) => { setIssued(code); load(); }} onRejected={load} />
          ))}

          {decided.length > 0 && (
            <>
              <h2 className={styles.sectionTitle} style={{ marginTop: 24 }}>
                Decided
              </h2>
              <div className={admin.tableWrap}>
                <table className={admin.table}>
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Decision</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {decided.map((r) => (
                      <tr key={r.id}>
                        <td className={admin.mono}>{r.reference}</td>
                        <td>
                          {r.first_name} {r.last_name}
                        </td>
                        <td>{r.email}</td>
                        <td>
                          <span className={`${admin.badge} ${r.status === "approved" ? admin.badgeOk : ""}`}>{r.status}</span>{" "}
                          <span className={admin.small}>{r.decided_at ? when(r.decided_at) : ""}</span>
                        </td>
                        <td className={admin.small}>{r.admin_note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}

function PendingRequest({
  r,
  onDone,
  onRejected,
}: {
  r: Req;
  onDone: (x: { name: string; email: string; code: string | null }) => void;
  onRejected: () => void;
}) {
  const [link, setLink] = useState<string>("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const decide = async (action: "approve" | "reject") => {
    setBusy(true);
    setError("");
    try {
      if (action === "approve") {
        const res = await api<{ code: string | null }>(`/social/api/admin/requests/${r.id}`, {
          body: { action, linkGuestId: link || null, note: note || undefined },
        });
        onDone({ name: `${r.first_name} ${r.last_name}`.trim(), email: r.email, code: res.code });
      } else {
        await api(`/social/api/admin/requests/${r.id}`, { body: { action, note: note || undefined } });
        onRejected();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  return (
    <section className={admin.panel}>
      <div className={admin.counts}>
        <span className={admin.mono}>{r.reference}</span>
        <span>{when(r.created_at)}</span>
      </div>
      <div>
        <strong>
          {r.first_name} {r.last_name}
        </strong>{" "}
        · {r.email}
        {r.phone && ` · ${r.phone}`}
        {r.instagram && ` · @${r.instagram}`}
      </div>
      {r.matches.length > 0 && (
        <label className={styles.field}>
          <span className={styles.label}>
            Possibly already on the list: {r.matches.map((m) => `${m.name}${m.email ? ` (${m.email})` : ""}`).join(", ")}
          </span>
          <select className={admin.select} value={link} onChange={(e) => setLink(e.target.value)}>
            <option value="">Create a new profile</option>
            {r.matches.map((m) => (
              <option key={m.id} value={m.id}>
                It’s {m.name}: link to that profile
              </option>
            ))}
          </select>
        </label>
      )}
      <label className={styles.field}>
        <span className={styles.label}>Note (admins only, optional)</span>
        <input className={styles.input} style={{ minHeight: 38, fontSize: 14 }} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </label>
      <div className={styles.row}>
        <button className={`${styles.btn} ${styles.btnPrimary} ${admin.mini}`} disabled={busy} onClick={() => decide("approve")}>
          Approve
        </button>
        <button className={`${styles.btn} ${admin.mini}`} disabled={busy} onClick={() => confirm("Reject this request?") && decide("reject")}>
          Reject
        </button>
        {busy && <Loader label="Saving" />}
      </div>
      {error && <p className={styles.error}>{error}</p>}
    </section>
  );
}
