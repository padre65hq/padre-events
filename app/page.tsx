import type { Metadata } from "next";

import Wordmark from "@/components/Wordmark";
import generated from "@/lib/site-index/routes.generated.json";
import { listSettings, type RouteSetting } from "@/lib/site-index/store";

import styles from "./front.module.css";

export const metadata: Metadata = {
  title: "Padre65 Events",
  alternates: { canonical: "/" },
};

// Re-read the switches every minute, so hiding a page in the index also takes it
// off this list.
export const revalidate = 60;

type Route = { host: string; path: string; kind: string; title: string; area: string };

/**
 * events.padre65.com — the front page. Since 28 Nov 2026 it lists the public pages
 * that are switched on in the site index, instead of serving the Kiez page (which
 * stays at /kiez). Words on this page are the pages' own titles: no new copy.
 */
export default async function FrontPage() {
  let settings: RouteSetting[] = [];
  try {
    settings = await listSettings();
  } catch {
    // Without settings, list everything public rather than nothing.
  }
  const off = new Set(settings.filter((s) => s.hidden || s.redirect_to || s.moved_to).map((s) => `${s.host} ${s.path}`));
  const pages = (generated.routes as Route[]).filter(
    (r) => r.host === "events" && r.kind === "page" && r.path !== "/" && !off.has(`events ${r.path}`) && r.title,
  );
  const club = !off.has("club /");

  return (
    <main className={styles.shell} data-surface="dark">
      <div className={styles.inner}>
        <Wordmark className={styles.mark} label="Padre65" />
        <ul className={styles.list}>
          {pages.map((p) => (
            <li key={p.path}>
              <a className={styles.link} href={p.path}>
                <span className={styles.name}>{p.title}</span>
                <span className={styles.path}>events.padre65.com{p.path}</span>
              </a>
            </li>
          ))}
          {club ? (
            <li>
              <a className={styles.link} href="https://club.padre65.com/">
                <span className={styles.name}>Padre65 Club</span>
                <span className={styles.path}>club.padre65.com</span>
              </a>
            </li>
          ) : null}
          <li>
            <a className={styles.link} href="https://padre65.com">
              <span className={styles.name}>padre65.com</span>
              <span className={styles.path}>padre65.com</span>
            </a>
          </li>
        </ul>
      </div>
    </main>
  );
}
