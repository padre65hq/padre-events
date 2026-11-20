import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { HttpError } from "@/lib/social/http";

import type { Staff } from "./auth";
import { t, type Db, type Space } from "./db";
import { isYmd, londonDate, nextLondonDay } from "./london";

// ===========================================================================
// Catalogue (read from the shared cache — never from Shopify directly)
// ===========================================================================

export type Box = { id: string; label: string; colour: string; description: string | null };
export type CatVariant = {
  id: string;
  productId: string;
  title: string;
  options: { name: string; value: string }[];
  sku: string | null;
  /** unknown = never fetched for this location. Not the same as zero. */
  state: "stocked" | "not_stocked" | "untracked" | "unknown";
  available: number | null;
  boxId: string | null;
  price: string | null;
};
export type CatProduct = {
  id: string;
  title: string;
  imageUrl: string | null;
  optionNames: string[];
  productType: string | null;
  variants: CatVariant[];
};

/** jsonb that an older sync stored as a JSON string: parse it once more. */
function asJson<T>(v: unknown, fallback: T): T {
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return (v ?? fallback) as T;
}

export async function readCatalogue(d: Db, space: Space) {
  const [s] = await d.query<{ location_id: string | null }>(`select location_id from ${t(space, "settings")} where id`);
  const products = await d.query<{
    id: string;
    title: string;
    image_url: string | null;
    option_names: string[];
    product_type: string | null;
  }>(
    `select id, title, image_url, option_names, product_type from ${t(space, "products")}
      where not removed order by lower(title)`,
  );
  const variants = await d.query<{
    id: string;
    product_id: string;
    title: string;
    selected_options: { name: string; value: string }[];
    sku: string | null;
    state: CatVariant["state"] | null;
    available: number | null;
    box_id: string | null;
    price: string | null;
  }>(
    `select v.id, v.product_id, v.title, v.selected_options, v.sku, s.state, s.available, vb.box_id, v.price
       from ${t(space, "variants")} v
       left join ${t(space, "stock")} s on s.variant_id = v.id and s.location_id = $1
       left join ${t(space, "variant_boxes")} vb on vb.variant_id = v.id
      where not v.removed order by v.product_id, v.position`,
    [s.location_id ?? ""],
  );
  const boxes = await listBoxes(d, space);
  const byProduct = new Map<string, CatVariant[]>();
  for (const v of variants) {
    const list = byProduct.get(v.product_id) ?? [];
    list.push({
      id: v.id,
      // (asJson below copes with options stored as a JSON string by an older sync.)
      productId: v.product_id,
      title: v.title,
      options: asJson(v.selected_options, []),
      sku: v.sku,
      state: v.state ?? "unknown",
      available: v.state === "stocked" ? v.available : null,
      boxId: v.box_id,
      price: v.price,
    });
    byProduct.set(v.product_id, list);
  }
  const out: CatProduct[] = products.map((p) => ({
    id: p.id,
    title: p.title,
    imageUrl: p.image_url,
    optionNames: asJson(p.option_names, []),
    productType: p.product_type,
    variants: byProduct.get(p.id) ?? [],
  }));
  return { products: out, boxes };
}

async function productSnapshot(d: Db, space: Space, productId: string, variantId: string | null) {
  const [p] = await d.query<{ title: string; image_url: string | null }>(
    `select title, image_url from ${t(space, "products")} where id = $1`,
    [productId],
  );
  if (!p) throw new HttpError(400, "unknown_product", "That product isn't in the catalogue.");
  let variantTitle: string | null = null;
  if (variantId) {
    const [v] = await d.query<{ title: string }>(
      `select title from ${t(space, "variants")} where id = $1 and product_id = $2`,
      [variantId, productId],
    );
    if (!v) throw new HttpError(400, "unknown_variant", "That variant doesn't belong to the product.");
    variantTitle = v.title;
  }
  return { productTitle: p.title, imageUrl: p.image_url, variantTitle };
}

// ===========================================================================
// Boxes
// ===========================================================================

export async function listBoxes(d: Db, space: Space): Promise<Box[]> {
  return d.query<Box>(
    `select id, label, colour, description from ${t(space, "boxes")} order by sort, label`,
  );
}

