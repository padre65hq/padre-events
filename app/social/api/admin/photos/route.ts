import { z } from "zod";

import { deletePhoto, listPhotos, type PhotoFilter, publish, unpublish } from "@/lib/social/admin-photos";
import { db } from "@/lib/social/db";
import { handler, HttpError, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";
import { storageUsed } from "@/lib/social/uploads";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

const FILTERS: PhotoFilter[] = ["drafts", "published", "failed", "all"];

export const GET = handler(async (req: Request) => {
  await requireAdmin();
  const f = new URL(req.url).searchParams.get("filter") as PhotoFilter;
  const d = await db();
  return json({ photos: await listPhotos(d, FILTERS.includes(f) ? f : "drafts"), storageBytes: await storageUsed(d) });
});

/** Bulk publish / unpublish / delete. Each photo is checked on its own; failures are reported, not hidden. */
export const POST = handler(async (req: Request) => {
  const admin = await requireAdmin();
  const body = await readJson(req, z.object({ ids: z.array(z.uuid()).min(1).max(500), action: z.enum(["publish", "unpublish", "delete"]) }), 40_000);
  const d = await db();
  const failed: { id: string; message: string }[] = [];
  for (const id of body.ids) {
    try {
      if (body.action === "publish") await publish(d, admin.adminId, id);
      else if (body.action === "unpublish") await unpublish(d, admin.adminId, id);
      else await deletePhoto(d, admin.adminId, id);
    } catch (err) {
      failed.push({ id, message: err instanceof HttpError ? err.message : "Failed." });
    }
  }
  return json({ done: body.ids.length - failed.length, failed });
});
