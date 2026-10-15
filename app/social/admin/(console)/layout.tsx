import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { currentAdmin } from "@/lib/social/session";

import AdminShell from "../_ui/AdminShell";

export const metadata: Metadata = { title: { default: "Admin", template: "%s · Admin · Padre65" } };

/**
 * Every console page is checked here, and every admin API checks again on
 * its own. Hiding a link is never the protection.
 */
export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const admin = await currentAdmin();
  if (!admin) redirect("/social/admin/login");
  return <AdminShell name={admin.name}>{children}</AdminShell>;
}
