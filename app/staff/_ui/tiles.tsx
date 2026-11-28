"use client";

import Link from "next/link";

import type { CatProduct } from "./catalogue";

/**
 * Shared by Stock and Customer Details: how products group into types and
 * styles, and the picture tiles used to choose between them.
 */

export const OTHER = "Other";
export const categoryOf = (p: CatProduct) => p.productType?.trim() || OTHER;

/** Colours are separate products ("Famara Tee - Marl Grey"): before the dash is the style. */
const SPLIT = /\s+[-–—]\s+/;
export const familyOf = (p: CatProduct) => p.title.split(SPLIT)[0].trim();
export const colourOf = (p: CatProduct) => p.title.split(SPLIT).slice(1).join(" – ").trim() || p.title;

export function categoriesOf(products: CatProduct[]): string[] {
  return [...new Set(products.map(categoryOf))].sort((a, b) =>
    a === OTHER ? 1 : b === OTHER ? -1 : a.localeCompare(b),
  );
}

/** First picture in a group, to stand for it on its tile. */
export const coverOf = (items: CatProduct[]) => items.find((p) => p.imageUrl)?.imageUrl ?? null;

export function familiesOf(products: CatProduct[]): [string, CatProduct[]][] {
  const m = new Map<string, CatProduct[]>();
  for (const p of products) m.set(familyOf(p), [...(m.get(familyOf(p)) ?? []), p]);
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function TileGrid({ children, small }: { children: React.ReactNode; small?: boolean }) {
  return <ul className={`sr-grid${small ? " sr-grid--small" : ""}`}>{children}</ul>;
}

type TileProps = {
  title: string;
  sub?: string | null;
  image?: string | null;
  href?: string;
  onClick?: () => void;
  selected?: boolean;
  /** Text-only tile (sizes). */
  plain?: boolean;
};

export function Tile({ title, sub, image, href, onClick, selected, plain }: TileProps) {
  const body = (
    <>
      {!plain && (
        <span className="sr-tile2__img">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {image ? <img src={image} alt="" loading="lazy" /> : null}
        </span>
      )}
      <span className="sr-tile2__title">{title}</span>
      {sub ? <span className="sr-tile2__sub">{sub}</span> : null}
    </>
  );
  const cls = `sr-tile2${plain ? " sr-tile2--plain" : ""}${selected ? " is-on" : ""}`;
  return (
    <li>
      {href ? (
        <Link href={href} className={cls}>
          {body}
        </Link>
      ) : (
        <button type="button" className={cls} onClick={onClick} aria-pressed={selected}>
          {body}
        </button>
      )}
    </li>
  );
}
