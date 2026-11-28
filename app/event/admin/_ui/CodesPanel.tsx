"use client";

import { escapeCsvCell, toCsv } from "@/lib/csv";

import styles from "../../social.module.css";
import admin from "../admin.module.css";

const CODE = /^[0-9]{4}$/;
const CRLF = String.fromCharCode(13, 10);
const BOM = String.fromCharCode(0xfeff);

export type IssuedCode ={ id: string; label: string; firstName: string; lastName: string; code: string };

export function downloadCsv(name: string, rows: (string | number)[][]) {
  saveText(name, toCsv(rows));
}

function saveText(name: string, text: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * New codes, shown once. They are not stored anywhere readable, so if this
 * panel is closed without saving them, the only way back is to reset them.
 */
export default function CodesPanel({ codes, onClose }: { codes: IssuedCode[]; onClose: () => void }) {
  // Excel and Google Sheets turn "0042" into 42 even when quoted. ="0042" is
  // read as text by both. The code is four digits we generated, so writing it
  // as a formula cannot carry anything else in.
  const save = () => {
    const lines = [
      ["first_name", "last_name", "shown_as", "code"].map(escapeCsvCell).join(","),
      ...codes.map((c) =>
        [escapeCsvCell(c.firstName), escapeCsvCell(c.lastName), escapeCsvCell(c.label), CODE.test(c.code) ? `"=""${c.code}"""` : `""`].join(","),
      ),
    ];
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "");
    saveText(`padre65-social-codes-${stamp}.csv`, BOM + lines.join(CRLF) + CRLF);
  };

  return (
    <section className={`${admin.panel} ${admin.panelWarn}`} aria-labelledby="codes-title">
      <h2 className={styles.sectionTitle} id="codes-title">
        {codes.length ? `${codes.length} new code${codes.length === 1 ? "" : "s"}` : "No new codes"}
      </h2>
      {codes.length > 0 ? (
        <>
          <p className={styles.hint}>
            These are shown once and can’t be looked up later. Download them now, give each person their own code, and keep the file out of shared spreadsheets.
          </p>
          <div className={styles.row}>
            <button className={`${styles.btn} ${styles.btnPrimary}`} onClick={save}>
              Download codes (CSV)
            </button>
            <button className={styles.btn} onClick={onClose}>
              I’ve saved them — close
            </button>
          </div>
          <div className={admin.tableWrap} style={{ maxHeight: 320, overflowY: "auto" }}>
            <table className={admin.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Shown as</th>
                  <th>Code</th>
                </tr>
              </thead>
              <tbody>
                {codes.map((c) => (
                  <tr key={c.id}>
                    <td>
                      {c.firstName} {c.lastName}
                    </td>
                    <td>{c.label}</td>
                    <td className={admin.mono}>{c.code}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <p className={styles.hint}>Everyone you chose already has a code. Use “Reset codes” to replace one.</p>
          <button className={styles.btn} onClick={onClose}>
            Close
          </button>
        </>
      )}
    </section>
  );
}
