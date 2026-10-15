import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { currentAdmin } from "@/lib/social/session";

import AdminLogin from "../_ui/AdminLogin";

export const metadata: Metadata = { title: "Admin sign-in" };

export default async function AdminLoginPage() {
  if (await currentAdmin()) redirect("/social/admin");
  return <AdminLogin />;
}
