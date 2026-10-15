"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError } from "../../_ui/client";
import admin from "../admin.module.css";

type Field = "guest_id" | "first_name" | "last_name" | "full_name" | "email" | "contact_note" | "display_label_override";
type Mapping = Partial<Record<Field, number>>;
type Kind = "create" | "update" | "linked" | "unchanged" | "email_match" | "name_match" | "error";
type Row = {
  key: string;
  row: number;
  firstName: string;
  lastName: string;
  email: string | null;
  context?: string;
  kind: Kind;
  matchId: string | null;
  matchLabel?: string;
  problems: string[];
  warnings: string[];
  defaultAction: string;
  allowed: string[];
};
type Preview = { header?: string[]; mapping?: Mapping; tab?: string; rows: Row[] };
type Result = { created: number; updated: number; skipped: number; unchanged: number; emailKept: number };

const FIELD_LABELS: [Field, string][] = [
  ["first_name", "First name"],
  ["last_name", "Last name"],
  ["full_name", "Full name (if names are in one column)"],
  ["email", "Email"],
  ["contact_note", "Contact note"],
  ["display_label_override", "Label override"],
  ["guest_id", "guest_id"],
];

const KIND: Record<Kind, [string, boolean]> = {
  create: ["New", false],
  update: ["Update (same guest_id)", false],
  linked: ["Changed in the sheet", false],
  unchanged: ["Already on the list", false],
  email_match: ["Same email as an existing guest", true],
  name_match: ["Same name as an existing guest", true],
  error: ["Can’t import", true],
};

function actionLabel(a: string, r: Row) {
  if (a === "create") return r.kind === "create" ? "Add as new guest" : "Add as a separate new guest";
  if (a === "skip") return r.kind === "unchanged" ? "Nothing to change" : "Skip";
  if (r.kind === "linked") return "Update with the sheet’s changes";
  return r.kind === "update" ? "Update this guest" : `It’s ${r.matchLabel ?? "the existing guest"}: link and update`;
}

/**
 * Two sources, one review step. "csv": a file with column mapping. "kiez":
 * the Kiez RSVPs sheet, read by the server, re-runnable at any time — people
 * are matched to their sheet row, so a refresh only adds or corrects.
 */
