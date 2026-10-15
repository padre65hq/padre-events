import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

import styles from "./social.module.css";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/**
 * Sanchez is the slab the event pages already self-host (public/popup/fonts)
 * as their stand-in for Superclarendon. No Superclarendon webfont file or
 * licence exists in this project, so none is used. The stack still names
 * Superclarendon, as the event pages do, but Sanchez is what visitors see.
 */
const sanchez = localFont({
  src: [{ path: "../../public/popup/fonts/Sanchez-Regular.woff2", weight: "400", style: "normal" }],
  display: "swap",
  variable: "--font-sanchez",
  fallback: ["Rockwell", "Georgia", "serif"],
});

export const metadata: Metadata = {
  title: { default: "Padre65", template: "%s · Padre65" },
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  alternates: { canonical: null },
  openGraph: null,
  twitter: null,
};

export const viewport: Viewport = {
  themeColor: "#12100e",
  colorScheme: "dark",
};

export const dynamic = "force-dynamic";

export default function SocialLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${styles.root} socialRoot ${sanchez.variable}`}>{children}</div>;
}
