import type { Metadata, Viewport } from "next";

import DoorApp from "./DoorApp";

export const metadata: Metadata = {
  title: "Door — Padre65 × Kiez",
  robots: { index: false, follow: false, nocache: true },
};

export const viewport: Viewport = { themeColor: "#0b0b0b", width: "device-width", initialScale: 1 };

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * events.padre65.com/kiez-guestlist — the bouncer's check-in list. Open to
 * anyone with the link (Daniel's call, 17 Oct): it only ever shows short
 * names. ?test=door uses the test tab.
 */
export default async function DoorPage({ searchParams }: { searchParams: Promise<{ test?: string }> }) {
  const test = (await searchParams).test === "door";
  return <DoorApp test={test} />;
}
