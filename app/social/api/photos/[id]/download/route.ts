import { NextResponse } from "next/server";

import { db } from "@/lib/social/db";
import { assertVisible } from "@/lib/social/gallery";
import { handler, HttpError } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";
import { storage } from "@/lib/social/storage";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Full-quality download: checks the session, records that a download was
 * issued (not that it completed), then redirects to a short-lived signed URL
 * that asks the browser to save the file under its original name.
 */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  const d = await db();
  await assertVisible(d, id);
  const [row] = await d.query<{ object_key: string; content_type: string; original_filename: string | null }>(
    `select v.object_key, v.content_type, p.original_filename from social.media_variants v
       join social.photos p on p.id = v.photo_id where v.photo_id = $1 and v.variant = 'original'`,
    [id],
  );
  if (!row) throw new HttpError(404, "not_found", "This photo is not available.");
  // A background fetch for the share sheet isn't a download until the guest
  // actually shares or saves it; that's recorded separately.
  if (new URL(_req.url).searchParams.get("prefetch") !== "1") {
    await d.query(`insert into social.download_events (photo_id, guest_id) values ($1, $2)`, [id, g.guestId]);
  }
  const ext = row.object_key.split(".").pop();
  const name = row.original_filename?.replace(/[\/:*?"<>|\u0000-\u001f]+/g, "_") || `padre65-${id.slice(0, 8)}.${ext}`;
  const url = await (await storage()).signedGet(row.object_key, { downloadName: name, contentType: row.content_type });
  // Local storage gives a same-site path: keep it relative, so the browser
  // doesn't see a different host (and a cross-site fetch) during development.
  return new NextResponse(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
});
