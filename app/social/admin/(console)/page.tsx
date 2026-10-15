import { redirect } from "next/navigation";

/** Guests is the first section built; this moves to Photos once that exists. */
export default function AdminHome() {
  redirect("/social/admin/guests");
}
