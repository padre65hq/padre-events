import { requireStaff } from "@/lib/popup-staff/auth";
import { toCsv } from "@/lib/csv";
import { sdb } from "@/lib/popup-staff/db";
import { exportEnquiries } from "@/lib/popup-staff/records";
import { handler } from "@/lib/social/http";

export const preferredRegion = "dub1";

const KINDS: Record<string, string> = {
  interested: "Interested in item",
  didnt_fit: "Did not fit",
  general: "General",
  sleep_on_it: "Sleep on it",
};

/** Managers only. CSV with formula-injection protection. */
export const GET = handler(async () => {
  const s = await requireStaff("manager");
  const rows = await exportEnquiries(await sdb(), s.space);
  const csv = toCsv([
    [
      "Created", "Taken by", "Type", "Product", "Variant", "Desired size / fit", "First name", "Last name", "Email", "Phone",
      "Instagram", "Preferred contact", "Follow-up permission", "Do not contact", "Due", "Next action",
      "Status", "Outcome", "Outcome note", "Notes", "Follow-up notes", "Updated", "Updated by", "Shopify", "Shopify note",
    ],
    ...rows.map((r) => [
      new Date(r.created_at).toISOString(), r.created_by_name, KINDS[r.kind],
      r.product_title, r.variant_title, r.desired_fit, r.first_name ?? r.customer_name, r.last_name, r.email, r.phone, r.instagram,
      r.preferred_contact, r.follow_up_permission ?? "not recorded", r.do_not_contact ? "yes" : "no", r.due_ymd,
      r.next_action, r.status, r.outcome, r.outcome_note, r.notes, r.follow_up_notes,
      new Date(r.updated_at).toISOString(), r.updated_by_name,
      { sent: "Added to Shopify", pending: "Waiting", failed: "Not sent yet", skipped: "Not sent" }[r.shopify_status],
      r.shopify_error,
    ]),
  ]);
  const name = `padre65-popup-enquiries-${s.space === "demo" ? "DEMO-" : ""}${new Date().toISOString().slice(0, 10)}.csv`;
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store, private, max-age=0",
    },
  });
});
