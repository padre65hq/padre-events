import { z } from "zod";

import { loginWithCode } from "@/lib/social/auth";
import { db } from "@/lib/social/db";
import { taggedCount } from "@/lib/social/gallery";
import { clientIp, handler, json, readJson } from "@/lib/social/http";
import { currentGuest } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const POST = handler(async (req: Request) => {
  const body = await readJson(req, z.object({ guestId: z.string().max(40), code: z.string().max(8) }), 512);
  const d = await db();
  await loginWithCode(d, body.guestId, body.code, clientIp(req));
  const [row] = await d.query<{ email: string | null; email_ack_at: Date | null; display_label: string }>(
    `select p.email, p.email_ack_at, g.display_label from social.guest_private p
       join social.guests g on g.id = p.guest_id where p.guest_id = $1`,
    [body.guestId],
  );
  // The stored email is revealed only here, after a correct code.
  return json({
    label: row.display_label,
    needsEmailAck: !row.email_ack_at,
    email: row.email_ack_at ? null : row.email,
    hasTagged: (await taggedCount(d, body.guestId)) > 0,
  });
});

export const GET = handler(async () => json({ signedIn: Boolean(await currentGuest()) }));
