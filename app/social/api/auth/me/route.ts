import { handler, json } from "@/lib/social/http";
import { requireGuest } from "@/lib/social/session";

export const GET = handler(async () => {
  const g = await requireGuest();
  return json({ id: g.guestId, label: g.label, needsEmailAck: g.needsEmailAck });
});
