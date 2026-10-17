"use client";

import Link from "next/link";
import { useState } from "react";

import styles from "../social.module.css";
import { api, session } from "./client";
import Mark from "./Mark";
import Notifications from "./Notifications";

/** `minimal`: name and sign-out only, for the coming-soon screen (no upload, no notifications). */
export default function Header({ label, minimal = false }: { label: string; minimal?: boolean }) {
  const [busy, setBusy] = useState(false);

  const signOut = async () => {
    setBusy(true);
    try {
      await api("/social/api/auth/logout", { body: {} });
    } catch {}
    session.del("p65s:snap:all");
    session.del("p65s:snap:yours");
    window.location.assign("/social");
  };

  return (
    <header className={styles.header}>
      <Link className={styles.mark} href="/social?tab=all" aria-label="Padre65 — all photos">
        <Mark label="" />
      </Link>
      <div className={styles.headerActions}>
        <span className={`${styles.hint} ${styles.headerName}`} aria-label={`Signed in as ${label}`}>
          {label}
        </span>
        <button className={styles.iconBtn} onClick={signOut} disabled={busy}>
          Sign out
        </button>
        {!minimal && (
          <>
            <Link className={`${styles.iconBtn} ${styles.uploadBtn}`} href="/social/upload" aria-label="Upload photos">
              <svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7">
                <path d="M12 19V7m0 0-5 5m5-5 5 5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M5 4h14" strokeLinecap="round" />
              </svg>
              <span className={styles.uploadLabel}>Upload</span>
            </Link>
            <Notifications />
          </>
        )}
      </div>
    </header>
  );
}