export const BoxInput = z.object({
  label: z.string().trim().min(1).max(24),
  colour: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  description: z.string().trim().max(200).nullable().optional(),
});

export async function saveBox(d: Db, space: Space, id: string | null, input: z.infer<typeof BoxInput>) {
  if (id) {
    const rows = await d.query(
      `update ${t(space, "boxes")} set label = $2, colour = $3, description = $4, updated_at = now() where id = $1 returning id`,
      [id, input.label, input.colour.toUpperCase(), input.description || null],
    );
    if (!rows.length) throw new HttpError(404, "not_found", "Box not found.");
    return id;
  }
  const newId = randomUUID();
  await d.query(
    `insert into ${t(space, "boxes")} (id, label, colour, description, sort)
     values ($1, $2, $3, $4, (select coalesce(max(sort), 0) + 1 from ${t(space, "boxes")}))`,
    [newId, input.label, input.colour.toUpperCase(), input.description || null],
  );
  return newId;
}

export async function deleteBox(d: Db, space: Space, id: string) {
  await d.query(`delete from ${t(space, "boxes")} where id = $1`, [id]);
}

/** Whole product to one box, or individual variants. boxId null = unassign. */
export async function assignBox(
  d: Db,
  space: Space,
  who: string,
  target: { productId: string } | { variantIds: string[] },
  boxId: string | null,
) {
  const ids =
    "productId" in target
      ? (
          await d.query<{ id: string }>(`select id from ${t(space, "variants")} where product_id = $1`, [
            target.productId,
          ])
        ).map((r) => r.id)
      : target.variantIds;
  if (!ids.length) return 0;
  if (boxId === null) {
    await d.query(`delete from ${t(space, "variant_boxes")} where variant_id = any($1::text[])`, [ids]);
    return ids.length;
  }
  const [box] = await d.query(`select id from ${t(space, "boxes")} where id = $1`, [boxId]);
  if (!box) throw new HttpError(400, "unknown_box", "That box doesn't exist.");
  await d.query(
    `insert into ${t(space, "variant_boxes")} (variant_id, box_id, assigned_by, assigned_at)
     select v, $2, $3, now() from unnest($1::text[]) as v
     on conflict (variant_id) do update set box_id = excluded.box_id, assigned_by = excluded.assigned_by, assigned_at = now()`,
    [ids, boxId, who],
  );
  return ids.length;
}

// ===========================================================================
// Customer-interest enquiries
// ===========================================================================

export const NEXT_ACTION = {
  didnt_fit: "Check made-to-order feasibility",
  sleep_on_it: "Contact customer about purchase",
} as const;

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const EnquiryCapture = z.object({
  kind: z.enum(["didnt_fit", "sleep_on_it"]),
  productId: z.string().min(1).max(100),
  variantId: z.string().max(100).nullish().transform((v) => v || null),
  desiredFit: opt(300),
  customerName: opt(120),
  email: opt(254).refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "email"),
  phone: opt(40).refine((v) => !v || /^[+()\d\s.-]{6,40}$/.test(v), "phone"),
  instagram: opt(60).transform((v) => (v ? (v.startsWith("@") ? v : `@${v}`) : null)),
  notes: opt(2000),
  preferredContact: z.enum(["email", "phone", "instagram"]).nullish().transform((v) => v ?? null),
  followUpPermission: z.enum(["granted", "declined"]).nullish().transform((v) => v ?? null),
  dueDate: z
    .string()
    .nullish()
    .refine((v) => !v || isYmd(v), "date"),
});

export const EnquiryCreate = EnquiryCapture.extend({ clientKey: z.uuid() });

/** The simplified "Customer details" form (20 Nov 2026). */
export const InterestCreate = z
  .object({
    clientKey: z.uuid(),
    kind: z.enum(["interested", "didnt_fit", "general"]),
    productId: z.string().max(100).nullish().transform((v) => v || null),
    // Optional: the size can be left as "Not sure".
    variantId: z.string().max(100).nullish().transform((v) => v || null),
    firstName: opt(60),
    lastName: opt(60),
    email: opt(254).refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "email"),
    phone: opt(40).refine((v) => !v || /^[+()\d\s.-]{6,40}$/.test(v), "phone"),
    instagram: opt(60).transform((v) => (v ? (v.startsWith("@") ? v : `@${v}`) : null)),
    notes: opt(2000),
  })
  .refine((v) => v.kind === "general" || v.productId, "product");
