"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useRef, useState } from "react";

import { useCatalogue } from "../../_ui/catalogue";
import { api, ApiError, newKey, useUnsavedGuard } from "../../_ui/client";

export default function CustomerPage() {
  return (
    <Suspense>
      <Customer />
    </Suspense>
  );
}

type Kind = "interested" | "didnt_fit" | "general";
const KINDS: { value: Kind; label: string }[] = [
  { value: "interested", label: "Interested in item" },
  { value: "didnt_fit", label: "Did not fit" },
  { value: "general", label: "General" },
];

const blank = { firstName: "", lastName: "", email: "", phone: "", instagram: "", notes: "" };

function Customer() {
  const params = useSearchParams();
  const fromItem = params.get("p");
  // "Does Not Fit" on a product arrives with kind=didnt_fit.
  const startKind: Kind = params.get("kind") === "didnt_fit" ? "didnt_fit" : "interested";
  const { data } = useCatalogue();
  const [kind, setKind] = useState<Kind>(startKind);
  const [productId, setProductId] = useState(fromItem ?? "");
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // One key per form: a double tap or a retry finds the same record.
  const key = useRef(newKey());

  const dirty = !done && (Object.values(f).some((v) => v.trim()) || productId !== (fromItem ?? ""));
  useUnsavedGuard(dirty && !busy);

  const groups = useMemo(() => {
    const m = new Map<string, { id: string; title: string }[]>();
    for (const p of data?.products ?? []) {
      const c = p.productType?.trim() || "Other";
      m.set(c, [...(m.get(c) ?? []), { id: p.id, title: p.title }]);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [data]);

  const needsItem = kind !== "general";
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || (needsItem && !productId)) return;
    setBusy(true);
    setError(null);
    try {
      await api("/staff/api/enquiries", {
        body: { clientKey: key.current, kind, productId: needsItem ? productId : null, ...f },
      });
      setDone(true);
    } catch (err) {
      // Everything typed stays; submitting again reuses the same key.
      setError(
        err instanceof ApiError && err.code === "invalid"
          ? "Please check the email and number."
          : err instanceof ApiError
            ? err.message
            : "Not saved. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="sr-thanks">
        <h1 className="sr-title">Thank you</h1>
        <p>Your details have been saved.</p>
        <Link href="/staff" className="sr-btn sr-btn--primary">
          Done
        </Link>
        <button
          type="button"
          className="sr-btn"
          onClick={() => {
            key.current = newKey();
            setF(blank);
            setDone(false);
          }}
        >
          Add another
        </button>
      </div>
    );
  }

  return (
    <form className="sr-form" onSubmit={submit}>
      <h1 className="sr-title">Customer Details</h1>

      <label className="sr-field">
        <span>Reason</span>
        <select className="sr-input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      </label>

      {needsItem && (
        <label className="sr-field">
          <span>Item</span>
          <select
            className="sr-input"
            value={data ? productId : ""}
            disabled={!data}
            onChange={(e) => setProductId(e.target.value)}
            required
          >
            <option value="" disabled>
              {data ? "Choose an item" : "Loading…"}
            </option>
            {groups.map(([cat, items]) => (
              <optgroup key={cat} label={cat}>
                {items.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}

      <label className="sr-field">
        <span>First Name</span>
        <input className="sr-input" value={f.firstName} onChange={set("firstName")} maxLength={60} autoComplete="off" />
      </label>
      <label className="sr-field">
        <span>Last Name</span>
        <input className="sr-input" value={f.lastName} onChange={set("lastName")} maxLength={60} autoComplete="off" />
      </label>
      <label className="sr-field">
        <span>Email</span>
        <input
          className="sr-input"
          type="email"
          inputMode="email"
          value={f.email}
          onChange={set("email")}
          maxLength={254}
          autoComplete="off"
          autoCapitalize="none"
        />
      </label>
      <label className="sr-field">
        <span>Number</span>
        <input className="sr-input" type="tel" inputMode="tel" value={f.phone} onChange={set("phone")} maxLength={40} autoComplete="off" />
      </label>
      <label className="sr-field">
        <span>Instagram</span>
        <input
          className="sr-input"
          value={f.instagram}
          onChange={set("instagram")}
          maxLength={60}
          placeholder="@"
          autoComplete="off"
          autoCapitalize="none"
        />
      </label>
      <label className="sr-field">
        <span>Notes</span>
        <textarea className="sr-input sr-notes" value={f.notes} onChange={set("notes")} maxLength={2000} rows={6} />
      </label>

      {error && (
        <p className="sr-error" role="alert">
          {error}
        </p>
      )}
      <button className="sr-btn sr-btn--primary" disabled={busy || (needsItem && !productId)}>
        {busy ? "Saving…" : "Submit"}
      </button>
    </form>
  );
}
