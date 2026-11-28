import { db } from "@/lib/social/db";
import { taggedCount } from "@/lib/social/gallery";
import { canSeePhotos } from "@/lib/social/photos-live";
import { currentGuest } from "@/lib/social/session";

import ComingSoon from "./_ui/ComingSoon";
import Gallery from "./_ui/Gallery";
import SignIn from "./_ui/SignIn";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function SocialHome({ searchParams }: Props) {
  const guest = await currentGuest();
  if (!guest) return <SignIn />;
  if (guest.needsEmailAck) return <SignIn emailOnly />;

  if (!(await canSeePhotos(guest.guestId))) return <ComingSoon label={guest.label} />;

  const sp = await searchParams;
  // No "Your photos" tab until someone has tagged this guest in a published photo.
  const hasTagged = (await taggedCount(await db(), guest.guestId)) > 0;
  const tab = sp.tab === "yours" && hasTagged ? "yours" : "all";
  const page = Math.max(1, Number.parseInt(String(sp.page ?? "1"), 10) || 1);
  return <Gallery key={`${tab}:${page}`} tab={tab} page={page} first={sp.first === "1"} label={guest.label} hasTagged={hasTagged} />;
}
