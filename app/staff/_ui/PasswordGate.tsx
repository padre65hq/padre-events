"use client";

import { useState } from "react";

import { Logo } from "./bits";

/** Shown until this phone has entered the app password once. */
export function PasswordGate() {
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/staff/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: pw }),
      });
      if (r.ok) {
        window.location.reload();
        return;
      }
      const d = (await r.json().catch(() => ({}))) as { message?: string };
      setError(d.message ?? "Wrong password.");
      setPw("");
    } catch {
      setError("No connection. Try again.");
    }
    setBusy(false);
  }

  return (
    <main className="sr-centre">
      <Logo />
      <form className="sr-form sr-gate" onSubmit={submit}>
        <label className="sr-field">
          <span>Password</span>
          <input
            className="sr-input sr-gate__input"
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            autoFocus
            value={pw}
            onChange={(e) => setPw(e.target.value)}
          />
        </label>
        {error && <p className="sr-error">{error}</p>}
        <button className="sr-btn sr-btn--primary" disabled={busy || !pw}>
          {busy ? "…" : "Enter"}
        </button>
      </form>
    </main>
  );
}
