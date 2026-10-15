"use client";

import { useEffect, useId, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError } from "../../_ui/client";
import Mark from "../../_ui/Mark";
import admin from "../admin.module.css";

type Start = { email: string; name: string; qr: string; secret: string };

export default function AdminSetup({ token }: { token: string }) {
  const id = useId();
  const [info, setInfo] = useState<Start | null>(null);
  const [fatal, setFatal] = useState(token ? "" : "This link is incomplete. Open the full link from your invite.");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showSecret, setShowSecret] = useState(false);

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
      await api("/social/api/admin/setup", { body: { token, password, code } });
      window.location.assign("/social/admin");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  return (
    <main className={styles.auth} style={{ maxWidth: 520 }}>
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
          <h1 className={styles.authTitle}>Set up your admin account</h1>
          <p className={styles.hint}>
            {info.name} · {info.email}
          </p>

          <h2 className={styles.sectionTitle}>1. Choose a password</h2>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-p`}>
              Password (at least 12 characters)
            </label>
            <input id={`${id}-p`} className={styles.input} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={12} required />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-p2`}>
              Same password again
            </label>
            <input id={`${id}-p2`} className={styles.input} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </div>

          <h2 className={styles.sectionTitle}>2. Add Padre65 Social to your authenticator app</h2>
          <p className={styles.hint}>
            In Google Authenticator, 1Password, Microsoft Authenticator or your iPhone’s Passwords app, add a new account and scan this code.
          </p>
          {/* The SVG is generated on our server from our own data. */}
          <div className={admin.qr} role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: info.qr }} />
          <button type="button" className={styles.linkBtn} onClick={() => setShowSecret((s) => !s)}>
            {showSecret ? "Hide the setup key" : "Can’t scan? Type a setup key instead"}
          </button>
          {showSecret && <p className={admin.secret}>{info.secret}</p>}

          <h2 className={styles.sectionTitle}>3. Enter the code the app shows</h2>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-c`}>
              Six-digit code
            </label>
            <input
              id={`${id}-c`}
              className={`${styles.input} ${styles.codeInput}`}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              required
            />
          </div>
          <button className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy || code.length !== 6}>
            Finish setup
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
