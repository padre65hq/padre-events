import "server-only";

import { t, type Db, type Space } from "./db";
import { gql, ShopifyError, shopifyConfigured } from "./shopify";

/**
 * Sends a customer-details submission to Shopify as a customer.
 *
 * Native Shopify fields: first name, last name, email, phone and a "Pop-up"
 * tag. Everything else (reason, item, Instagram, the staff notes) goes into
 * the customer's note. If the email or phone already belongs to a customer,
 * that customer gets the details appended to their note instead of a
 * duplicate being made.
 *
 * No marketing consent is ever set, so nobody is subscribed to anything.
 * The submission is always saved in the app first; this runs afterwards and
 * is retried by the minute timer if Shopify is unreachable.
 *
 * Needs the app scopes read_customers + write_customers, and Name, Email and
 * Phone ticked under protected customer data in the Dev Dashboard.
 */

const TAG = "Pop-up";
const MAX_ATTEMPTS = 12;

type Row = {
  id: string;
  kind: string;
  product_title: string | null;
  variant_title: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  instagram: string | null;
  notes: string | null;
  created_at: Date;
};

const REASON: Record<string, string> = {
  interested: "Interested in item",
  didnt_fit: "Did not fit",
  general: "General",
  sleep_on_it: "Sleep on it",
};

/** UK numbers as Shopify wants them (+44…). Anything unrecognisable goes in the note instead. */
export function toE164(raw: string | null): string | null {
  if (!raw) return null;
  const d = raw.replace(/[^\d+]/g, "");
  if (/^\+\d{8,15}$/.test(d)) return d;
  if (/^00\d{8,15}$/.test(d)) return `+${d.slice(2)}`;
  if (/^44\d{9,10}$/.test(d)) return `+${d}`;
  if (/^0\d{9,10}$/.test(d)) return `+44${d.slice(1)}`;
  return null;
}

const when = (at: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);

export function noteFor(r: Row, extra: string[] = []): string {
  return [
    `Pop-up enquiry · ${when(new Date(r.created_at))}`,
    `Reason: ${REASON[r.kind] ?? r.kind}`,
    r.product_title ? `Item: ${r.product_title}` : null,
    r.variant_title ? `Size: ${r.variant_title === "Default Title" ? "One size" : r.variant_title}` : null,
    r.instagram ? `Instagram: ${r.instagram}` : null,
    ...extra,
    r.notes ? `Notes: ${r.notes}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

type UserError = { field: string[] | null; message: string };
type Found = { id: string; note: string | null; firstName: string | null; lastName: string | null };

const FIND = /* GraphQL */ `
  query PopupFindCustomer($q: String!) {
    customers(first: 1, query: $q) { nodes { id note firstName lastName } }
  }
`;
const CREATE = /* GraphQL */ `
  mutation PopupCreateCustomer($input: CustomerInput!) {
    customerCreate(input: $input) { customer { id } userErrors { field message } }
  }
`;
const UPDATE = /* GraphQL */ `
  mutation PopupUpdateCustomer($input: CustomerInput!) {
    customerUpdate(input: $input) { customer { id } userErrors { field message } }
  }
`;
const TAGS = /* GraphQL */ `
  mutation PopupTagCustomer($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) { userErrors { field message } }
  }
`;

const quote = (s: string) => `"${s.replace(/["\\]/g, "")}"`;

async function find(email: string | null, phone: string | null): Promise<Found | null> {
  for (const q of [email && `email:${quote(email)}`, phone && `phone:${quote(phone)}`]) {
    if (!q) continue;
    const r = await gql<{ customers: { nodes: Found[] } }>(FIND, { q });
    if (r.customers.nodes[0]) return r.customers.nodes[0];
  }
  return null;
}

