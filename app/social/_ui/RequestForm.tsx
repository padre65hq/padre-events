"use client";

import Link from "next/link";
import { useId, useState } from "react";

import styles from "../social.module.css";
import { Loader } from "./bits";
import { api, ApiError } from "./client";
import Mark from "./Mark";

export default function RequestForm() {
  const id = useId();
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", phone: "", instagram: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState<string | null>(null);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api<{ reference: string }>("/social/api/requests", { body: form });
      setReference(r.reference);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const field = (k: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={`${id}-${k}`}>
        {label}
      </label>
      <input id={`${id}-${k}`} className={styles.input} value={form[k]} onChange={set(k)} {...props} />
    </div>
  );

  return (
    <main className={styles.auth}>
      <div className={styles.authMark}>
        <Mark />
      </div>
      {reference ? (
        <div className={styles.stack} role="status">
          <h1 className={styles.authTitle}>Request received</h1>
          <p>Your reference</p>
          <p className={styles.receipt}>{reference}</p>
          <p className={styles.hint}>
            Your request is awaiting approval. If it’s approved, we’ll contact you with your code. Until then there’s nothing to sign in to.
          </p>
          <Link className={styles.btn} href="/social">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form className={styles.stack} onSubmit={submit}>
          <h1 className={styles.authTitle}>Request a profile</h1>
          {field("firstName", "First name", { required: true, autoComplete: "given-name", maxLength: 60, autoFocus: true })}
          {field("lastName", "Last name", { autoComplete: "family-name", maxLength: 60 })}
          {field("email", "Email", { required: true, type: "email", autoComplete: "email", maxLength: 254 })}
          {field("phone", "Phone (optional)", { type: "tel", autoComplete: "tel", maxLength: 30 })}
          {field("instagram", "Instagram (optional)", { autoCapitalize: "none", spellCheck: false, maxLength: 40 })}
          <button className={`${styles.btn} ${styles.btnPrimary}`} type="submit" disabled={busy}>
            Send request
          </button>
          <div aria-live="polite">
            {busy && <Loader label="Sending" />}
            {error && <p className={styles.error}>{error}</p>}
          </div>
          <Link className={styles.linkBtn} href="/social">
            Back to sign in
          </Link>
        </form>
      )}
    </main>
  );
}
