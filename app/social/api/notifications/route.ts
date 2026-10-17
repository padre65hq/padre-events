import { z } from "zod";

import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { inbox, markRead, unreadCount } from "@/lib/social/notify";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** ?count=1 is the cheap poll for the badge; without it, the latest 50. */
export const GET = handler(async (req: Request) => {
  const g = await requirePhotoGuest();
  const d = await db();
  if (new URL(req.url).searchParams.get("count")) return json({ unread: await unreadCount(d, g.guestId) });
  return json({ items: await inbox(d, g.guestId), unread: await unreadCount(d, g.guestId) });
});

const Body = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(z.uuid()).max(100) })]);

export const POST = handler(async (req: Request) => {
  const g = await requirePhotoGuest();
  const body = await readJson(req, Body, 8192);
  const d = await db();
  await markRead(d, g.guestId, "all" in body ? "all" : body.ids);
  return json({ unread: await unreadCount(d, g.guestId) });
});