// (variantId without productId is rejected by productSnapshot.)

const SIMPLE_NEXT_ACTION = {
  interested: "Contact customer about purchase",
  didnt_fit: "Check made-to-order feasibility",
  general: "Follow up",
} as const;

export async function createInterest(d: Db, s: Staff, input: z.infer<typeof InterestCreate>) {
  const variantId = input.kind === "general" ? null : input.variantId;
  const snap = input.productId ? await productSnapshot(d, s.space, input.productId, variantId) : null;
  const name = [input.firstName, input.lastName].filter(Boolean).join(" ") || null;
  await d.query(
    `insert into ${t(s.space, "enquiries")}
      (id, client_key, kind, product_id, product_title, first_name, last_name, customer_name, email, phone,
       instagram, notes, due_date, next_action, created_by, updated_by, variant_id, variant_title)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15,$16,$17)
     on conflict (client_key) do nothing`,
    [
      randomUUID(),
      input.clientKey,
      input.kind,
      input.productId,
      snap?.productTitle ?? null,
      input.firstName,
      input.lastName,
      name,
      input.email,
      input.phone,
      input.instagram,
      input.notes,
      nextLondonDay(),
      SIMPLE_NEXT_ACTION[input.kind],
      s.staffId,
      variantId,
      snap?.variantTitle ?? null,
    ],
  );
  const [row] = await d.query<{ id: string }>(`select id from ${t(s.space, "enquiries")} where client_key = $1`, [
    input.clientKey,
  ]);
  return { id: row.id };
}

export const EnquiryFollowUp = z.object({
  nextAction: z.string().trim().min(1).max(200),
  dueDate: z.string().refine(isYmd, "date"),
  status: z.enum(["open", "checking", "contacted", "closed"]),
  outcome: z.enum(["purchased", "not_proceeding", "unable_to_supply", "other"]).nullable(),
  outcomeNote: opt(500),
  followUpNotes: opt(4000),
  doNotContact: z.boolean(),
});

export type EnquiryRow = {
  id: string;
  kind: "didnt_fit" | "sleep_on_it" | "interested" | "general";
  product_id: string | null;
  product_title: string | null;
  first_name: string | null;
  last_name: string | null;
  shopify_status: "pending" | "sent" | "failed" | "skipped";
  shopify_error: string | null;
  variant_id: string | null;
  variant_title: string | null;
  desired_fit: string | null;
  customer_name: string | null;
  email: string | null;
  phone: string | null;
  instagram: string | null;
  notes: string | null;
  preferred_contact: string | null;
  follow_up_permission: "granted" | "declined" | null;
  do_not_contact: boolean;
  due_ymd: string;
  next_action: string;
  status: "open" | "checking" | "contacted" | "closed";
  outcome: string | null;
  outcome_note: string | null;
  follow_up_notes: string | null;
  created_by_name: string | null;
  created_by: string | null;
  created_at: Date;
  updated_by_name: string | null;
  updated_at: Date;
};

