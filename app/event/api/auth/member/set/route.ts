import { z } from "zod";

import { db } from "@/lib/social/db";
import { clientIp, handler, json, readJson } from "@/lib/social/http";
import { describeMemberCodeLink, setMemberCode } from "@/lib/social/member-code";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("check"), token: z.string().max(120) }),
  z.object({ action: z.literal("set"), token: z.string().max(120), code: z.string().max(8) }),
]);

/** One-time set-code link: "check" shows who it's for, "set" saves the code and signs in. */
export const POST = handler(async (req: Request) => {
  const body = await readJson(req, Body, 512);
  const d = await db();
  if (body.action === "check") return json(await describeMemberCodeLink(d, body.token));
  return json(await setMemberCode(d, body.token, body.code, clientIp(req)));
});
