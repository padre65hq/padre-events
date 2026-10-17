import { assertSameOrigin, handler, json } from "@/lib/social/http";
import { endAdminSession } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const POST = handler(async (req: Request) => {
  assertSameOrigin(req);
  await endAdminSession();
  return json({ ok: true });
});
