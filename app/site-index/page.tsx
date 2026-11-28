import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import Wordmark from "@/components/Wordmark";
import { ADMIN_COOKIE, isAdminConfigured, verifySession } from "@/lib/admin-session";
import generated from "@/lib/site-index/routes.generated.json";
import { listSettings } from "@/lib/site-index/store";

import { signOut } from "../admin/actions";
import admin from "../admin/admin.module.css";
import IndexConsole, { type CatalogRoute } from "./IndexConsole";

export const metadata: Metadata = {
  title: "Site index — Padre65 Events",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * events.padre65.com/site-index (and /index, which forwards here) — every address the events app answers on, on both
 * domains, with a switch to hide each one, forward it, or give it a new address.
 * Same password as /admin. The list itself is built from the code on every deploy
 * (scripts/site-index-build.mjs); the settings live in the database.
 */
export default async function SiteIndexPage() {
  if (!isAdminConfigured()) redirect("/admin/login");
  const signedIn = verifySession((await cookies()).get(ADMIN_COOKIE)?.value);
  if (!signedIn) redirect("/admin/login?next=/site-index");

  let settings: Awaited<ReturnType<typeof listSettings>> = [];
  let loadError = "";
  try {
    settings = await listSettings();
  } catch {
    loadError = "The settings couldn't be loaded, so switches are unavailable for now. The list below is still complete.";
  }

  return (
    <div className={admin.shell}>
      <header className={admin.bar}>
        <Wordmark className={admin.mark} label="Padre65" />
        <span className={admin.barLabel}>Site index</span>
        <span className={admin.barSpacer} />
        <form action={signOut}>
          <button type="submit" className={`${admin.button} ${admin.buttonQuiet}`}>
            Sign out
          </button>
        </form>
      </header>
      <main className={admin.main}>
        <IndexConsole
          routes={generated.routes as CatalogRoute[]}
          builtAt={generated.builtAt}
          initialSettings={settings}
          loadError={loadError}
        />
      </main>
    </div>
  );
}
