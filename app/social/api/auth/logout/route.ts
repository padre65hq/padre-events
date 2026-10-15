import { assertSameOrigin, handler, json } from "@/lib/social/http";
import { endGuestSession } from "@/lib/social/session";

export const POST = handler(async (req: Request) => {
  assertSameOrigin(req);
  await endGuestSession();
  return json({ ok: true });
});
