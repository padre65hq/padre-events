import type { Metadata } from "next";

import AdminSetup from "../_ui/AdminSetup";

export const metadata: Metadata = { title: "Admin setup", referrer: "no-referrer" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function AdminSetupPage({ searchParams }: Props) {
  const t = (await searchParams).t;
  return <AdminSetup token={typeof t === "string" ? t : ""} />;
}
