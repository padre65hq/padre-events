import { requireStaff } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { BoxInput, listBoxes, saveBox } from "@/lib/popup-staff/records";
import { handler, json, readJson } from "@/lib/social/http";

export const preferredRegion = "dub1";

export const GET = handler(async () => {
  const s = await requireStaff("manager");
  return json({ boxes: await listBoxes(await sdb(), s.space) });
});

export const POST = handler(async (req: Request) => {
  const s = await requireStaff("manager");
  const body = await readJson(req, BoxInput, 1024);
  const d = await sdb();
  await saveBox(d, s.space, null, body);
  return json({ boxes: await listBoxes(d, s.space) }, { status: 201 });
});