function enquiryOut(r: EnquiryRow) {
  return {
    id: r.id,
    kind: r.kind,
    productId: r.product_id,
    productTitle: r.product_title,
    variantId: r.variant_id,
    variantTitle: r.variant_title,
    desiredFit: r.desired_fit,
    customerName: r.customer_name,
    email: r.email,
    phone: r.phone,
    instagram: r.instagram,
    notes: r.notes,
    preferredContact: r.preferred_contact,
    followUpPermission: r.follow_up_permission,
    doNotContact: r.do_not_contact,
    dueDate: r.due_ymd,
    nextAction: r.next_action,
    status: r.status,
    outcome: r.outcome,
    outcomeNote: r.outcome_note,
    followUpNotes: r.follow_up_notes,
    hasContact: Boolean(r.email || r.phone || r.instagram),
    createdBy: r.created_by_name,
    createdById: r.created_by,
    createdAt: new Date(r.created_at).toISOString(),
    updatedBy: r.updated_by_name,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}
export type Enquiry = ReturnType<typeof enquiryOut>;

const ENQUIRY_SELECT = (space: Space) => `
  select e.*, to_char(e.due_date, 'YYYY-MM-DD') as due_ymd,
         c.name as created_by_name, u.name as updated_by_name
    from ${t(space, "enquiries")} e
    left join ${t(space, "staff_members")} c on c.id = e.created_by
    left join ${t(space, "staff_members")} u on u.id = e.updated_by`;

/**
 * Idempotent: the browser makes one clientKey per form and resends it on
 * retry, so a double tap or a retry after a lost response returns the record
 * that already exists instead of making a second one.
 */
export async function createEnquiry(d: Db, s: Staff, input: z.infer<typeof EnquiryCreate>) {
  const snap = await productSnapshot(d, s.space, input.productId, input.variantId);
  const id = randomUUID();
  await d.query(
    `insert into ${t(s.space, "enquiries")}
      (id, client_key, kind, product_id, product_title, variant_id, variant_title, desired_fit, customer_name,
       email, phone, instagram, notes, preferred_contact, follow_up_permission, due_date, next_action,
       created_by, updated_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18)
     on conflict (client_key) do nothing`,
    [
      id,
      input.clientKey,
      input.kind,
      input.productId,
      snap.productTitle,
      input.variantId,
      snap.variantTitle,
      input.kind === "didnt_fit" ? input.desiredFit : null,
      input.customerName,
      input.email,
      input.phone,
      input.instagram,
      input.notes,
      input.preferredContact,
      input.followUpPermission,
      input.dueDate || nextLondonDay(),
      NEXT_ACTION[input.kind],
      s.staffId,
    ],
  );
  const [row] = await d.query<EnquiryRow>(`${ENQUIRY_SELECT(s.space)} where e.client_key = $1`, [input.clientKey]);
  // A reused key from someone else is not "your" record.
  if (row.created_by !== s.staffId) throw new HttpError(409, "conflict", "Please try again.");
  return enquiryOut(row);
}

/** Staff see and edit the enquiries they took; managers see all. */
export async function getEnquiry(d: Db, s: Staff, id: string): Promise<Enquiry> {
  const [row] = await d.query<EnquiryRow>(`${ENQUIRY_SELECT(s.space)} where e.id = $1`, [id]);
  if (!row || (s.role !== "manager" && row.created_by !== s.staffId)) {
    throw new HttpError(404, "not_found", "Enquiry not found.");
  }
  return enquiryOut(row);
}

export async function listEnquiries(d: Db, s: Staff, opts: { mine: boolean; kind?: string | null }) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.mine || s.role !== "manager") {
    params.push(s.staffId);
    where.push(`e.created_by = $${params.length}`);
  }
  if (opts.kind === "didnt_fit" || opts.kind === "sleep_on_it") {
    params.push(opts.kind);
    where.push(`e.kind = $${params.length}`);
  }
  const rows = await d.query<EnquiryRow>(
    `${ENQUIRY_SELECT(s.space)} ${where.length ? `where ${where.join(" and ")}` : ""}
     order by e.due_date, e.created_at limit 1000`,
    params,
  );
  return { today: londonDate(), enquiries: rows.map(enquiryOut) };
}

/**
 * Optimistic concurrency: the client sends the updatedAt it loaded. If
 * someone else saved in between, the save is refused rather than silently
 * overwriting them.
 */
async function guardedUpdate(d: Db, s: Staff, id: string, expected: string, set: string, values: unknown[]) {
  const before = await getEnquiry(d, s, id); // also enforces ownership
  const rows = await d.query(
    `update ${t(s.space, "enquiries")} set ${set}, updated_by = $1, updated_at = now()
      where id = $2 and date_trunc('milliseconds', updated_at) = $3::timestamptz returning id`,
    [s.staffId, id, expected, ...values],
  );
  if (!rows.length) {
    throw new HttpError(409, "stale", "Someone else changed this enquiry. Reload to see their changes.", {
      current: before,
    });
  }
  return getEnquiry(d, s, id);
}

