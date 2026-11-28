"use client";

import { useEffect, useSyncExternalStore } from "react";

import type { Box, CatProduct, CatVariant } from "@/lib/popup-staff/records";
import type { SyncStatus } from "@/lib/popup-staff/sync";

import { api, ApiError } from "./client";

export type { Box, CatProduct, CatVariant, SyncStatus };

type Catalogue = { products: CatProduct[]; boxes: Box[]; status: SyncStatus };
type State = { data: Catalogue | null; error: ApiError | null; fetchedAt: number };

/**
 * One in-memory copy of the app's stock cache per tab, shared by every screen
 * so moving between them is instant. It re-reads the app's own server every
 * 20 seconds while visible — never Shopify. Memory only; nothing is written
 * to storage.
 */
let state: State = { data: null, error: null, fetchedAt: 0 };
const subs = new Set<() => void>();
let inflight: Promise<void> | null = null;
let users = 0;
let timer: number | undefined;

function set(next: Partial<State>) {
  state = { ...state, ...next };
  subs.forEach((f) => f());
}

export function reloadCatalogue(): Promise<void> {
  inflight ??= api<Catalogue>("/staff/api/catalogue")
    .then((data) => set({ data, error: null, fetchedAt: Date.now() }))
    .catch((e) => set({ error: e instanceof ApiError ? e : new ApiError(0, "network", "Couldn't load stock.") }))
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function useCatalogue() {
  const snap = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => state,
  );
  useEffect(() => {
    users++;
    if (Date.now() - state.fetchedAt > 5000) void reloadCatalogue();
    if (users === 1) {
      timer = window.setInterval(() => {
        if (document.visibilityState === "visible") void reloadCatalogue();
      }, 20_000);
    }
    const onVis = () => document.visibilityState === "visible" && Date.now() - state.fetchedAt > 10_000 && reloadCatalogue();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      users--;
      if (users === 0) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  return snap;
}

export function findVariant(cat: Catalogue | null, productId: string | null, variantId: string | null) {
  const product = cat?.products.find((p) => p.id === productId) ?? null;
  const variant = product?.variants.find((v) => v.id === variantId) ?? null;
  return { product, variant };
}

/** Lower-case words; every word must match title, option values or SKU. */
export function searchProducts(products: CatProduct[], q: string): CatProduct[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return products;
  return products.filter((p) => {
    const hay = [p.title, ...p.variants.flatMap((v) => [v.title, v.sku ?? ""])].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
