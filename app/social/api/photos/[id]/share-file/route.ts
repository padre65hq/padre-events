import { db } from "@/lib/social/db";
import { assertVisible } from "@/lib/social/gallery";
import { handler } from "@/lib/social/http";
import { shareJpeg } from "@/lib/social/media";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";
export const maxDuration = 30;

type Ctx = { params: Promise<{ id: string }> };

/**
 * The photo as a JPEG, same-origin, so the browser can hand it to the share
 * sheet (Instagram Story, Save Image) or save it. Signed-in guests only, and
 * only for published photos.
 */
export const GET = handler(async (req: Request, ctx: Ctx) => {
  await requirePhotoGuest();
  const { id } = await ctx.params;
  const d = await db();
  await assertVisible(d, id);
  const bytes = await shareJpeg(d, id);
  const download = new URL(req.url).searchParams.get("download") === "1";
  const name = `padre65-${id.slice(0, 8)}.jpg`;
  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
      "Cache-Control": "private, max-age=600",
    },
  });
});
