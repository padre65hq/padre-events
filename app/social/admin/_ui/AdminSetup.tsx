"use client";

import { useEffect, useId, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError } from "../../_ui/client";
import Mark from "../../_ui/Mark";

type Start = { email: string; name: string };

export default function AdminSetup({ token }: { token: string }) {
  const id = useId();
  const [info, setInfo] = useState<Start | null>(null);
  const [fatal, setFatal] = useState(token ? "" : "This link is incomplete. Open the full link from your invite.");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return;
    // Keep the token out of the address bar and history once it has been read.
    window.history.replaceState(null, "", "/social/admin/setup");
    api<Start>("/social/api/admin/setup", { body: { token } })
      .then(setInfo)
      .catch((err) => setFatal(err instanceof ApiError ? err.message : "Something went wrong."));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError("The two passwords don’t match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api("/social/api/admin/setup", { body: { token, password } });
      window.location.assign("/social/admin");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  return (
    <main className={styles.auth}>
      <div className={styles.authMark}>
        <Mark />
      </div>
      {fatal && (
        <p className={styles.error} role="alert">
          {fatal}
        </p>
      )}
      {!fatal && !info && <Loader label="Opening your invite" />}
      {info && (
        <form className={styles.stack} onSubmit={submit}>
          <h1 className={styles.authTitle}>Choose your admin password</h1>
          <p className={styles.hint}>
            {info.name} · {info.email}
          </p>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-p`}>
              Password
            </label>
            <input id={`${id}-p`} className={styles.input} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-p2`}>
              Same password again
            </label>
            <input id={`${id}-p2`} className={styles.input} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </div>
          <button className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy}>
            Save and sign in
          </button>
          <div aria-live="polite">
            {busy && <Loader label="Saving" />}
            {error && <p className={styles.error}>{error}</p>}
          </div>
        </form>
      )}
    </main>
  );
}
