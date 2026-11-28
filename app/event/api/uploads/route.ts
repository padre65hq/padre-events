import { z } from "zod";

import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";
import { authorise, GUEST_BATCH } from "@/lib/social/uploads";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

const Files = z.object({
  files: z
    .array(
      z.object({
        clientId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
        name: z.string().min(1).max(255),
        size: z.number().int().min(0),
        type: z.string().max(100),
      }),
    )
    .max(GUEST_BATCH),
});

/** Guest upload, step 1. Same pipeline as admins; the photo waits for approval. */
export const POST = handler(async (req: Request) => {
  const g = await requirePhotoGuest();
  const { files } = await readJson(req, Files, 20_000);
  return json({ uploads: await authorise(await db(), { kind: "guest", id: g.guestId }, files) });
});
