import "server-only";

import { gql, ShopifyError, shopifyConfigured } from "@/lib/popup-staff/shopify";

import type { Db } from "./db";

/**
 * Club requests ("Join the Club" on club.padre65.com, "Request a profile" in the photos
 * app) become Shopify customers tagged "Club request".
 *
 * Same rules as the staff app's customers (lib/popup-staff/customers.ts):
 * - no marketing consent is ever set, so nobody is subscribed to anything;
 * - an existing customer with the same email gets the tag and a note added, never a
 *   duplicate, and their name is only filled in where Shopify has none;
 * - the request is always saved first; this runs afterwards and the minute timer
 *   retries it if Shopify is unreachable.
 */

export const CLUB_TAG = "Club request";
const MAX_ATTEMPTS = 12;

type Row = {
  id: string;
  reference: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  instagram: string | null;
  source: string;
  created_at: Date;
};
type UserError = { field: string[] | null; message: string };
type Found = { id: string; note: string | null; firstName: string | null; lastName: string | null };

const FIND = /* GraphQL */ `
  query ClubFindCustomer($q: String!) {
    customers(first: 1, query: $q) { nodes { id note firstName lastName } }
  }
`;
const CREATE = /* GraphQL */ `
  mutation ClubCreateCustomer($input: CustomerInput!) {
    customerCreate(input: $input) { customer { id } userErrors { field message } }
  }
`;
const UPDATE = /* GraphQL */ `
  mutation ClubUpdateCustomer($input: CustomerInput!) {
    customerUpdate(input: $input) { customer { id } userErrors { field message } }
  }
`;
const TAGS = /* GraphQL */ `
  mutation ClubTagCustomer($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) { userErrors { field message } }
  }
`;

function noteFor(r: Row): string {
  const day = r.created_at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
  const where = r.source === "club" ? "Join the Club on club.padre65.com" : "Request a profile in the photos app";
  return [
    `Club request ${r.reference} (${day}), from ${where}.`,
    r.instagram ? `Instagram: @${r.instagram}` : null,
    r.phone ? `Phone given: ${r.phone}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

async function upsert(r: Row): Promise<string> {
  const q = `email:"${r.email.replace(/["\\]/g, "")}"`;
  const found = await gql<{ customers: { nodes: Found[] } }>(FIND, { q });
  const existing = found.customers.nodes[0];
  if (existing) {
    const block = noteFor(r);
    const res = await gql<{ customerUpdate: { userErrors: UserError[] } }>(UPDATE, {
      input: {
        id: existing.id,
        note: existing.note?.trim() ? `${existing.note.trim()}\n\n${block}` : block,
        ...(!existing.firstName && r.first_name ? { firstName: r.first_name } : {}),
        ...(!existing.lastName && r.last_name ? { lastName: r.last_name } : {}),
      },
    });
    if (res.customerUpdate.userErrors.length) throw new ShopifyError(`Shopify: ${res.customerUpdate.userErrors[0].message}`, false);
    await gql(TAGS, { id: existing.id, tags: [CLUB_TAG] });
    return existing.id;
  }
  const res = await gql<{ customerCreate: { customer: { id: string } | null; userErrors: UserError[] } }>(CREATE, {
    input: {
      firstName: r.first_name || undefined,
      lastName: r.last_name || undefined,
      email: r.email,
      note: noteFor(r),
      tags: [CLUB_TAG],
    },
  });
  const errs = res.customerCreate.userErrors;
  if (!errs.length && res.customerCreate.customer) return res.customerCreate.customer.id;
  throw new ShopifyError(`Shopify: ${errs[0]?.message ?? "customer not created"}`, false);
}

/** Sends one request. Safe to call twice: a sent request is left alone. */
export async function sendRequestToShopify(d: Db, id: string): Promise<void> {
  const claimed = await d.query<{ id: string }>(
    `update social.profile_requests set shopify_tried_at = now(), shopify_attempts = shopify_attempts + 1
      where id = $1 and shopify_status in ('pending', 'failed')
        and (shopify_tried_at is null or shopify_tried_at < now() - interval '2 minutes' or shopify_attempts = 0)
      returning id`,
    [id],
  );
  if (!claimed.length) return;
  const [r] = await d.query<Row>(
    `select id, reference, first_name, last_name, email, phone, instagram, source, created_at
       from social.profile_requests where id = $1`,
    [id],
  );
  if (!shopifyConfigured()) {
    await d.query(`update social.profile_requests set shopify_status = 'failed', shopify_error = $2 where id = $1`, [
      id,
      "Shopify isn't connected.",
    ]);
    return;
  }
  try {
    const customerId = await upsert({ ...r, created_at: new Date(r.created_at) });
    await d.query(
      `update social.profile_requests set shopify_status = 'sent', shopify_customer_id = $2, shopify_error = null,
         shopify_sent_at = now() where id = $1`,
      [id, customerId],
    );
  } catch (err) {
    // Never log the person's details; the Shopify message is enough.
    const msg = err instanceof ShopifyError ? err.message : "Unexpected error sending to Shopify.";
    console.error(`[club] request not sent to Shopify: ${msg}`);
    await d.query(`update social.profile_requests set shopify_status = 'failed', shopify_error = $2 where id = $1`, [
      id,
      msg.slice(0, 300),
    ]);
  }
}

/** Minute timer: retries requests not yet in Shopify, a few at a time, backing off. */
export async function sendPendingRequests(d: Db): Promise<number> {
  const due = await d.query<{ id: string }>(
    `select id from social.profile_requests
      where shopify_status in ('pending', 'failed') and shopify_attempts < $1
        and (shopify_tried_at is null or shopify_tried_at < now() - make_interval(mins => least(60, 2 * shopify_attempts)))
      order by created_at limit 10`,
    [MAX_ATTEMPTS],
  );
  for (const { id } of due) await sendRequestToShopify(d, id);
  return due.length;
}