export async function updateCapture(
  d: Db,
  s: Staff,
  id: string,
  expected: string,
  input: z.infer<typeof EnquiryCapture>,
) {
  const snap = await productSnapshot(d, s.space, input.productId, input.variantId);
  return guardedUpdate(
    d,
    s,
    id,
    expected,
    `kind = $4, product_id = $5, product_title = $6, variant_id = $7, variant_title = $8, desired_fit = $9,
     customer_name = $10, email = $11, phone = $12, instagram = $13, notes = $14, preferred_contact = $15,
     follow_up_permission = $16, due_date = coalesce($17::date, due_date)`,
    [
      input.kind,
      input.productId,
      snap.productTitle,
      input.variantId,
      snap.variantTitle,
      input.kind === "didnt_fit" ? input.desiredFit : null,
      input.customerName,
      input.email,
      input.phone,
      input.instagram,
      input.notes,
      input.preferredContact,
      input.followUpPermission,
      input.dueDate || null,
    ],
  );
}

export async function updateFollowUp(
  d: Db,
  s: Staff,
  id: string,
  expected: string,
  input: z.infer<typeof EnquiryFollowUp>,
) {
  if ((input.status === "closed") !== (input.outcome !== null)) {
    throw new HttpError(400, "outcome", "Choose an outcome when closing, and clear it when reopening.");
  }
  return guardedUpdate(
    d,
    s,
    id,
    expected,
    `next_action = $4, due_date = $5::date, status = $6, outcome = $7, outcome_note = $8,
     follow_up_notes = $9, do_not_contact = $10`,
    [
      input.nextAction,
      input.dueDate,
      input.status,
      input.outcome,
      input.status === "closed" ? input.outcomeNote : null,
      input.followUpNotes,
      input.doNotContact,
    ],
  );
}

export async function deleteEnquiry(d: Db, space: Space, id: string) {
  await d.query(`delete from ${t(space, "enquiries")} where id = $1`, [id]);
}

export async function exportEnquiries(d: Db, space: Space) {
  return d.query<EnquiryRow>(`${ENQUIRY_SELECT(space)} order by e.created_at`);
}

// ===========================================================================
// Item requests (front of house → back of house). Never touch Shopify.
// ===========================================================================

export const RequestCreate = z.object({
  clientKey: z.uuid(),
  productId: z.string().min(1).max(100),
  variantId: z.string().min(1).max(100),
  quantity: z.number().int().min(1).max(20).default(1),
});

type RequestRow = {
  id: string;
  product_id: string;
  product_title: string;
  variant_id: string;
  variant_title: string;
  image_url: string | null;
  quantity: number;
  status: "requested" | "fetching" | "fulfilled" | "not_found" | "cancelled";
  requested_by: string | null;
  requested_by_name: string | null;
  requested_at: Date;
  claimed_by: string | null;
  claimed_by_name: string | null;
  claimed_at: Date | null;
  resolved_by_name: string | null;
  resolved_at: Date | null;
  box_label: string | null;
  box_colour: string | null;
};

const REQUEST_SELECT = (space: Space) => `
  select r.*, rq.name as requested_by_name, cl.name as claimed_by_name, rs.name as resolved_by_name,
         b.label as box_label, b.colour as box_colour
    from ${t(space, "item_requests")} r
    left join ${t(space, "staff_members")} rq on rq.id = r.requested_by
    left join ${t(space, "staff_members")} cl on cl.id = r.claimed_by
    left join ${t(space, "staff_members")} rs on rs.id = r.resolved_by
    left join ${t(space, "variant_boxes")} vb on vb.variant_id = r.variant_id
    left join ${t(space, "boxes")} b on b.id = vb.box_id`;

/** Back-of-house safe: product, variant, box, people, times. No customer data exists on a request. */
function requestOut(r: RequestRow, me: string) {
  return {
    id: r.id,
    productTitle: r.product_title,
    variantTitle: r.variant_title,
    imageUrl: r.image_url,
    quantity: r.quantity,
    status: r.status,
    box: r.box_label ? { label: r.box_label, colour: r.box_colour! } : null,
    requestedBy: r.requested_by_name,
    mine: r.requested_by === me,
    requestedAt: new Date(r.requested_at).toISOString(),
    claimedBy: r.claimed_by_name,
    claimedByMe: r.claimed_by === me,
    claimedAt: r.claimed_at ? new Date(r.claimed_at).toISOString() : null,
    resolvedBy: r.resolved_by_name,
    resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
  };
}
export type ItemRequest = ReturnType<typeof requestOut>;

