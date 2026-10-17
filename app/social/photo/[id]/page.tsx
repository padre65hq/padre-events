import { redirect } from "next/navigation";

import { canSeePhotos } from "@/lib/social/photos-live";
import { currentGuest } from "@/lib/social/session";

import PhotoView from "../../_ui/PhotoView";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function PhotoPage({ params, searchParams }: Props) {
  const guest = await currentGuest();
  if (!guest || guest.needsEmailAck) redirect("/social");
  if (!(await canSeePhotos())) redirect("/social");
  const { id } = await params;
  const sp = await searchParams;
  const tab = sp.tab === "yours" ? "yours" : "all";
  const snap = typeof sp.snap === "string" && /^[0-9a-f-]{36}$/i.test(sp.snap) ? sp.snap : null;
  return <PhotoView key={id} id={id} tab={tab} snap={snap} label={guest.label} me={guest.guestId} />;
}
