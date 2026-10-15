import { redirect } from "next/navigation";

/** The admin home is the photo list. */
export default function AdminHome() {
  redirect("/social/admin/photos");
}
