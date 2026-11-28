"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import styles from "../../social.module.css";
import { api } from "../../_ui/client";
import Mark from "../../_ui/Mark";
import admin from "../admin.module.css";

/** Only sections that work are listed; the rest arrive as they are built. */
const NAV = [
  { href: "/event/admin/photos", label: "Photos" },
  { href: "/event/admin/upload", label: "Upload" },
  { href: "/event/admin/guests", label: "Guests" },
  { href: "/event/admin/requests", label: "Requests" },
  { href: "/event/admin/products", label: "Products" },
];

export default function AdminShell({ name, children }: { name: string; children: React.ReactNode }) {
  const path = usePathname();
  return (
    <div className={admin.shell}>
      <header className={admin.bar}>
        <Link href="/event/admin" aria-label="Admin home" style={{ color: "var(--s-text)" }}>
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
            await api("/event/api/admin/logout", { body: {} }).catch(() => {});
            window.location.assign("/event/admin/login");
          }}
        >
          Sign out
        </button>
      </header>
      <main className={admin.main}>{children}</main>
    </div>
  );
}
