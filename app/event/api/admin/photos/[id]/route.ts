import { z } from "zod";

import { deletePhoto, photoForEditing, photoNeighbours, type PhotoFilter, publish, reject, rotatePhoto, setNoTags, setRank, unpublish } from "@/lib/social/admin-photos";
import { db } from "@/lib/social/db";
import { handler, HttpError, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";
import { finalise } from "@/lib/social/uploads";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

async function photoId(ctx: Ctx) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found");
  return id;
}

/** The photo, plus the ones either side of it in the admin list (`?filter=`, default all). */
export const GET = handler(async (req: Request, ctx: Ctx) => {
  await requireAdmin();
  const id = await photoId(ctx);
  const f = new URL(req.url).searchParams.get("filter");
  const filter: PhotoFilter = f === "drafts" || f === "published" || f === "failed" ? f : "all";
  const d = await db();
  return json({ ...(await photoForEditing(d, id)), nav: await photoNeighbours(d, id, filter) });
});

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("publish") }),
  z.object({ action: z.literal("unpublish") }),
  z.object({ action: z.literal("delete") }),
  z.object({ action: z.literal("retry") }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().max(300).optional() }),
  z.object({ action: z.literal("rank"), rank: z.number().int().nullable() }),
  z.object({ action: z.literal("no_tags"), value: z.boolean() }),
  z.object({ action: z.literal("rotate"), degrees: z.union([z.literal(90), z.literal(-90)]) }),
]);

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin();
  const id = await photoId(ctx);
  const body = await readJson(req, Body, 512);
  const d = await db();
  switch (body.action) {
    case "publish":
      await publish(d, admin.adminId, id);
      break;
    case "unpublish":
      await unpublish(d, admin.adminId, id);
      break;
    case "delete":
      await deletePhoto(d, admin.adminId, id);
      break;
    case "reject":
      await reject(d, admin.adminId, id, body.reason || null);
      break;
    case "rank":
      await setRank(d, admin.adminId, id, body.rank);
      break;
    case "no_tags":
      await setNoTags(d, admin.adminId, id, body.value);
      break;
    case "rotate":
      await rotatePhoto(d, admin.adminId, id, body.degrees);
      break;
    case "retry": {
      const [job] = await d.query<{ id: string }>(`select id from social.upload_jobs where photo_id = $1`, [id]);
      if (!job) throw new HttpError(404, "no_job", "There is nothing to retry for this photo.");
      return json(await finalise(d, job.id));
    }
  }
  return json({ ok: true });
});
