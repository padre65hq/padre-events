"use client";

import Link from "next/link";
import { useState } from "react";

import { BoxDot, Thumb, variantLabel } from "../../../_ui/bits";
import { reloadCatalogue, searchProducts, useCatalogue, type Box, type CatProduct } from "../../../_ui/catalogue";
import { api, ApiError } from "../../../_ui/client";

/**
 * Physical boxes at the pop-up, mapped to Shopify variants. One box per
 * variant. Setting a product's box applies it to every variant; a variant can
 * then be overridden on its own. Nothing here is sent to Shopify.
 */
export default function BoxMapping() {
  const { data } = useCatalogue();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  if (!data) return <p className="sr-muted sr-pad">Loading…</p>;

  let list = searchProducts(data.products, q);
  if (onlyUnassigned) list = list.filter((p) => p.variants.some((v) => !v.boxId));
  const unassigned = data.products.reduce((n, p) => n + p.variants.filter((v) => !v.boxId).length, 0);

  return (
    <div className="sr-stack">
      <Link href="/staff/setup" className="sr-back">
        ← Setup
      </Link>
      <h1 className="sr-h2">Map products to boxes</h1>
      {data.boxes.length === 0 && <p className="sr-warn">Add boxes in Setup first.</p>}
      <input className="sr-input sr-search" type="search" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
      <label className="sr-check">
        <input type="checkbox" checked={onlyUnassigned} onChange={(e) => setOnlyUnassigned(e.target.checked)} />
        Only show items without a box ({unassigned} variants)
      </label>
      <ul className="sr-list">
        {list.map((p) => (
          <li key={p.id} className="sr-card sr-card--flat">
            <ProductBoxes product={p} boxes={data.boxes} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ProductBoxes({ product, boxes, open, onToggle }: { product: CatProduct; boxes: Box[]; open: boolean; onToggle: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const ids = new Set(product.variants.map((v) => v.boxId));
  const common = ids.size === 1 ? [...ids][0] : undefined;

  async function assign(body: { productId: string } | { variantIds: string[] }, boxId: string) {
    setBusy(true);
    setError(null);
    try {
      await api("/staff/api/manager/assign", { body: { ...body, boxId: boxId || null } });
      await reloadCatalogue();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sr-stack sr-stack--tight">
      <button type="button" className="sr-prodrow" onClick={onToggle} aria-expanded={open}>
        <Thumb product={product} size={40} />
        <span className="sr-prodrow__body">
          <span className="sr-prodrow__title">{product.title}</span>
          <span className="sr-small">
            {common !== undefined ? <BoxDot box={common ? byId.get(common) : null} /> : <span className="sr-muted">Mixed boxes</span>}
          </span>
        </span>
        <span aria-hidden>{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <>
          <label className="sr-label">
            All {product.variants.length} variants
            <BoxSelect value={common ?? ""} boxes={boxes} disabled={busy} mixed={common === undefined} onChange={(b) => assign({ productId: product.id }, b)} />
          </label>
          <ul className="sr-list sr-list--compact">
            {product.variants.map((v) => (
              <li key={v.id} className="sr-row sr-row--between">
                <span>{variantLabel(v)}</span>
                <BoxSelect value={v.boxId ?? ""} boxes={boxes} disabled={busy} onChange={(b) => assign({ variantIds: [v.id] }, b)} />
              </li>
            ))}
          </ul>
          {error && <p className="sr-error">{error}</p>}
        </>
      )}
    </div>
  );
}

function BoxSelect({
  value,
  boxes,
  disabled,
  mixed,
  onChange,
}: {
  value: string;
  boxes: Box[];
  disabled: boolean;
  mixed?: boolean;
  onChange: (boxId: string) => void;
}) {
  return (
    <select className="sr-input sr-shrink" value={mixed ? "__mixed" : value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {mixed && (
        <option value="__mixed" disabled>
          Mixed — choose to set all
        </option>
      )}
      <option value="">Box not assigned</option>
      {boxes.map((b) => (
        <option key={b.id} value={b.id}>
          {b.label}
          {b.description ? ` — ${b.description}` : ""}
        </option>
      ))}
    </select>
  );
}
