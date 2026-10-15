"use client";

import Link from "next/link";
import { useState } from "react";

import styles from "../social.module.css";
import { api, session } from "./client";
import Mark from "./Mark";

export default function Header({ label }: { label: string }) {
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
        <span className={styles.hint} aria-label={`Signed in as ${label}`}>
          {label}
        </span>
        <button className={styles.iconBtn} onClick={signOut} disabled={busy}>
          Sign out
        </button>
      </div>
    </header>
  );
}
