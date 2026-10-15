"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError } from "../../_ui/client";
import admin from "../admin.module.css";

type Field = "guest_id" | "first_name" | "last_name" | "full_name" | "email" | "contact_note" | "display_label_override";
type Mapping = Partial<Record<Field, number>>;
type Row = {
  row: number;
  firstName: string;
  lastName: string;
  email: string | null;
  kind: "create" | "update" | "email_match" | "name_match" | "error";
  matchId: string | null;
  matchLabel?: string;
  problems: string[];
  warnings: string[];
  defaultAction: string;
  allowed: string[];
};
type Preview = { header: string[]; mapping: Mapping; rows: Row[] };

const FIELD_LABELS: [Field, string][] = [
  ["first_name", "First name"],
  ["last_name", "Last name"],
  ["full_name", "Full name (if names are in one column)"],
  ["email", "Email"],
  ["contact_note", "Contact note"],
  ["display_label_override", "Label override"],
  ["guest_id", "guest_id"],
];

const KIND: Record<Row["kind"], [string, string]> = {
  create: ["New", ""],
  update: ["Update (same guest_id)", ""],
  email_match: ["Same email as an existing guest", "warn"],
  name_match: ["Same name as an existing guest", "warn"],
  error: ["Can’t import", "warn"],
};

function actionLabel(a: string, r: Row) {
  if (a === "create") return r.kind === "create" ? "Add as new guest" : "Add as a separate new guest";
  if (a === "skip") return "Skip this row";
  return r.kind === "update" ? "Update this guest" : `Update ${r.matchLabel ?? "existing guest"}`;
}

export default function ImportGuests() {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [mappingDirty, setMappingDirty] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ created: number; updated: number; skipped: number; emailKept: number } | null>(null);
  const [onlyAttention, setOnlyAttention] = useState(false);

  const runPreview = async (text: string, map: Mapping | null) => {
    setBusy(true);
    setError("");
    try {
      const p = await api<Preview>("/social/api/admin/guests/import", { body: { action: "preview", csv: text, mapping: map } });
      setPreview(p);
      setMapping(p.mapping);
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

  const chosen = (r: Row) => decisions[String(r.row)] ?? r.defaultAction;

  const tally = useMemo(() => {
    const t = { create: 0, update: 0, skip: 0, errors: 0, attention: 0 };
    for (const r of preview?.rows ?? []) {
      const a = chosen(r);
      if (r.kind === "error") t.errors++;
      if (r.kind === "error" || r.kind === "email_match" || r.kind === "name_match" || r.warnings.length) t.attention++;
      if (a === "create") t.create++;
      else if (a === "skip") t.skip++;
      else t.update++;
    }
    return t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, decisions]);

  const commit = async () => {
    if (!preview || !file) return;
    setBusy(true);
    setError("");
    try {
      const r = await api<typeof result>("/social/api/admin/guests/import", {
        body: { action: "commit", filename: file.name, csv: file.text, mapping: preview.mapping, decisions },
      });
      setResult(r);
      setPreview(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The import didn’t go through. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  };

  const rows = (preview?.rows ?? []).filter((r) => !onlyAttention || r.kind !== "create" || r.warnings.length);

  return (
    <>
      <h1 className={admin.h1}>Import guests</h1>
      <p className={admin.sub}>
        Upload a CSV exported from the Google Sheet. Nothing changes until you press Import.{" "}
        <a className={styles.linkBtn} href="/social-guest-template.csv" download>
          Template
        </a>
      </p>

      {result && (
        <section className={admin.panel} role="status">
          <h2 className={styles.sectionTitle}>Import complete</h2>
          <div className={admin.counts}>
            <span>
              <strong>{result.created}</strong> added
            </span>
            <span>
              <strong>{result.updated}</strong> updated
            </span>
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
          <Link className={`${styles.btn} ${styles.btnPrimary}`} href="/social/admin/guests">
            Go to Guests
          </Link>
        </section>
      )}

      <div className={admin.toolbar}>
        <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} aria-label="Choose a CSV file" />
        {busy && <Loader label="Working" />}
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {preview && file && (
        <>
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
                    {preview.header.map((h, i) => (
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
              {tally.errors > 0 && (
                <span>
                  <strong>{tally.errors}</strong> can’t be imported
                </span>
              )}
            </div>
            <label className={admin.small}>
              <input type="checkbox" checked={onlyAttention} onChange={(e) => setOnlyAttention(e.target.checked)} /> Only rows that need a look ({tally.attention})
            </label>
          </div>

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
                  <tr key={r.row}>
                    <td className={admin.mono}>{r.row}</td>
                    <td>
                      {r.firstName} {r.lastName}
                    </td>
                    <td>{r.email ?? <span className={admin.small}>none</span>}</td>
                    <td>
                      <span className={`${admin.badge} ${KIND[r.kind][1] ? admin.badgeWarn : ""}`}>{KIND[r.kind][0]}</span>
                      {r.matchLabel && <div className={admin.small}>{r.matchLabel}</div>}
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
                          onChange={(e) => setDecisions((d) => ({ ...d, [String(r.row)]: e.target.value }))}
                          aria-label={`Row ${r.row}`}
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

          <div className={admin.toolbar} style={{ marginTop: 16 }}>
            <button className={`${styles.btn} ${styles.btnPrimary}`} onClick={commit} disabled={busy || mappingDirty || tally.create + tally.update === 0}>
              Import {tally.create + tally.update} change{tally.create + tally.update === 1 ? "" : "s"}
            </button>
            {mappingDirty && <span className={admin.small}>Check again with the new columns first.</span>}
          </div>
        </>
      )}
    </>
  );
}