export default function ImportGuests({ source }: { source: "csv" | "kiez" }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [mappingDirty, setMappingDirty] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(source === "kiez");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [showUnchanged, setShowUnchanged] = useState(false);

  const loadKiez = useCallback(async () => {
    try {
      const p = await api<Preview>("/social/api/admin/guests/kiez", { body: { action: "preview" } });
      setPreview(p);
      setDecisions({});
      setError("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t read the guest sheet.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    if (source === "kiez") loadKiez();
  }, [source, loadKiez]);

  const runPreview = async (text: string, map: Mapping | null) => {
    setBusy(true);
    setError("");
    try {
      const p = await api<Preview>("/social/api/admin/guests/import", { body: { action: "preview", csv: text, mapping: map } });
      setPreview(p);
      setMapping(p.mapping ?? {});
      setMappingDirty(false);
      setDecisions({});
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t read that file.");
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    setResult(null);
    setPreview(null);
    if (!f) return;
    if (f.size > 1_000_000) {
      setError("That file is larger than 1 MB.");
      return;
    }
    const text = await f.text();
    setFile({ name: f.name, text });
    runPreview(text, null);
  };

  const chosen = useCallback((r: Row) => decisions[r.key] ?? r.defaultAction, [decisions]);

  const tally = useMemo(() => {
    const t = { create: 0, update: 0, skip: 0, unchanged: 0, errors: 0, attention: 0 };
    for (const r of preview?.rows ?? []) {
      const a = chosen(r);
      if (r.kind === "unchanged") {
        t.unchanged++;
        continue;
      }
      if (r.kind === "error") t.errors++;
      if (r.kind === "error" || r.kind === "email_match" || r.kind === "name_match" || r.warnings.length) t.attention++;
      if (a === "create") t.create++;
      else if (a === "skip") t.skip++;
      else t.update++;
    }
    return t;
  }, [preview, chosen]);

  const commit = async () => {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const r =
        source === "kiez"
          ? await api<Result>("/social/api/admin/guests/kiez", { body: { action: "commit", decisions } })
          : await api<Result>("/social/api/admin/guests/import", {
              body: { action: "commit", filename: file!.name, csv: file!.text, mapping: preview.mapping, decisions },
            });
      setResult(r);
      setPreview(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The import didn’t go through. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  };

  const rows = (preview?.rows ?? []).filter(
    (r) => (showUnchanged || r.kind !== "unchanged") && (!onlyAttention || r.kind !== "create" || r.warnings.length > 0 || r.defaultAction === "skip"),
  );
  const changes = tally.create + tally.update;

  return (
    <>
      <h1 className={admin.h1}>{source === "kiez" ? "Sync guests from the Kiez RSVPs sheet" : "Import guests from a CSV"}</h1>
      <p className={admin.sub}>
        {source === "kiez" ? (
          <>
            Everyone who RSVP’d, and each of their plus-ones. Run this again whenever the sheet changes: people already added are matched to
            their row, so only new or changed names come through. Nobody is removed. Nothing changes until you press the button at the
            bottom.
          </>
        ) : (
          <>
            Nothing changes until you press Import.{" "}
            <a className={styles.linkBtn} href="/social-guest-template.csv" download>
              Template
            </a>
          </>
        )}
      </p>

      {result && (
        <section className={admin.panel} role="status">
          <h2 className={styles.sectionTitle}>{source === "kiez" ? "Sync complete" : "Import complete"}</h2>
          <div className={admin.counts}>
            <span>
              <strong>{result.created}</strong> added
            </span>
            <span>
              <strong>{result.updated}</strong> updated
            </span>
            {result.unchanged > 0 && (
              <span>
                <strong>{result.unchanged}</strong> already up to date
              </span>
            )}
            <span>
              <strong>{result.skipped}</strong> skipped
            </span>
            {result.emailKept > 0 && (
              <span>
                <strong>{result.emailKept}</strong> confirmed emails kept
              </span>
            )}
          </div>
          <p className={styles.hint}>New guests don’t have codes yet. Create them on the Guests page when you’re ready to send them.</p>
          <div className={styles.row}>
            <Link className={`${styles.btn} ${styles.btnPrimary}`} href="/social/admin/guests">
              Go to Guests
            </Link>
            {source === "kiez" && (
              <button
                className={styles.btn}
                onClick={() => {
                  setResult(null);
                  setBusy(true);
                  loadKiez();
                }}
              >
                Check the sheet again
              </button>
            )}
          </div>
        </section>
      )}

      {source === "csv" && (
        <div className={admin.toolbar}>
          <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} aria-label="Choose a CSV file" />
        </div>
      )}
      {busy && <Loader label={source === "kiez" && !preview ? "Reading the sheet" : "Working"} />}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {preview && source === "csv" && file && preview.header && (
        <section className={admin.panel}>
          <h2 className={styles.sectionTitle}>Columns</h2>
          <p className={styles.hint}>Check each field points at the right column in “{file.name}”.</p>
          <div className={admin.grid2}>
            {FIELD_LABELS.map(([f, label]) => (
              <label key={f} className={styles.field}>
                <span className={styles.label}>{label}</span>
                <select
                  className={admin.select}
                  value={mapping[f] ?? ""}
                  onChange={(e) => {
                    const v = e.target.value;
                    setMapping((m) => {
                      const n = { ...m };
                      if (v === "") delete n[f];
                      else n[f] = Number(v);
                      return n;
                    });
                    setMappingDirty(true);
                  }}
                >
                  <option value="">Not in this file</option>
                  {preview.header!.map((h, i) => (
                    <option key={i} value={i}>
                      {h || `Column ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {mappingDirty && (
            <button className={`${styles.btn} ${styles.btnPrimary}`} onClick={() => runPreview(file.text, mapping)} disabled={busy}>
              Check again with these columns
            </button>
          )}
        </section>
      )}

      {preview && (
        <>
          <div className={admin.toolbar}>
            <div className={admin.counts}>
              <span>
                <strong>{tally.create}</strong> to add
              </span>
              <span>
                <strong>{tally.update}</strong> to update
              </span>
              <span>
                <strong>{tally.skip}</strong> to skip
              </span>
              {tally.unchanged > 0 && (
                <span>
                  <strong>{tally.unchanged}</strong> already up to date
                </span>
              )}
              {tally.errors > 0 && (
                <span>
                  <strong>{tally.errors}</strong> can’t be imported
                </span>
              )}
            </div>
            <label className={admin.small}>
              <input type="checkbox" checked={onlyAttention} onChange={(e) => setOnlyAttention(e.target.checked)} /> Only rows that need a look ({tally.attention})
            </label>
            {tally.unchanged > 0 && (
              <label className={admin.small}>
                <input type="checkbox" checked={showUnchanged} onChange={(e) => setShowUnchanged(e.target.checked)} /> Show people already up to date
              </label>
            )}
          </div>

          {rows.length === 0 ? (
            <p className={admin.small}>{tally.unchanged ? "Everyone in the sheet is already on the list, unchanged." : "Nothing to show."}</p>
          ) : (
            <div className={admin.tableWrap} style={{ maxHeight: "60vh", overflowY: "auto" }}>
              <table className={admin.table}>
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Found</th>
                    <th>What to do</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <td className={admin.mono}>{r.row}</td>
                      <td>
                        {r.firstName} {r.lastName}
                        {r.context && <div className={admin.small}>{r.context}</div>}
                      </td>
                      <td>{r.email ?? <span className={admin.small}>none</span>}</td>
                      <td>
                        <span className={`${admin.badge} ${KIND[r.kind][1] ? admin.badgeWarn : ""}`}>{KIND[r.kind][0]}</span>
                        {r.matchLabel && r.kind !== "unchanged" && <div className={admin.small}>{r.matchLabel}</div>}
                        {[...r.problems, ...r.warnings].map((p) => (
                          <div key={p} className={admin.small}>
                            {p}
                          </div>
                        ))}
                      </td>
                      <td>
                        {r.allowed.length > 1 ? (
                          <select
                            className={admin.select}
                            value={chosen(r)}
                            onChange={(e) => setDecisions((d) => ({ ...d, [r.key]: e.target.value }))}
                            aria-label={`What to do with ${r.firstName} ${r.lastName}`}
                          >
                            {r.allowed.map((a) => (
                              <option key={a} value={a}>
                                {actionLabel(a, r)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className={admin.small}>{actionLabel(r.allowed[0], r)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className={admin.toolbar} style={{ marginTop: 16 }}>
            <button className={`${styles.btn} ${styles.btnPrimary}`} onClick={commit} disabled={busy || mappingDirty || changes === 0}>
              {source === "kiez" ? "Sync" : "Import"} {changes} change{changes === 1 ? "" : "s"}
            </button>
            {mappingDirty && <span className={admin.small}>Check again with the new columns first.</span>}
          </div>
        </>
      )}
    </>
  );
}
