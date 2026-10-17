import { assertSameOrigin, handler, json } from "@/lib/social/http";
import { endGuestSession } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const POST = handler(async (req: Request) => {
  assertSameOrigin(req);
  await endGuestSession();
  return json({ ok: true });
});
