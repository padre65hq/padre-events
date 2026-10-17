import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { canSeePhotos } from "@/lib/social/photos-live";
import { currentGuest } from "@/lib/social/session";

import GuestUpload from "../_ui/GuestUpload";

export const metadata: Metadata = { title: "Upload" };

export default async function UploadPage() {
  const guest = await currentGuest();
  if (!guest || guest.needsEmailAck) redirect("/social");
  if (!(await canSeePhotos())) redirect("/social");
  return <GuestUpload label={guest.label} />;
}
