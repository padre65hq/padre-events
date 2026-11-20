"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";

import type { ItemRequest } from "@/lib/popup-staff/records";

import type { Box, CatProduct, CatVariant } from "./catalogue";
import { useOnline, usePoll } from "./client";

export type Me = { space: "live" | "demo" };
export const MeContext = createContext<Me>({ space: "demo" });
export const useMe = () => useContext(MeContext);

/** The PADRE wordmark (public/media/padre-wordmark.svg), painted in brand red through a CSS mask. */
export function Logo() {
  return <span className="sr-logo" role="img" aria-label="Padre" />;
}

export function BoxDot({ box, size = 18 }: { box: Pick<Box, "label" | "colour"> | null | undefined; size?: number }) {
  if (!box) return <span className="sr-nobox">No box</span>;
  return (
    <span className="sr-boxdot" title={box.label}>
      <span className="sr-dot" style={{ background: box.colour, width: size, height: size }} aria-hidden />
      <span className="sr-boxdot__label">{box.label}</span>
    </span>
  );
}

/** Never turns "unknown" into zero, never shows another location's stock. */
export function stockText(v: CatVariant): { text: string; tone: "ok" | "zero" | "muted" } {
  switch (v.state) {
    case "stocked":
      return v.available! > 0 ? { text: `${v.available} in stock`, tone: "ok" } : { text: "Out of stock", tone: "zero" };
    case "not_stocked":
      return { text: "Not at pop-up", tone: "muted" };
    case "untracked":
      return { text: "Not tracked", tone: "muted" };
    default:
      return { text: "Unknown", tone: "muted" };
  }
}

export function variantLabel(v: CatVariant): string {
  if (v.title === "Default Title") return "One size";
  return (Array.isArray(v.options) ? v.options.map((o) => o.value).join(" · ") : "") || v.title;
}

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
export function priceOf(p: CatProduct): string | null {
  const prices = p.variants.map((v) => Number(v.price)).filter((n) => Number.isFinite(n) && n > 0);
  if (!prices.length) return null;
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const f = (n: number) => gbp.format(n).replace(/\.00$/, "");
  return lo === hi ? f(lo) : `${f(lo)} – ${f(hi)}`;
}

export function Thumb({ product, size = 64 }: { product: Pick<CatProduct, "title" | "imageUrl">; size?: number }) {
  if (product.imageUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="sr-thumb" src={product.imageUrl} alt="" width={size} height={size} />;
  }
  return <span className="sr-thumb sr-thumb--blank" style={{ width: size, height: size }} aria-hidden />;
}

// ---------------------------------------------------------------------------
// Open requests: polled every 5 s on every screen. A new one pulses the alert
// and buzzes the phone where the browser allows it.
// ---------------------------------------------------------------------------

type ReqResp = { requests: ItemRequest[] };
const OpenCount = createContext(0);
export const useOpenRequests = () => useContext(OpenCount);

export function Frame({ me, children }: { me: Me; children: React.ReactNode }) {
  const path = usePathname();
  const online = useOnline();
  const { data } = usePoll<ReqResp>("/staff/api/requests", 5000);
  const open = data?.requests.filter((r) => r.status === "requested" || r.status === "fetching").length ?? 0;
  const prev = useRef<number | null>(null);
  const [pulse, setPulse] = useState(false);

  const loaded = data !== null;
  useEffect(() => {
    if (!loaded) return; // the first answer sets the baseline; only later increases alert
    if (prev.current !== null && open > prev.current) {
      setPulse(true);
      navigator.vibrate?.([120, 60, 120]);
      const id = window.setTimeout(() => setPulse(false), 4000);
      prev.current = open;
      return () => window.clearTimeout(id);
    }
    prev.current = open;
  }, [open, loaded]);

  useEffect(() => {
    document.title = open ? `(${open}) Padre65 pop-up` : "Padre65 pop-up";
  }, [open]);

  const home = path === "/staff";
  return (
    <MeContext.Provider value={me}>
      <OpenCount.Provider value={open}>
        {me.space === "demo" && <div className="sr-demo">Sample data — not live stock</div>}
        {!online && <div className="sr-offline">No connection — nothing can be saved right now.</div>}
        <header className="sr-top">
          {home ? (
            <span className="sr-top__spacer" />
          ) : (
            <Link href="/staff" className="sr-home" aria-label="Back to start">
              ‹ Home
            </Link>
          )}
          <Link href="/staff" aria-label="Padre — start" className="sr-top__logo">
            <Logo />
          </Link>
          {open > 0 && path !== "/staff/requests" ? (
            <Link href="/staff/requests" className={`sr-alert${pulse ? " is-new" : ""}`}>
              {open} request{open === 1 ? "" : "s"}
            </Link>
          ) : (
            <span className="sr-top__spacer" />
          )}
        </header>
        <main className="sr-main">{children}</main>
      </OpenCount.Provider>
    </MeContext.Provider>
  );
}
