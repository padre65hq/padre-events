import { db } from "@/lib/social/db";
import { findPeople } from "@/lib/social/guests";
import { handler, HttpError, json } from "@/lib/social/http";
import { requireGuest } from "@/lib/social/session";
import { reserve } from "@/lib/social/throttle";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** Mention / filter suggestions for signed-in guests: labels and ids only. */
export const GET = handler(async (req: Request) => {
  const g = await requireGuest();
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 40);
  const d = await db();
  const verdict = await reserve(d, "people", g.guestId);
  if (!verdict.ok) throw new HttpError(429, "slow_down", "Wait a moment.");
  return json({ results: await findPeople(d, q) });
});
