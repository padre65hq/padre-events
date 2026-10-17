import { z } from "zod";

import { db } from "@/lib/social/db";
import { handler, HttpError, json, readJson } from "@/lib/social/http";
import { requireGuest } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/**
 * "Is this your email?" Records that the guest saw the address and confirmed,
 * corrected or added it. No message is sent; email_verified stays false.
 */
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm") }),
  z.object({ action: z.literal("set"), email: z.string().trim().toLowerCase().max(254).pipe(z.email()) }),
]);

export const GET = handler(async () => {
  const g = await requireGuest();
  const [row] = await (await db()).query<{ email: string | null; email_ack_at: Date | null }>(
    `select email, email_ack_at from social.guest_private where guest_id = $1`,
    [g.guestId],
  );
  return json({ email: row.email, acknowledged: Boolean(row.email_ack_at) });
});

export const POST = handler(async (req: Request) => {
  const g = await requireGuest();
  const body = await readJson(req, Body, 1024);
  const d = await db();
  if (body.action === "confirm") {
    const [row] = await d.query<{ email: string | null }>(`select email from social.guest_private where guest_id = $1`, [
      g.guestId,
    ]);
    if (!row.email) throw new HttpError(400, "no_email", "Add your email address.");
    await d.query(
      `update social.guest_private set email_ack_at = now(), email_ack_source = 'confirmed' where guest_id = $1`,
      [g.guestId],
    );
  } else {
    await d.query(
      `update social.guest_private
          set email_ack_source = case when email is null then 'added' else 'edited' end,
              email = $2, email_ack_at = now()
        where guest_id = $1`,
      [g.guestId, body.email],
    );
  }
  return json({ ok: true });
});