async function upsert(r: Row): Promise<string> {
  let email = r.email;
  let phone = toE164(r.phone);
  const extra: string[] = [];
  if (r.phone && !phone) extra.push(`Number: ${r.phone}`);

  for (let round = 0; round < 3; round++) {
    const existing = await find(email, phone);
    if (existing) {
      const block = noteFor(r, extra);
      const res = await gql<{ customerUpdate: { userErrors: UserError[] } }>(UPDATE, {
        input: {
          id: existing.id,
          note: existing.note?.trim() ? `${existing.note.trim()}\n\n${block}` : block,
          // Fill names only where Shopify has none; never overwrite.
          ...(!existing.firstName && r.first_name ? { firstName: r.first_name } : {}),
          ...(!existing.lastName && r.last_name ? { lastName: r.last_name } : {}),
        },
      });
      if (res.customerUpdate.userErrors.length) {
        throw new ShopifyError(`Shopify: ${res.customerUpdate.userErrors[0].message}`, false);
      }
      await gql(TAGS, { id: existing.id, tags: [TAG] });
      return existing.id;
    }

    const res = await gql<{ customerCreate: { customer: { id: string } | null; userErrors: UserError[] } }>(CREATE, {
      input: {
        firstName: r.first_name ?? undefined,
        lastName: r.last_name ?? undefined,
        email: email ?? undefined,
        phone: phone ?? undefined,
        note: noteFor(r, extra),
        tags: [TAG],
      },
    });
    const errs = res.customerCreate.userErrors;
    if (!errs.length && res.customerCreate.customer) return res.customerCreate.customer.id;

    const on = (f: string) => errs.find((e) => e.field?.includes(f));
    // Already taken: someone else's record matched after all; look again.
    if (errs.some((e) => /taken/i.test(e.message))) continue;
    // A value Shopify won't accept moves into the note rather than being lost.
    if (on("phone") && phone) {
      extra.push(`Number: ${r.phone}`);
      phone = null;
      continue;
    }
    if (on("email") && email) {
      extra.push(`Email: ${r.email}`);
      email = null;
      continue;
    }
    throw new ShopifyError(`Shopify: ${errs[0]?.message ?? "customer not created"}`, false);
  }
  throw new ShopifyError("Shopify: couldn't save the customer.", false);
}

const SELECT = (space: Space) =>
  `select id, kind, product_title, variant_title, first_name, last_name, email, phone, instagram, notes, created_at
     from ${t(space, "enquiries")}`;

/** Sends one submission. Safe to call twice: a sent submission is left alone. */
export async function sendToShopify(d: Db, space: Space, id: string): Promise<void> {
  // Claim it so the timer and the submit request can't both send it.
  const claimed = await d.query<Row>(
    `update ${t(space, "enquiries")} set shopify_tried_at = now(), shopify_attempts = shopify_attempts + 1
      where id = $1 and shopify_status in ('pending', 'failed')
        and (shopify_tried_at is null or shopify_tried_at < now() - interval '2 minutes' or shopify_attempts = 0)
      returning id`,
    [id],
  );
  if (!claimed.length) return;
  const [r] = await d.query<Row>(`${SELECT(space)} where id = $1`, [id]);

  const skip = async (why: string) =>
    d.query(`update ${t(space, "enquiries")} set shopify_status = 'skipped', shopify_error = $2 where id = $1`, [
      id,
      why,
    ]);
  // Sample data never reaches the real shop.
  if (space === "demo") return void (await skip("Sample data — not sent."));
  if (!r.first_name && !r.last_name && !r.email && !r.phone && !r.instagram && !r.notes) {
    return void (await skip("No customer details to send."));
  }
  if (!shopifyConfigured()) {
    await d.query(`update ${t(space, "enquiries")} set shopify_status = 'failed', shopify_error = $2 where id = $1`, [
      id,
      "Shopify isn't connected.",
    ]);
    return;
  }

  try {
    const customerId = await upsert(r);
    await d.query(
      `update ${t(space, "enquiries")} set shopify_status = 'sent', shopify_customer_id = $2, shopify_error = null,
         shopify_sent_at = now() where id = $1`,
      [id, customerId],
    );
  } catch (err) {
    // Never log customer details; the Shopify message is enough.
    const msg = err instanceof ShopifyError ? err.message : "Unexpected error sending to Shopify.";
    console.error(`[staff] customer not sent to Shopify: ${msg}`);
    await d.query(
      `update ${t(space, "enquiries")} set shopify_status = 'failed', shopify_error = $2 where id = $1`,
      [id, msg.slice(0, 300)],
    );
  }
}

/** Timer: retries anything not yet in Shopify, a few at a time, backing off. */
export async function sendPending(d: Db, space: Space): Promise<number> {
  const due = await d.query<{ id: string }>(
    `select id from ${t(space, "enquiries")}
      where shopify_status in ('pending', 'failed') and shopify_attempts < $1
        and (shopify_tried_at is null
             or shopify_tried_at < now() - make_interval(mins => least(60, 2 * shopify_attempts)))
      order by created_at limit 10`,
    [MAX_ATTEMPTS],
  );
  for (const { id } of due) await sendToShopify(d, space, id);
  return due.length;
}