export async function createRequest(d: Db, s: Staff, input: z.infer<typeof RequestCreate>) {
  const snap = await productSnapshot(d, s.space, input.productId, input.variantId);
  await d.query(
    `insert into ${t(s.space, "item_requests")}
       (id, client_key, product_id, product_title, variant_id, variant_title, image_url, quantity, requested_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (client_key) do nothing`,
    [
      randomUUID(),
      input.clientKey,
      input.productId,
      snap.productTitle,
      input.variantId,
      snap.variantTitle,
      snap.imageUrl,
      input.quantity,
      s.staffId,
    ],
  );
  const [row] = await d.query<RequestRow>(`${REQUEST_SELECT(s.space)} where r.client_key = $1`, [input.clientKey]);
  if (row.requested_by !== s.staffId) throw new HttpError(409, "conflict", "Please try again.");
  return requestOut(row, s.staffId);
}

/** Active queue plus anything finished in the last 12 hours. */
export async function listRequests(d: Db, s: Staff) {
  const rows = await d.query<RequestRow>(
    `${REQUEST_SELECT(s.space)}
      where r.status in ('requested', 'fetching') or r.updated_at > now() - interval '12 hours'
      order by r.requested_at`,
  );
  return rows.map((r) => requestOut(r, s.staffId));
}

export type RequestAction = "claim" | "release" | "fulfil" | "not_found" | "cancel";

/**
 * Each transition is one conditional UPDATE, so two people tapping "Fetch"
 * at once can't both get it: the second update matches no row.
 */
export async function actOnRequest(d: Db, s: Staff, id: string, action: RequestAction) {
  const mgr = s.role === "manager";
  const tbl = t(s.space, "item_requests");
  const sql: Record<RequestAction, string> = {
    claim: `update ${tbl} set status = 'fetching', claimed_by = $2, claimed_at = now(), updated_at = now()
             where id = $1 and status = 'requested' returning id`,
    release: `update ${tbl} set status = 'requested', claimed_by = null, claimed_at = null, updated_at = now()
               where id = $1 and status = 'fetching' and (claimed_by = $2 or $3) returning id`,
    fulfil: `update ${tbl} set status = 'fulfilled', resolved_by = $2, resolved_at = now(), updated_at = now(),
               claimed_by = coalesce(claimed_by, $2), claimed_at = coalesce(claimed_at, now())
              where id = $1 and (status = 'requested' or (status = 'fetching' and (claimed_by = $2 or $3)))
              returning id`,
    not_found: `update ${tbl} set status = 'not_found', resolved_by = $2, resolved_at = now(), updated_at = now(),
               claimed_by = coalesce(claimed_by, $2), claimed_at = coalesce(claimed_at, now())
              where id = $1 and (status = 'requested' or (status = 'fetching' and (claimed_by = $2 or $3)))
              returning id`,
    cancel: `update ${tbl} set status = 'cancelled', resolved_by = $2, resolved_at = now(), updated_at = now()
              where id = $1 and status in ('requested', 'fetching') and (requested_by = $2 or $3) returning id`,
  };
  // Bind only the parameters a statement uses ("claim" has no manager override).
  const rows = await d.query(sql[action], action === "claim" ? [id, s.staffId] : [id, s.staffId, mgr]);
  const [row] = await d.query<RequestRow>(`${REQUEST_SELECT(s.space)} where r.id = $1`, [id]);
  if (!row) throw new HttpError(404, "not_found", "Request not found.");
  const current = requestOut(row, s.staffId);
  if (!rows.length) {
    const why =
      row.status === "fetching" && !current.claimedByMe
        ? `${row.claimed_by_name ?? "Someone"} is already fetching this.`
        : row.status === "requested"
          ? "This request was released back to the queue."
          : `This request is already ${label(row.status)}.`;
    throw new HttpError(409, "taken", why, { request: current });
  }
  return current;
}

function label(status: RequestRow["status"]) {
  return { requested: "requested", fetching: "being fetched", fulfilled: "fulfilled", not_found: "marked unable to locate", cancelled: "cancelled" }[status];
}
