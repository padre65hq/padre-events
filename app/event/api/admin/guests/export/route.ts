import { toCsv } from "@/lib/csv";
import { exportGuestsCsvRows } from "@/lib/social/admin-guests";
import { db } from "@/lib/social/db";
import { handler } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** Guest list in the import template's shape, guest_id included. Admin only, audited. */
export const GET = handler(async () => {
  const admin = await requireAdmin();
  const rows = await exportGuestsCsvRows(await db(), admin.adminId);
  const date = new Date().toISOString().slice(0, 10);
  return new Response(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="padre65-social-guests-${date}.csv"`,
      "Cache-Control": "no-store, private",
    },
  });
});
