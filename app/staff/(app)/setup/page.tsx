"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { BoxDot, useMe } from "../../_ui/bits";
import { reloadCatalogue, useCatalogue, type Box, type SyncStatus } from "../../_ui/catalogue";
import { ago, api, ApiError, clock } from "../../_ui/client";

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

export default function Setup() {
  const me = useMe();
  return (
    <div className="sr-stack">
      <h1 className="sr-h2">Setup</h1>
      <PopupPanel />
      <BoxesPanel />
      <section className="sr-card">
        <h2 className="sr-h3">Customer details</h2>
        <a className="sr-btn sr-btn--block" href="/staff/api/enquiries/export" download>
          Download customer details (CSV)
        </a>
        <p className="sr-small sr-muted">Contains customer details. Only this page links to it.</p>
      </section>
      <section className="sr-card">
        <h2 className="sr-h3">Taking payment</h2>
        <p className="sr-small">
          Sales happen in Shopify POS. Switch to the POS app yourself — this tool has no POS button, because Shopify
          provides no supported way to open POS from a web page.
        </p>
      </section>
      {me.space === "demo" && <DemoPanel />}
    </div>
  );
}

function PopupPanel() {
  const { data } = useCatalogue();
  const me = useMe();
  const now = useNow(10_000);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [locations, setLocations] = useState<{ id: string; name: string }[] | null>(null);
  const s = status ?? data?.status ?? null;

  async function run(label: string, fn: () => Promise<{ status: SyncStatus; result?: unknown; refresh?: unknown }>) {
    setBusy(label);
    setMsg(null);
    try {
      const r = await fn();
      setStatus(r.status);
      const res = (r.result ?? r.refresh) as { ok: boolean; busy?: boolean; error?: string } | null | undefined;
      if (res && !res.ok) setMsg({ ok: false, text: res.busy ? "A refresh is already running — try again in a moment." : `Shopify: ${res.error}` });
      else setMsg({ ok: true, text: "Done." });
      void reloadCatalogue();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Didn't go through." });
    } finally {
      setBusy(null);
    }
  }

  const loadLocations = async () => {
    setBusy("loc");
    setMsg(null);
    try {
      const r = await api<{ locations: { id: string; name: string; isActive: boolean }[] }>("/staff/api/manager/locations");
      setLocations(r.locations);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Couldn't load locations." });
    } finally {
      setBusy(null);
    }
  };

  if (!s) return <p className="sr-muted">Loading…</p>;
  return (
    <section className="sr-card sr-form">
      <h2 className="sr-h3">Pop-up</h2>
      {!s.shopifyConnected && (
        <div className="sr-banner sr-banner--warn">Shopify credentials aren&rsquo;t set on the server yet. Try Demo mode meanwhile.</div>
      )}
      <label className="sr-switch">
        <input
          type="checkbox"
          checked={s.popupActive}
          disabled={busy !== null || !s.locationId}
          onChange={(e) =>
            run("active", () => api("/staff/api/manager/settings", { method: "PATCH", body: { popupActive: e.target.checked } }))
          }
        />
        <span>
          <strong>Pop-up active</strong>
          <br />
          <span className="sr-small sr-muted">On: stock refreshes from Shopify about once a minute. Turn off after the event.</span>
        </span>
      </label>
      <dl className="sr-dl">
        <dt>Location</dt>
        <dd>{s.locationName ?? "Not chosen"}</dd>
        <dt>Stock updated</dt>
        <dd>
          {s.stockSyncedAt ? `${clock(s.stockSyncedAt)} (${ago(s.stockSyncedAt, now)})` : "never"}
        </dd>
        <dt>Catalogue</dt>
        <dd>{s.catalogueSyncedAt ? ago(s.catalogueSyncedAt, now) : "never synced"}</dd>
      </dl>
      {s.stockError && <div className="sr-banner sr-banner--stop">Last stock refresh failed: {s.stockError}</div>}
      {s.catalogueError && <div className="sr-banner sr-banner--stop">Last catalogue sync failed: {s.catalogueError}</div>}
      {s.stale && !s.stockError && <div className="sr-banner sr-banner--warn">{s.staleReason}</div>}

      <div className="sr-row">
        <button
          type="button"
          className="sr-btn sr-btn--grow"
          disabled={busy !== null || !s.locationId}
          onClick={() => run("refresh", () => api("/staff/api/manager/refresh", { body: { catalogue: false } }))}
        >
          {busy === "refresh" ? "Refreshing…" : "Refresh stock now"}
        </button>
        <button
          type="button"
          className="sr-btn sr-btn--grow"
          disabled={busy !== null || !s.shopifyConnected}
          onClick={() => run("cat", () => api("/staff/api/manager/refresh", { body: { catalogue: true } }))}
        >
          {busy === "cat" ? "Syncing…" : "Sync products + stock"}
        </button>
      </div>

      {locations ? (
        <label className="sr-label">
          Shopify location used by the pop-up
          <select
            className="sr-input"
            value={s.locationId ?? ""}
            disabled={busy !== null}
            onChange={(e) => {
              const loc = locations.find((l) => l.id === e.target.value);
              if (loc) run("setloc", () => api("/staff/api/manager/settings", { method: "PATCH", body: { location: { id: loc.id, name: loc.name } } }));
            }}
          >
            <option value="" disabled>
              Choose…
            </option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <button type="button" className="sr-btn sr-btn--block" disabled={busy !== null || (!s.shopifyConnected && me.space !== "demo")} onClick={loadLocations}>
          {s.locationId ? "Change location" : "Choose Shopify location"}
        </button>
      )}
      {msg && <p className={msg.ok ? "sr-ok" : "sr-error"}>{msg.text}</p>}
    </section>
  );
}

