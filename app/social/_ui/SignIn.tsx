"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import styles from "../social.module.css";
import { Loader } from "./bits";
import { api, ApiError } from "./client";
import Mark from "./Mark";

type Person = { id: string; label: string };
type LoginResult = { label: string; needsEmailAck: boolean; email: string | null; hasTagged: boolean };

/**
 * Sign-in: find your name, enter your four-digit code, then — the first time —
 * check the email we hold. Also used on its own (step "email") when a signed-in
 * guest has not yet answered the email question.
 */
export default function SignIn({ emailOnly = false }: { emailOnly?: boolean }) {
  const [step, setStep] = useState<"name" | "code" | "email">(emailOnly ? "email" : "name");
  const [person, setPerson] = useState<Person | null>(null);
  const [login, setLogin] = useState<LoginResult | null>(null);

  const enter = (hasTagged: boolean) => {
    window.location.assign(hasTagged ? "/social?tab=yours" : "/social?tab=all&first=1");
  };

  return (
    <main className={styles.auth}>
      <div>
        <div className={styles.authMark}>
          <Mark />
        </div>
      </div>

      {step === "name" && (
        <NameStep
          onPick={(p) => {
            setPerson(p);
            setStep("code");
          }}
        />
      )}

      {step === "code" && person && (
        <CodeStep
          person={person}
          onBack={() => {
            setPerson(null);
            setStep("name");
          }}
          onDone={(r) => {
            setLogin(r);
            if (r.needsEmailAck) setStep("email");
            else enter(r.hasTagged);
          }}
        />
      )}

      {step === "email" && <EmailStep known={login?.email ?? null} fetchKnown={emailOnly} onDone={() => enter(login?.hasTagged ?? false)} />}

      {step === "name" && (
        <p className={styles.hint}>
          Not on the list? <Link className={styles.linkBtn} href="/social/request">Request a profile</Link>
        </p>
      )}
    </main>
  );
}

function NameStep({ onPick }: { onPick: (p: Person) => void }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Person[]>([]);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.replace(/\s/g, "").length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await api<{ results: Person[] }>("/social/api/auth/lookup", { body: { q: term }, signal: ctrl.signal });
        setResults(r.results);
        setActive(r.results.length ? 0 : -1);
        setSearched(true);
        setError("");
      } catch (err) {
        if ((err as Error).name !== "AbortError") setError((err as Error).message);
      } finally {
        setBusy(false);
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  // Below two letters nothing is searched, and stale results are hidden.
  const long = q.trim().replace(/\s/g, "").length >= 2;
  const shown = long ? results : [];
  const open = shown.length > 0;

  return (
    <form
      className={styles.stack}
      onSubmit={(e) => {
        e.preventDefault();
        if (shown[active]) onPick(shown[active]);
      }}
    >
      <h1 className={styles.authTitle}>Find your name</h1>
      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${id}-q`}>
          Start typing your name
        </label>
        <div className={styles.combo}>
          <input
            id={`${id}-q`}
            className={styles.input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (!open) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => (a + 1) % results.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => (a - 1 + results.length) % results.length);
              } else if (e.key === "Escape") {
                setResults([]);
              }
            }}
            role="combobox"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
            autoComplete="off"
            autoCapitalize="words"
            spellCheck={false}
            maxLength={60}
            autoFocus
          />
          {open && (
            <ul className={styles.options} id={`${id}-list`} role="listbox" aria-label="Matching names">
              {shown.map((p, i) => (
                <li
                  key={p.id}
                  id={`${id}-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={styles.option}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onPick(p)}
                >
                  {p.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div aria-live="polite">
        {busy && <Loader label="Searching" />}
        {!busy && long && searched && !shown.length && <p className={styles.hint}>No match yet. Check the spelling, or try just your first name.</p>}
        {error && <p className={styles.error}>{error}</p>}
      </div>
    </form>
  );
}

function CodeStep({ person, onBack, onDone }: { person: Person; onBack: () => void; onDone: (r: LoginResult) => void }) {
  const id = useId();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const submit = async (value: string) => {
    if (!/^\d{4}$/.test(value) || busy) return;
    setBusy(true);
    setError("");
    try {
      onDone(await api<LoginResult>("/social/api/auth/login", { body: { guestId: person.id, code: value } }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      setCode("");
      input.current?.focus();
      setBusy(false);
    }
  };

  return (
    <form
      className={styles.stack}
      onSubmit={(e) => {
        e.preventDefault();
        submit(code);
      }}
    >
      <h1 className={styles.authTitle}>Enter your code</h1>
      <div className={styles.chosen}>
        <span>{person.label}</span>
        <button type="button" className={styles.linkBtn} onClick={onBack}>
          Not you?
        </button>
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${id}-code`}>
          Four-digit code
        </label>
        <input
          id={`${id}-code`}
          ref={input}
          className={`${styles.input} ${styles.codeInput}`}
          value={code}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "").slice(0, 4);
            setCode(v);
            if (v.length === 4) submit(v);
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{4}"
          maxLength={4}
          aria-invalid={Boolean(error)}
          aria-describedby={`${id}-err`}
          autoFocus
          disabled={busy}
        />
      </div>
      <div id={`${id}-err`} aria-live="polite">
        {busy && <Loader label="Checking" />}
        {error && <p className={styles.error}>{error}</p>}
      </div>
      <button className={`${styles.btn} ${styles.btnPrimary}`} type="submit" disabled={busy || code.length !== 4}>
        Sign in
      </button>
      <p className={styles.hint}>Lost your code? Email info@padre65.com and we’ll send a new one.</p>
    </form>
  );
}

function EmailStep({ known, fetchKnown, onDone }: { known: string | null; fetchKnown: boolean; onDone: () => void }) {
  const id = useId();
  const [email, setEmail] = useState<string | null>(known);
  const [loaded, setLoaded] = useState(!fetchKnown);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!fetchKnown) return;
    api<{ email: string | null }>("/social/api/auth/email")
      .then((r) => setEmail(r.email))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, [fetchKnown]);

  const send = async (body: unknown) => {
    setBusy(true);
    setError("");
    try {
      await api("/social/api/auth/email", { body });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  if (!loaded) return <Loader label="Loading" />;

  const asking = !email || editing;

  return (
    <div className={styles.stack}>
      <h1 className={styles.authTitle}>{asking ? (email ? "Update your email" : "Add your email") : "Is this your email?"}</h1>
      {!asking && (
        <>
          <p className={styles.emailShown}>{email}</p>
          <div className={styles.row}>
            <button className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy} onClick={() => send({ action: "confirm" })}>
              Yes, that’s me
            </button>
            <button
              className={styles.btn}
              disabled={busy}
              onClick={() => {
                setValue(email ?? "");
                setEditing(true);
              }}
            >
              Edit
            </button>
          </div>
        </>
      )}
      {asking && (
        <form
          className={styles.stack}
          onSubmit={(e) => {
            e.preventDefault();
            send({ action: "set", email: value.trim() });
          }}
        >
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-email`}>
              Email address
            </label>
            <input
              id={`${id}-email`}
              className={styles.input}
              type="email"
              autoComplete="email"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              maxLength={254}
              required
              autoFocus
            />
          </div>
          <button className={`${styles.btn} ${styles.btnPrimary}`} type="submit" disabled={busy}>
            Save
          </button>
        </form>
      )}
      <p className={styles.hint}>We won’t email you from here, and this doesn’t sign you up to anything.</p>
      <div aria-live="polite">
        {busy && <Loader label="Saving" />}
        {error && <p className={styles.error}>{error}</p>}
      </div>
    </div>
  );
}
