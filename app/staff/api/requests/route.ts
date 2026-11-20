import { allowSend, openAccess } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { createRequest, listRequests, RequestCreate } from "@/lib/popup-staff/records";
import { clientIp, handler, json, readJson } from "@/lib/social/http";
import { hashIp } from "@/lib/social/secrets";

export const preferredRegion = "dub1";

export const GET = handler(async () => {
  const s = await openAccess();
  return json({ requests: await listRequests(await sdb(), s), at: new Date().toISOString() });
});

export const POST = handler(async (req: Request) => {
  const s = await openAccess();
  const body = await readJson(req, RequestCreate, 1024);
  const d = await sdb();
  await allowSend(d, hashIp(clientIp(req)), "request", 60, 10);
  return json({ request: await createRequest(d, s, body) }, { status: 201 });
});
