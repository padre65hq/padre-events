import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

import "./staff.css";

export const preferredRegion = "dub1";
export const dynamic = "force-dynamic";

/**
 * Superclarendon is named first in staff.css (Regular for headings, Light for
 * body) and used wherever the device has it. No licensed Superclarendon
 * webfont exists in the project, so Sanchez — the slab the event pages use in
 * its place — is the fallback. Add a licensed .woff2 here to make it universal.
 */
const sanchez = localFont({
  src: [{ path: "../../public/popup/fonts/Sanchez-Regular.woff2", weight: "400", style: "normal" }],
  display: "swap",
  variable: "--font-heading",
  fallback: ["Rockwell", "Georgia", "serif"],
});

export const metadata: Metadata = {
  title: "Padre65 pop-up",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  alternates: { canonical: null },
  openGraph: null,
  twitter: null,
};

export const viewport: Viewport = {
  themeColor: "#faf8f4",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <div className={`sr ${sanchez.variable}`}>{children}</div>;
}
