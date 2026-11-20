"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useRef, useState } from "react";

import { Thumb, variantLabel } from "../../_ui/bits";
import { useCatalogue, type CatProduct } from "../../_ui/catalogue";
import { categoriesOf, categoryOf, coverOf, Tile, TileGrid } from "../../_ui/tiles";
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
  const [variantId, setVariantId] = useState("");
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // One key per form: a double tap or a retry finds the same record.
  const key = useRef(newKey());

  const dirty = !done && (Object.values(f).some((v) => v.trim()) || productId !== (fromItem ?? ""));
  useUnsavedGuard(dirty && !busy);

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
        body: {
          clientKey: key.current,
          kind,
          productId: needsItem ? productId : null,
          variantId: needsItem && variantId ? variantId : null,
          ...f,
        },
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
        <fieldset className="sr-field sr-fieldset">
          <legend>Item</legend>
          {data ? (
            <ItemPicker
              products={data.products}
              productId={productId}
              variantId={variantId}
              onProduct={(id) => {
                setProductId(id);
                setVariantId("");
              }}
              onVariant={setVariantId}
            />
          ) : (
            <p className="sr-muted">Loading…</p>
          )}
        </fieldset>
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

/**
 * Type → Product → Size, one tap each. Arriving from a product page starts at
 * the sizes. The size is optional ("Not sure").
 */
function ItemPicker({
  products,
  productId,
  variantId,
  onProduct,
  onVariant,
}: {
  products: CatProduct[];
  productId: string;
  variantId: string;
  onProduct: (id: string) => void;
  onVariant: (id: string) => void;
}) {
  const product = products.find((p) => p.id === productId) ?? null;
  const [type, setType] = useState<string | null>(product ? categoryOf(product) : null);

  if (product) {
    return (
      <div className="sr-stack sr-stack--tight">
        <div className="sr-chosen">
          <Thumb product={product} size={48} />
          <span className="sr-grow">{product.title}</span>
          <button
            type="button"
            className="sr-link"
            onClick={() => {
              setType(categoryOf(product));
              onProduct("");
            }}
          >
            Change
          </button>
        </div>
        <span className="sr-small sr-muted">Size</span>
        <TileGrid small>
          {product.variants.map((v) => (
            <Tile
              key={v.id}
              plain
              title={variantLabel(v)}
              selected={variantId === v.id}
              onClick={() => onVariant(variantId === v.id ? "" : v.id)}
            />
          ))}
          <Tile plain title="Not sure" selected={!variantId} onClick={() => onVariant("")} />
        </TileGrid>
      </div>
    );
  }

  if (type) {
    const items = products.filter((p) => categoryOf(p) === type);
    return (
      <div className="sr-stack sr-stack--tight">
        <button type="button" className="sr-back" onClick={() => setType(null)}>
          ‹ {type}
        </button>
        <TileGrid>
          {items.map((p) => (
            <Tile key={p.id} title={p.title} image={p.imageUrl} onClick={() => onProduct(p.id)} />
          ))}
        </TileGrid>
      </div>
    );
  }

  return (
    <TileGrid>
      {categoriesOf(products).map((name) => (
        <Tile
          key={name}
          title={name}
          image={coverOf(products.filter((p) => categoryOf(p) === name))}
          onClick={() => setType(name)}
        />
      ))}
    </TileGrid>
  );
}
