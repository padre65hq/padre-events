"use client";

import { useState } from "react";

import type { ItemRequest } from "@/lib/popup-staff/records";

import { BoxDot } from "../../_ui/bits";
import { api, ApiError, usePoll, waited } from "../../_ui/client";

type Resp = { requests: ItemRequest[] };

/** Open item requests. "Done" closes one; nothing here changes Shopify stock. */
export default function Requests() {
  const { data, setData, error } = usePoll<Resp>("/staff/api/requests", 4000);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function close(id: string, action: "fulfil" | "cancel") {
    setBusy(id);
    setMsg(null);
    try {
      const r = await api<{ request: ItemRequest }>(`/staff/api/requests/${id}`, { body: { action } });
      setData((d) => (d ? { requests: d.requests.map((x) => (x.id === id ? r.request : x)) } : d));
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "Didn't go through. Try again.");
    } finally {
      setBusy(null);
    }
  }

  if (!data) return <p className="sr-muted">{error ? error.message : "Loading…"}</p>;
  const open = data.requests.filter((r) => r.status === "requested" || r.status === "fetching");

  return (
    <>
      <h1 className="sr-title">Requests</h1>
      {error && <p className="sr-stale">Connection problem — this list may be out of date.</p>}
      {msg && <p className="sr-error">{msg}</p>}
      {open.length === 0 ? (
        <p className="sr-empty">No open requests.</p>
      ) : (
        <ul className="sr-requests">
          {open.map((r) => (
            <li key={r.id} className="sr-request">
              <div className="sr-request__body">
                <span className="sr-request__product">{r.productTitle}</span>
                <span className="sr-request__variant">{r.variantTitle === "Default Title" ? "One size" : r.variantTitle}</span>
                <span className="sr-muted sr-small">
                  {waited(r.requestedAt) === "<1 min" ? "Just now" : `${waited(r.requestedAt)} ago`}
                </span>
              </div>
              <div className="sr-request__box">
                <BoxDot box={r.box} size={30} />
              </div>
              <button type="button" className="sr-btn sr-btn--primary sr-request__done" disabled={busy === r.id} onClick={() => close(r.id, "fulfil")}>
                Done
              </button>
              <button type="button" className="sr-link" disabled={busy === r.id} onClick={() => close(r.id, "cancel")}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
