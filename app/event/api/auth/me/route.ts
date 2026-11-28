import { handler, json } from "@/lib/social/http";
import { requireGuest } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const GET = handler(async () => {
  const g = await requireGuest();
  return json({ id: g.guestId, label: g.label, needsEmailAck: g.needsEmailAck });
});
