"use client";

import { useId, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError } from "../../_ui/client";
import Mark from "../../_ui/Mark";

export default function AdminLogin() {
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/social/api/admin/login", { body: { email, password } });
      window.location.assign("/social/admin");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  };

  return (
    <main className={styles.auth}>
      <div className={styles.authMark}>
        <Mark />
      </div>
      <form className={styles.stack} onSubmit={submit}>
        <h1 className={styles.authTitle}>Admin sign-in</h1>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-e`}>
            Email
          </label>
          <input id={`${id}-e`} className={styles.input} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-p`}>
            Password
          </label>
          <input id={`${id}-p`} className={styles.input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <button className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy}>
          Sign in
        </button>
      </form>
      <div aria-live="polite">
        {busy && <Loader label="Checking" />}
        {error && <p className={styles.error}>{error}</p>}
      </div>
      <p className={styles.hint}>Forgotten your password? Ask the other admin to send you a new invite link.</p>
    </main>
  );
}
