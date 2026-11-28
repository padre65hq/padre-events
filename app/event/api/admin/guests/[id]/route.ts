import { z } from "zod";

import { clearGuestLock, editGuest, revokeGuestSessions, setCodeShared, setGuestStatus } from "@/lib/social/admin-guests";
import { db } from "@/lib/social/db";
import { handler, HttpError, json, readJson } from "@/lib/social/http";
import { createMemberCodeLink } from "@/lib/social/member-code";
import { audit, requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

const text = (max: number) => z.string().trim().max(max);

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("suspend") }),
  z.object({ action: z.literal("activate") }),
  z.object({ action: z.literal("revoke_sessions") }),
  z.object({ action: z.literal("clear_lock") }),
  // A one-time link for the member to set their own code for club.padre65.com/v2.
  z.object({ action: z.literal("member_code_link") }),
  z.object({ action: z.literal("code_shared"), shared: z.boolean() }),
  z.object({
    action: z.literal("edit"),
    firstName: text(60).optional(),
    lastName: text(60).optional(),
    email: z.union([z.literal(""), z.string().trim().toLowerCase().max(254).pipe(z.email())]).optional(),
    contactNote: text(500).optional(),
    labelOverride: text(40).optional(),
  }),
]);

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found");
  const body = await readJson(req, Body, 4096);
  const d = await db();
  switch (body.action) {
    case "suspend":
      await setGuestStatus(d, admin.adminId, id, "suspended");
      break;
    case "activate":
      await setGuestStatus(d, admin.adminId, id, "active");
      break;
    case "revoke_sessions":
      await revokeGuestSessions(d, admin.adminId, id);
      break;
    case "clear_lock":
      await clearGuestLock(d, admin.adminId, id);
      break;
    case "member_code_link": {
      const link = await createMemberCodeLink(d, id, "admin");
      await audit(d, admin.adminId, "member_code_link", "guest", id);
      return json({ ok: true, link });
    }
    case "code_shared":
      await setCodeShared(d, admin.adminId, id, body.shared);
      break;
    case "edit":
      await editGuest(d, admin.adminId, id, {
        firstName: body.firstName,
        lastName: body.lastName,
        email: body.email === undefined ? undefined : body.email || null,
        contactNote: body.contactNote === undefined ? undefined : body.contactNote || null,
        labelOverride: body.labelOverride === undefined ? undefined : body.labelOverride || null,
      });
      break;
  }
  return json({ ok: true });
});
