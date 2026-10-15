"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import styles from "../../social.module.css";
import { api } from "../../_ui/client";
import Mark from "../../_ui/Mark";
import admin from "../admin.module.css";

/** Only sections that work are listed; the rest arrive as they are built. */
const NAV = [
  { href: "/social/admin/photos", label: "Photos" },
  { href: "/social/admin/upload", label: "Upload" },
  { href: "/social/admin/guests", label: "Guests" },
  { href: "/social/admin/requests", label: "Requests" },
  { href: "/social/admin/products", label: "Products" },
];

export default function AdminShell({ name, children }: { name: string; children: React.ReactNode }) {
  const path = usePathname();
  return (
    <div className={admin.shell}>
      <header className={admin.bar}>
        <Link href="/social/admin" aria-label="Admin home" style={{ color: "var(--s-text)" }}>
          <Mark label="" />
        </Link>
        <nav className={admin.nav} aria-label="Admin">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={path === n.href || path.startsWith(`${n.href}/`) ? "page" : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <span className={admin.who}>{name}</span>
        <button
          className={styles.iconBtn}
          onClick={async () => {
            await api("/social/api/admin/logout", { body: {} }).catch(() => {});
            window.location.assign("/social/admin/login");
          }}
        >
          Sign out
        </button>
      </header>
      <main className={admin.main}>{children}</main>
    </div>
  );
}
