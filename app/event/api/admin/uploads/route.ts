import { z } from "zod";

import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";
import { authorise, MAX_BATCH } from "@/lib/social/uploads";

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
    .max(MAX_BATCH),
});

/** Step 1: returns a signed upload URL per accepted file. */
export const POST = handler(async (req: Request) => {
  const admin = await requireAdmin();
  const { files } = await readJson(req, Files, 120_000);
  return json({ uploads: await authorise(await db(), { kind: "admin", id: admin.adminId }, files) });
});
