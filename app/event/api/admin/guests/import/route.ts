import { z } from "zod";

import { commitImport, MAX_CSV_BYTES, previewImport } from "@/lib/social/admin-guests";
import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { FIELDS } from "@/lib/social/import";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

const Mapping = z.partialRecord(z.enum(FIELDS), z.number().int().min(0).max(200));

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), csv: z.string(), mapping: Mapping.nullable().optional() }),
  z.object({
    action: z.literal("commit"),
    filename: z.string().max(200),
    csv: z.string(),
    mapping: Mapping,
    decisions: z.record(z.string().regex(/^\d+$/), z.string().max(60)),
  }),
]);

export const POST = handler(async (req: Request) => {
  const admin = await requireAdmin();
  const body = await readJson(req, Body, MAX_CSV_BYTES + 400_000);
  const d = await db();
  if (body.action === "preview") return json(await previewImport(d, body.csv, body.mapping ?? null));
  return json(await commitImport(d, admin.adminId, body.filename, body.csv, body.mapping, body.decisions));
});
