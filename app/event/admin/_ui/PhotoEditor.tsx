"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError } from "../../_ui/client";
import TagOverlay, { type OverlayTag } from "../../_ui/TagOverlay";
import admin from "../admin.module.css";

type PersonTag = { id: string; guest_id: string; label: string; first_name: string; last_name: string; x: number; y: number; dx: number; dy: number };
type ProductTag = { id: string; product_id: string; name: string; url: string; x: number; y: number; dx: number; dy: number };
type Photo = {
  id: string;
  status: string;
  processing: string;
  width: number;
  height: number;
  original_filename: string | null;
  editorial_rank: number | null;
  no_tags_ack: boolean;
  preview: string | null;
  kind: string;
  uploader_label: string | null;
  reject_reason: string | null;
  people: PersonTag[];
  products: ProductTag[];
  nav: { prev: string | null; next: string | null; pos: number; total: number };
};
type Guest = { id: string; label: string; full_name: string };
type Product = { id: string; name: string; url: string; active: boolean };

/**
 * Click (or tap) where someone is, pick who it is. Positions are stored as
 * fractions of the photo, so they line up at any screen size. Keyboard users
 * can place a tag in the centre and adjust later by tagging again.
 */
export default function PhotoEditor({ id, filter = "all" }: { id: string; filter?: string }) {
  const router = useRouter();
  const [p, setP] = useState<Photo | null>(null);
  const [error, setError] = useState("");
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const [kind, setKind] = useState<"person" | "product">("person");
  const [q, setQ] = useState("");
  const [guests, setGuests] = useState<Guest[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [pq, setPq] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const productSearch = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const fresh = await api<Photo>(`/event/api/admin/photos/${id}?filter=${filter}`);
      // Publishing takes a photo out of the Drafts list; keep the neighbours it
      // had there, so Next still goes on to the next draft.
      setP((cur) => (fresh.nav.pos === 0 && cur?.id === fresh.id ? { ...fresh, nav: cur.nav } : fresh));
      setError("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t load this photo.");
    }
  }, [id, filter]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    load();
    api<{ products: Product[] }>("/event/api/admin/products")
      .then((r) => setProducts(r.products.filter((x) => x.active)))
      .catch(() => {});
  }, [load]);

  useEffect(() => {
    if (!q.trim()) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api<{ results: Guest[] }>(`/event/api/admin/people?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => setGuests(r.results))
        .catch(() => {});
    }, 150);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  const act = async (fn: () => Promise<unknown>, done = "") => {
    setBusy(true);
    setNotice("");
    try {
      await fn();
      if (done) setNotice(done);
      await load();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const place = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPoint({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
    setQ("");
    setPq("");
    setGuests([]);
  };

  // Whenever the new-tag panel opens or switches kind, the cursor goes to its search box.
  const open = point !== null;
  useEffect(() => {
    if (open) (kind === "product" ? productSearch : search).current?.focus();
  }, [open, kind, point]);

  const tag = (body: Record<string, unknown>) =>
    act(async () => {
      await api(`/event/api/admin/photos/${id}/tags`, { body: { ...body, x: point!.x, y: point!.y } });
      setPoint(null);
      setQ("");
      setGuests([]);
    });

  /** Creates a profile from the typed name, then tags them here. */
  const addPerson = (name: string) => {
    const n = name.trim().replace(/\s+/g, " ");
    if (!n || !confirm(`Create a new profile for “${n}” and tag them in this photo?`)) return;
    act(async () => {
      const g = await api<{ id: string }>("/event/api/admin/people", { body: { name: n } });
      await api(`/event/api/admin/photos/${id}/tags`, { body: { kind: "person", guestId: g.id, x: point!.x, y: point!.y } });
      setPoint(null);
      setQ("");
      setGuests([]);
    }, `Added ${n} as a new profile and tagged them. Give them a code from Guests when they need to sign in.`);
  };

  const overlay: OverlayTag[] = p
    ? [
        ...p.people.map((t) => ({ key: t.id, kind: "person" as const, label: t.label, x: t.x, y: t.y, dx: t.dx, dy: t.dy })),
        ...p.products.map((t) => ({ key: t.id, kind: "product" as const, label: t.name, x: t.x, y: t.y, dx: t.dx, dy: t.dy })),
      ]
    : [];

  /** Saves a label's new place; the photo reloads with the stored (clamped) position. */
  const moveLabel = (t: OverlayTag, dx: number, dy: number) => {
    setP((cur) =>
      cur
        ? {
            ...cur,
            people: cur.people.map((x) => (x.id === t.key ? { ...x, dx, dy } : x)),
            products: cur.products.map((x) => (x.id === t.key ? { ...x, dx, dy } : x)),
          }
        : cur,
    );
    act(() => api(`/event/api/admin/tags/${t.key}`, { body: { kind: t.kind, dx, dy } }));
  };

  const nudge = (t: OverlayTag, ddx: number, ddy: number) => moveLabel(t, t.dx + ddx, t.dy + ddy);

  /** Moves a tag's dot; its label box stays put on the photo. */
  const moveDot = (t: OverlayTag, x: number, y: number) => {
    const shift = <T extends { id: string; x: number; y: number; dx: number; dy: number }>(x0: T): T =>
      x0.id === t.key ? { ...x0, x, y, dx: x0.x + x0.dx - x, dy: x0.y + x0.dy - y } : x0;
    setP((cur) => (cur ? { ...cur, people: cur.people.map(shift), products: cur.products.map(shift) } : cur));
    act(() => api(`/event/api/admin/tags/${t.key}`, { body: { kind: t.kind, x, y } }));
  };

  // Product search: every word typed must appear in the name (accents and case ignored).
  const fold = (v: string) => v.toLowerCase().normalize("NFKD").replace(/\p{M}+/gu, "");
  const words = fold(pq).split(/[^a-z0-9*]+/).filter(Boolean);
  const productMatches = products.filter((pr) => words.every((w) => fold(pr.name).includes(w)));

  const href = (photo: string) => `/event/admin/photos/${photo}?filter=${filter}`;
  const prevId = p?.nav.prev ?? null;
  const nextId = p?.nav.next ?? null;

  // ← and → step through the photos, unless you are typing or placing a tag.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (point || e.altKey || e.ctrlKey || e.metaKey) return;
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable]")) return;
      const to = e.key === "ArrowLeft" ? prevId : e.key === "ArrowRight" ? nextId : null;
      if (to) router.push(`/event/admin/photos/${to}?filter=${filter}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [point, prevId, nextId, filter, router]);

  if (error) return <p className={styles.error}>{error}</p>;
  if (!p) return <Loader label="Loading photo" large />;

  const tagCount = p.people.length + p.products.length;
  const canPublish = p.processing === "ready" && (tagCount > 0 || p.no_tags_ack);

  return (
    <>
      <div className={admin.toolbar}>
        <Link className={styles.iconBtn} href={`/event/admin/photos?filter=${filter}`}>
          ← Photos
        </Link>
        {p.nav.total > 0 && (
          <span className={admin.small}>
            {p.nav.pos} of {p.nav.total}
          </span>
        )}
        <span className={admin.small} style={{ wordBreak: "break-all" }}>
          {p.original_filename}
        </span>
        <span className={`${admin.badge} ${p.status === "published" ? admin.badgeOk : p.status === "rejected" ? admin.badgeWarn : ""}`}>
          {p.status === "published"
            ? "Published"
            : p.status === "rejected"
              ? "Rejected"
              : p.kind === "guest"
                ? "Guest upload · needs approval"
                : "Draft"}
        </span>
        {p.uploader_label && <span className={admin.small}>Uploaded by {p.uploader_label}</span>}
      </div>

      <div className={admin.editor}>
        <div>
          <div className={admin.canvas} onClick={place} role="presentation" style={{ aspectRatio: `${p.width} / ${p.height}`, maxWidth: `calc(80svh * ${p.width / p.height})` }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL */}
            {p.preview && <img src={p.preview} alt={p.original_filename ?? "Photo"} width={p.width} height={p.height} draggable={false} />}
            <TagOverlay tags={overlay} onMove={moveLabel} onMoveDot={moveDot} linkProducts={false} />
            {prevId && (
              <Link className={`${admin.step} ${admin.stepPrev}`} href={href(prevId)} aria-label="Previous photo" title="Previous photo (←)" onClick={(e) => e.stopPropagation()}>
                ‹
              </Link>
            )}
            {nextId && (
              <Link className={`${admin.step} ${admin.stepNext}`} href={href(nextId)} aria-label="Next photo" title="Next photo (→)" onClick={(e) => e.stopPropagation()}>
                ›
              </Link>
            )}
            {point && (
              <span className={`${admin.pin} ${admin.pinNew}`} style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}>
                <i />
              </span>
            )}
          </div>
          <div className={admin.toolbar} style={{ marginTop: 8, marginBottom: 0 }}>
            <button
              className={`${styles.btn} ${admin.mini}`}
              disabled={busy || p.processing !== "ready"}
              title="Turn the photo a quarter turn to the left. Tags turn with it."
              onClick={() => act(() => api(`/event/api/admin/photos/${id}`, { body: { action: "rotate", degrees: -90 } }), "Rotated.")}
            >
              ↺ Rotate left
            </button>
            <button
              className={`${styles.btn} ${admin.mini}`}
              disabled={busy || p.processing !== "ready"}
              title="Turn the photo a quarter turn to the right. Tags turn with it."
              onClick={() => act(() => api(`/event/api/admin/photos/${id}`, { body: { action: "rotate", degrees: 90 } }), "Rotated.")}
            >
              Rotate right ↻
            </button>
            {busy && <Loader label="Saving" />}
          </div>
          <p className={admin.small} style={{ marginTop: 8 }}>
            Click on someone to tag them. Drag a dot to move the tag, or a label to move just the label.{" "}
            <button className={styles.linkBtn} style={{ minHeight: 28, fontSize: 12 }} onClick={() => setPoint({ x: 0.5, y: 0.5 })}>
              Or place a tag in the middle
            </button>
          </p>
        </div>

        <aside className={admin.side}>
          {point && (
            <section className={admin.panel} aria-label="New tag">
              <div className={styles.row}>
                <button className={`${styles.btn} ${admin.mini} ${kind === "person" ? styles.btnPrimary : ""}`} onClick={() => setKind("person")}>
                  Person
                </button>
                <button
                  className={`${styles.btn} ${admin.mini} ${kind === "product" ? styles.btnPrimary : ""}`}
                  onClick={() => setKind("product")}
                >
                  Product
                </button>
                <button className={`${styles.btn} ${admin.mini}`} onClick={() => setPoint(null)}>
                  Cancel
                </button>
              </div>
              {kind === "person" ? (
                <>
                  <form
                    className={admin.searchRow}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (guests.length === 1) tag({ kind: "person", guestId: guests[0].id });
                    }}
                  >
                    <input
                      ref={search}
                      className={styles.input}
                      style={{ minHeight: 40, fontSize: 15 }}
                      placeholder="Search people"
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                      aria-label="Search people"
                    />
                    <button className={`${styles.btn} ${admin.mini}`}>Search</button>
                  </form>
                  {q.trim() && (
                    <div className={admin.options}>
                      {guests.map((g) => (
                        <button key={g.id} disabled={busy} onClick={() => tag({ kind: "person", guestId: g.id })}>
                          {g.full_name} <span className={admin.small}>· shown as {g.label}</span>
                        </button>
                      ))}
                      {guests.length === 0 && <p className={admin.small} style={{ padding: 8 }}>No one called that yet.</p>}
                      <button disabled={busy} onClick={() => addPerson(q)}>
                        + Add “{q.trim()}” as a new profile
                      </button>
                    </div>
                  )}
                </>
              ) : products.length ? (
                <>
                  <form
                    className={admin.searchRow}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (productMatches.length === 1) tag({ kind: "product", productId: productMatches[0].id });
                    }}
                  >
                    <input
                      ref={productSearch}
                      className={styles.input}
                      style={{ minHeight: 40, fontSize: 15 }}
                      placeholder="Search products"
                      value={pq}
                      onChange={(e) => setPq(e.target.value)}
                      aria-label="Search products"
                    />
                    <button className={`${styles.btn} ${admin.mini}`}>Search</button>
                  </form>
                  <div className={admin.options}>
                    {productMatches.map((pr) => (
                      <button key={pr.id} disabled={busy} onClick={() => tag({ kind: "product", productId: pr.id })}>
                        {pr.name}
                      </button>
                    ))}
                    {productMatches.length === 0 && <p className={admin.small} style={{ padding: 8 }}>No product matches “{pq.trim()}”.</p>}
                  </div>
                </>
              ) : (
                <p className={admin.small}>
                  No products yet. <Link className={styles.linkBtn} href="/event/admin/products">Add products</Link>
                </p>
              )}
            </section>
          )}

          <section className={admin.panel}>
            <h2 className={styles.sectionTitle}>Tagged ({tagCount})</h2>
            {tagCount === 0 && <p className={admin.small}>Nobody yet.</p>}
            <ul className={styles.tagList}>
              {p.people.map((t) => (
                <li key={t.id}>
                  ● {t.first_name} {t.last_name} <span className={admin.small}>({t.label})</span>
                  <Nudge onNudge={(dx, dy) => nudge(overlay.find((o) => o.key === t.id)!, dx, dy)} />
                  <button className={styles.linkBtn} style={{ minHeight: 28, fontSize: 12 }} disabled={busy} onClick={() => act(() => api(`/event/api/admin/tags/${t.id}?kind=person`, { method: "DELETE" }))}>
                    Remove
                  </button>
                </li>
              ))}
              {p.products.map((t) => (
                <li key={t.id}>
                  ◆ {t.name}
                  <Nudge onNudge={(dx, dy) => nudge(overlay.find((o) => o.key === t.id)!, dx, dy)} />
                  <button className={styles.linkBtn} style={{ minHeight: 28, fontSize: 12 }} disabled={busy} onClick={() => act(() => api(`/event/api/admin/tags/${t.id}?kind=product`, { method: "DELETE" }))}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
            <label className={admin.small}>
              <input
                type="checkbox"
                checked={p.no_tags_ack}
                disabled={busy}
                onChange={(e) => act(() => api(`/event/api/admin/photos/${id}`, { body: { action: "no_tags", value: e.target.checked } }))}
              />{" "}
              No people or products to tag
            </label>
          </section>

          <section className={admin.panel}>
            <label className={admin.small}>
              Running order{" "}
              <input
                className={admin.rankInput}
                type="number"
                min={1}
                defaultValue={p.editorial_rank ?? ""}
                key={p.editorial_rank ?? "none"}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  const rank = v === "" ? null : Number(v);
                  if (rank !== p.editorial_rank) act(() => api(`/event/api/admin/photos/${id}`, { body: { action: "rank", rank } }), "Saved.");
                }}
              />
            </label>
            {p.status === "published" ? (
              <button className={styles.btn} disabled={busy} onClick={() => act(() => api(`/event/api/admin/photos/${id}`, { body: { action: "unpublish" } }), "Unpublished.")}>
                Unpublish
              </button>
            ) : (
              <button
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={busy || !canPublish}
                onClick={() => act(() => api(`/event/api/admin/photos/${id}`, { body: { action: "publish" } }), "Published. Guests will see it within a few minutes.")}
              >
                Publish
              </button>
            )}
            {p.status === "published" && nextId && (
              <Link className={`${styles.btn} ${styles.btnPrimary}`} href={href(nextId)}>
                Next photo →
              </Link>
            )}
            {!canPublish && p.status !== "published" && <p className={admin.small}>Tag someone, or tick “No people or products to tag”, to publish.</p>}
            {p.kind === "guest" && (p.status === "pending_review" || p.status === "unpublished") && (
              <button
                className={styles.btn}
                disabled={busy}
                onClick={() => {
                  const reason = window.prompt(`Reject this photo? ${p.uploader_label ?? "The guest"} will be told. Add a reason (optional):`, "");
                  if (reason === null) return;
                  act(() => api(`/event/api/admin/photos/${id}`, { body: { action: "reject", reason: reason.trim() || undefined } }), "Rejected.");
                }}
              >
                Reject
              </button>
            )}
            {p.status === "rejected" && p.reject_reason && <p className={admin.small}>Reason given: {p.reject_reason}</p>}
            <button
              className={`${styles.btn} ${admin.mini}`}
              disabled={busy}
              onClick={async () => {
                if (!confirm("Delete this photo and every stored copy? This can’t be undone.")) return;
                await act(() => api(`/event/api/admin/photos/${id}`, { body: { action: "delete" } }));
                window.location.assign("/event/admin/photos");
              }}
            >
              Delete photo
            </button>
            {busy && <Loader label="Saving" />}
            {notice && (
              <p className={admin.small} role="status">
                {notice}
              </p>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}

/** Moves a label box a step at a time, for keyboards and precise placement. */
function Nudge({ onNudge }: { onNudge: (dx: number, dy: number) => void }) {
  const step = 0.03;
  return (
    <span className={admin.nudge} aria-label="Move label">
      <button type="button" aria-label="Move label left" onClick={() => onNudge(-step, 0)}>
        ←
      </button>
      <button type="button" aria-label="Move label up" onClick={() => onNudge(0, -step)}>
        ↑
      </button>
      <button type="button" aria-label="Move label down" onClick={() => onNudge(0, step)}>
        ↓
      </button>
      <button type="button" aria-label="Move label right" onClick={() => onNudge(step, 0)}>
        →
      </button>
    </span>
  );
}
