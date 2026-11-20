"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useRef, useState } from "react";

import { BoxDot, priceOf, stockText, Thumb, variantLabel } from "../../_ui/bits";
import { useCatalogue, type Box, type CatProduct, type CatVariant } from "../../_ui/catalogue";
import { api, ApiError, clock, newKey } from "../../_ui/client";

export default function StockPage() {
  return (
    <Suspense>
      <Stock />
    </Suspense>
  );
}

const OTHER = "Other";
const categoryOf = (p: CatProduct) => p.productType?.trim() || OTHER;
const href = (c?: string | null, p?: string | null, f?: string | null) => {
  const sp = new URLSearchParams();
  if (c) sp.set("c", c);
  if (f) sp.set("f", f);
  if (p) sp.set("p", p);
  return `/staff/stock${sp.size ? `?${sp}` : ""}`;
};

/**
 * Colours are separate products named "Famara Tee - Marl Grey", so the part
 * before the dash is the style and the rest is the colour.
 */
const SPLIT = /\s+[-–—]\s+/;
const familyOf = (p: CatProduct) => p.title.split(SPLIT)[0].trim();
const colourOf = (p: CatProduct) => p.title.split(SPLIT).slice(1).join(" – ").trim() || p.title;

/** Category → style → colour → sizes. Each step is one tap; a style with one colour skips a step. */
function Stock() {
  const params = useSearchParams();
  const { data, error } = useCatalogue();
  const c = params.get("c");
  const pId = params.get("p");
  const fam = params.get("f");
  const boxes = useMemo(() => new Map((data?.boxes ?? []).map((b) => [b.id, b])), [data]);

  if (!data) return <p className="sr-muted">{error ? error.message : "Loading…"}</p>;
  if (data.products.length === 0) return <p className="sr-muted">No products yet.</p>;

  const stale = data.status.stale ? (
    <p className="sr-stale">
      Stock may be out of date{data.status.stockSyncedAt ? ` — last updated ${clock(data.status.stockSyncedAt)}` : ""}.
    </p>
  ) : null;

  const product = pId ? data.products.find((p) => p.id === pId) : null;
  if (product) {
    const siblings = data.products.filter(
      (p) => categoryOf(p) === categoryOf(product) && familyOf(p) === familyOf(product),
    );
    const back =
      siblings.length > 1
        ? { to: href(categoryOf(product), null, familyOf(product)), label: familyOf(product) }
        : { to: href(categoryOf(product)), label: categoryOf(product) };
    return (
      <>
        <Link href={back.to} className="sr-back">
          ‹ {back.label}
        </Link>
        {stale}
        <ProductView product={product} boxes={boxes} />
      </>
    );
  }

  const categories = [...new Set(data.products.map(categoryOf))].sort((a, b) =>
    a === OTHER ? 1 : b === OTHER ? -1 : a.localeCompare(b),
  );
  // One category only: go straight to its products.
  const cat = c ?? (categories.length === 1 ? categories[0] : null);

  if (!cat) {
    return (
      <>
        <h1 className="sr-title">Stock</h1>
        {stale}
        <ul className="sr-choices">
          {categories.map((name) => (
            <li key={name}>
              <Link href={href(name)} className="sr-choice">
                {name}
              </Link>
            </li>
          ))}
        </ul>
      </>
    );
  }

  const inCat = data.products.filter((p) => categoryOf(p) === cat);

  // A style with several colours: pick the colour.
  if (fam) {
    const colours = inCat.filter((p) => familyOf(p) === fam);
    return (
      <>
        <Link href={href(cat)} className="sr-back">
          ‹ {cat}
        </Link>
        <h1 className="sr-title">{fam}</h1>
        {stale}
        <ul className="sr-choices">
          {colours.map((p) => (
            <li key={p.id}>
              <Link href={href(cat, p.id)} className="sr-choice sr-choice--product">
                <Thumb product={p} size={48} />
                <span className="sr-grow">{colourOf(p)}</span>
                <span className="sr-price">{priceOf(p)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </>
    );
  }

  const families = new Map<string, CatProduct[]>();
  for (const p of inCat) families.set(familyOf(p), [...(families.get(familyOf(p)) ?? []), p]);
  return (
    <>
      {categories.length > 1 && (
        <Link href={href()} className="sr-back">
          ‹ Stock
        </Link>
      )}
      <h1 className="sr-title">{cat}</h1>
      {stale}
      <ul className="sr-choices">
        {[...families.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, items]) => (
            <li key={name}>
              <Link
                href={items.length > 1 ? href(cat, null, name) : href(cat, items[0].id)}
                className="sr-choice sr-choice--product"
              >
                <Thumb product={items[0]} size={48} />
                <span className="sr-grow">
                  {items.length > 1 ? name : items[0].title}
                  {items.length > 1 && <span className="sr-sub">{items.length} colours</span>}
                </span>
                <span className="sr-price">{priceOf(items[0])}</span>
              </Link>
            </li>
          ))}
      </ul>
    </>
  );
}

function ProductView({ product, boxes }: { product: CatProduct; boxes: Map<string, Box> }) {
  const ids = new Set(product.variants.map((v) => v.boxId));
  const shared = ids.size === 1 ? [...ids][0] : undefined;
  const price = priceOf(product);

  return (
    <article className="sr-product">
      <header className="sr-product__head">
        <Thumb product={product} size={72} />
        <div className="sr-grow">
          <h1 className="sr-title sr-title--product">{product.title}</h1>
          {price && <p className="sr-price">{price}</p>}
        </div>
        {shared !== undefined && (
          <div className="sr-product__box">
            <BoxDot box={shared ? boxes.get(shared) : null} size={26} />
          </div>
        )}
      </header>

      <ul className="sr-sizes">
        {product.variants.map((v) => (
          <SizeRow key={v.id} product={product} v={v} box={shared === undefined ? (v.boxId ? boxes.get(v.boxId) : null) : undefined} />
        ))}
      </ul>

      <div className="sr-pair">
        <Link href={`/staff/customer?p=${encodeURIComponent(product.id)}`} className="sr-btn sr-btn--primary">
          Register Customer Interest
        </Link>
        <Link
          href={`/staff/customer?p=${encodeURIComponent(product.id)}&kind=didnt_fit`}
          className="sr-btn sr-btn--dark"
        >
          Does Not Fit
        </Link>
      </div>
    </article>
  );
}

/** One size: stock, and a Request button that sends it to the Requests list. */
function SizeRow({ product, v, box }: { product: CatProduct; v: CatVariant; box: Box | null | undefined }) {
  const key = useRef(newKey());
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");
  const st = stockText(v);

  async function request() {
    setState("sending");
    try {
      await api("/staff/api/requests", { body: { clientKey: key.current, productId: product.id, variantId: v.id } });
      key.current = newKey();
      setState("sent");
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "Not sent.");
      setState("error");
    }
  }

  return (
    <li className="sr-size">
      <span className="sr-size__name">{variantLabel(v)}</span>
      <span className={`sr-size__stock sr-size__stock--${st.tone}`}>{st.text}</span>
      {box !== undefined && <BoxDot box={box} />}
      {state === "sent" ? (
        <button type="button" className="sr-btn sr-btn--small sr-btn--done" onClick={() => setState("idle")}>
          Requested ✓
        </button>
      ) : (
        <button type="button" className="sr-btn sr-btn--small" disabled={state === "sending"} onClick={request}>
          {state === "sending" ? "…" : state === "error" ? "Retry" : "Request"}
        </button>
      )}
      {state === "error" && <span className="sr-size__err">{msg}</span>}
    </li>
  );
}
