"use client";

import { useId, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError } from "../../_ui/client";
import Mark from "../../_ui/Mark";

export default function AdminLogin() {
  const id = useId();
  const [step, setStep] = useState<"password" | "code">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className={styles.auth}>
      <div className={styles.authMark}>
        <Mark />
      </div>
      {step === "password" ? (
        <form
          className={styles.stack}
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api("/social/api/admin/login", { body: { email, password } });
              setPassword("");
              setStep("code");
            });
          }}
        >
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
            Continue
          </button>
        </form>
      ) : (
        <form
          className={styles.stack}
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api("/social/api/admin/verify", { body: { code } });
              window.location.assign("/social/admin");
            });
          }}
        >
          <h1 className={styles.authTitle}>Enter your authenticator code</h1>
          <p className={styles.hint}>The six-digit code for Padre65 Social in your authenticator app.</p>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-c`}>
              Code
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
              autoFocus
            />
          </div>
          <button className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy || code.length !== 6}>
            Sign in
          </button>
          <button type="button" className={styles.linkBtn} onClick={() => setStep("password")}>
            Start again
          </button>
        </form>
      )}
      <div aria-live="polite">
        {busy && <Loader label="Checking" />}
        {error && <p className={styles.error}>{error}</p>}
      </div>
      <p className={styles.hint}>Lost your phone or locked out? Ask the other admin to send you a new invite link.</p>
    </main>
  );
}
