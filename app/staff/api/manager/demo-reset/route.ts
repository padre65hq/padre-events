import { z } from "zod";

import { requireStaff } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { resetDemo } from "@/lib/popup-staff/demo";
import { handler, HttpError, json, readJson } from "@/lib/social/http";

export const preferredRegion = "dub1";

/** Demo managers only. Touches the staff_demo schema and nothing else. */
export const POST = handler(async (req: Request) => {
  const s = await requireStaff("manager");
  if (s.space !== "demo") throw new HttpError(400, "demo_only");
  await readJson(req, z.object({ confirm: z.literal(true) }), 64);
  await resetDemo(await sdb());
  return json({ ok: true });
});