function BoxesPanel() {
  const [boxes, setBoxes] = useState<Box[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | "new" | null>(null);

  useEffect(() => {
    api<{ boxes: Box[] }>("/staff/api/manager/boxes")
      .then((r) => setBoxes(r.boxes))
      .catch((e) => setError(e instanceof ApiError ? e.message : "Couldn't load boxes."));
  }, []);

  async function save(id: string | null, v: { label: string; colour: string; description: string }) {
    const r = await api<{ boxes: Box[] }>(id ? `/staff/api/manager/boxes/${id}` : "/staff/api/manager/boxes", {
      method: id ? "PATCH" : "POST",
      body: v,
    });
    setBoxes(r.boxes);
    setEditing(null);
    void reloadCatalogue();
  }
  async function remove(id: string) {
    if (!confirm("Delete this box? Its items will show “Box not assigned”.")) return;
    const r = await api<{ boxes: Box[] }>(`/staff/api/manager/boxes/${id}`, { method: "DELETE", body: { confirm: true } });
    setBoxes(r.boxes);
    setEditing(null);
    void reloadCatalogue();
  }

  return (
    <section className="sr-card">
      <div className="sr-row sr-row--between">
        <h2 className="sr-h3">Boxes</h2>
        <Link href="/staff/setup/boxes" className="sr-linkbtn">
          Map products to boxes →
        </Link>
      </div>
      {error && <p className="sr-error">{error}</p>}
      <ul className="sr-list sr-list--compact">
        {(boxes ?? []).map((b) =>
          editing === b.id ? (
            <li key={b.id}>
              <BoxEditor initial={b} onSave={(v) => save(b.id, v)} onCancel={() => setEditing(null)} onDelete={() => remove(b.id)} />
            </li>
          ) : (
            <li key={b.id}>
              <button type="button" className="sr-boxrow" onClick={() => setEditing(b.id)}>
                <BoxDot box={b} size={26} />
                <span className="sr-small sr-muted">{b.description}</span>
              </button>
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <BoxEditor
          initial={{ label: `Box ${(boxes?.length ?? 0) + 1}`, colour: "#888888", description: "" }}
          onSave={(v) => save(null, v)}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <button type="button" className="sr-btn sr-btn--block" onClick={() => setEditing("new")}>
          + Add box
        </button>
      )}
    </section>
  );
}

function BoxEditor({
  initial,
  onSave,
  onCancel,
  onDelete,
}: {
  initial: { label: string; colour: string; description: string | null };
  onSave: (v: { label: string; colour: string; description: string }) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [v, setV] = useState({ label: initial.label, colour: initial.colour, description: initial.description ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="sr-form sr-boxedit">
      <div className="sr-row">
        <input
          type="color"
          className="sr-colour"
          value={v.colour}
          onChange={(e) => setV({ ...v, colour: e.target.value })}
          aria-label="Box colour"
        />
        <input className="sr-input sr-grow" value={v.label} maxLength={24} onChange={(e) => setV({ ...v, label: e.target.value })} aria-label="Label" />
      </div>
      <input
        className="sr-input"
        placeholder="Description (optional)"
        value={v.description}
        maxLength={200}
        onChange={(e) => setV({ ...v, description: e.target.value })}
      />
      {error && <p className="sr-error">{error}</p>}
      <div className="sr-row">
        <button
          type="button"
          className="sr-btn sr-btn--primary sr-btn--grow"
          disabled={busy || !v.label.trim()}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onSave(v);
            } catch (e) {
              setError(e instanceof ApiError ? e.message : "Not saved.");
              setBusy(false);
            }
          }}
        >
          Save
        </button>
        <button type="button" className="sr-btn" onClick={onCancel}>
          Cancel
        </button>
        {onDelete && (
          <button type="button" className="sr-btn sr-btn--danger" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}

function DemoPanel() {
  const { data } = useCatalogue();
  const [busy, setBusy] = useState(false);
  const outage = data?.status.demoOutage ?? false;
  return (
    <section className="sr-card sr-form">
      <h2 className="sr-h3">Demo controls</h2>
      <label className="sr-switch">
        <input
          type="checkbox"
          checked={outage}
          disabled={busy}
          onChange={async (e) => {
            setBusy(true);
            await api("/staff/api/manager/settings", { method: "PATCH", body: { demoOutage: e.target.checked } }).catch(() => {});
            await api("/staff/api/manager/refresh", { body: { catalogue: false } }).catch(() => {});
            await reloadCatalogue();
            setBusy(false);
          }}
        />
        <span>
          <strong>Simulate a Shopify outage</strong>
          <br />
          <span className="sr-small sr-muted">Refreshes fail, and stock is marked stale everywhere.</span>
        </span>
      </label>
      <button
        type="button"
        className="sr-btn sr-btn--block"
        disabled={busy}
        onClick={async () => {
          if (!confirm("Reset all demo data to the starting sample?")) return;
          setBusy(true);
          await api("/staff/api/manager/demo-reset", { body: { confirm: true } }).catch(() => {});
          await reloadCatalogue();
          setBusy(false);
        }}
      >
        Reset demo data
      </button>
    </section>
  );
}
