/**
 * D'Arblay pop-up RSVPs (/darblay) become Shopify customers tagged DARBLAY_TAG.
 *
 * Kept free of "server-only" and of the Shopify client itself so the logic can be
 * tested with a fake (lib/darblay-shopify.test.ts); the caller passes `gql` in.
 *
 * Rules (Daniel, 1 Dec 2026), the same as the staff app and club requests:
 * - never a duplicate: an existing customer with the same email gets the tag and a
 *   note line, and their name is only filled in where Shopify has none;
 * - email marketing is set to subscribed ONLY when the visitor ticked the box, and an
 *   unticked box never changes an existing customer's marketing status.
 */

export const DARBLAY_TAG = "D'Arblay pop-up RSVP";

export type Gql = <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;

export type DarblayEntry = {
  name: string;
  email: string;
  newsletter: boolean;
  /** When they RSVP'd (ISO). Used for the note and as the consent time. */
  at: string;
};

type UserError = { field: string[] | null; message: string };
type Found = { id: string; note: string | null; firstName: string | null; lastName: string | null };

export const FIND = /* GraphQL */ `
  query DarblayFindCustomer($q: String!) {
    customers(first: 1, query: $q) { nodes { id note firstName lastName } }
  }
`;
export const CREATE = /* GraphQL */ `
  mutation DarblayCreateCustomer($input: CustomerInput!) {
    customerCreate(input: $input) { customer { id } userErrors { field message } }
  }
`;
export const UPDATE = /* GraphQL */ `
  mutation DarblayUpdateCustomer($input: CustomerInput!) {
    customerUpdate(input: $input) { customer { id } userErrors { field message } }
  }
`;
export const TAGS = /* GraphQL */ `
  mutation DarblayTagCustomer($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) { userErrors { field message } }
  }
`;
export const CONSENT = /* GraphQL */ `
  mutation DarblayConsent($input: CustomerEmailMarketingConsentUpdateInput!) {
    customerEmailMarketingConsentUpdate(input: $input) { customer { id } userErrors { field message } }
  }
`;

/** "Ana Maria Lopez" -> first "Ana", last "Maria Lopez". */
export function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") };
}

function noteFor(e: DarblayEntry): string {
  const day = new Date(e.at).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London",
  });
  return `RSVP to the D'Arblay Street pop-up, 18 to 20 Dec 2026 (${day}, events.padre65.com/darblay).` +
    (e.newsletter ? " Ticked the newsletter box." : "");
}

function consentInput(e: DarblayEntry) {
  return { marketingState: "SUBSCRIBED", marketingOptInLevel: "SINGLE_OPT_IN", consentUpdatedAt: e.at };
}

/** Creates or updates the customer and returns its Shopify ID. Throws on failure. */
export async function upsertDarblayCustomer(e: DarblayEntry, gql: Gql): Promise<string> {
  const q = `email:"${e.email.replace(/["\\]/g, "")}"`;
  const { firstName, lastName } = splitName(e.name);

  // Two rounds: if a create says the email is taken (another request got there
  // first), look it up again and update instead.
  for (let round = 0; round < 2; round++) {
    const found = await gql<{ customers: { nodes: Found[] } }>(FIND, { q });
    const existing = found.customers.nodes[0];
    if (existing) {
      const block = noteFor(e);
      const already = existing.note?.includes("events.padre65.com/darblay");
      const res = await gql<{ customerUpdate: { userErrors: UserError[] } }>(UPDATE, {
        input: {
          id: existing.id,
          // One note line per person, however many times they RSVP.
          ...(already ? {} : { note: existing.note?.trim() ? `${existing.note.trim()}\n\n${block}` : block }),
          ...(!existing.firstName && firstName ? { firstName } : {}),
          ...(!existing.lastName && lastName ? { lastName } : {}),
        },
      });
      if (res.customerUpdate.userErrors.length) throw new Error(`Shopify: ${res.customerUpdate.userErrors[0].message}`);
      await gql(TAGS, { id: existing.id, tags: [DARBLAY_TAG] });
      if (e.newsletter) {
        const c = await gql<{ customerEmailMarketingConsentUpdate: { userErrors: UserError[] } }>(CONSENT, {
          input: { customerId: existing.id, emailMarketingConsent: consentInput(e) },
        });
        const errs = c.customerEmailMarketingConsentUpdate.userErrors;
        if (errs.length) throw new Error(`Shopify: ${errs[0].message}`);
      }
      return existing.id;
    }

    const res = await gql<{ customerCreate: { customer: { id: string } | null; userErrors: UserError[] } }>(CREATE, {
      input: {
        firstName: firstName || undefined,
        lastName: lastName || undefined,
        email: e.email,
        note: noteFor(e),
        tags: [DARBLAY_TAG],
        ...(e.newsletter ? { emailMarketingConsent: consentInput(e) } : {}),
      },
    });
    const errs = res.customerCreate.userErrors;
    if (!errs.length && res.customerCreate.customer) return res.customerCreate.customer.id;
    if (errs.some((x) => /taken/i.test(x.message))) continue;
    throw new Error(`Shopify: ${errs[0]?.message ?? "customer not created"}`);
  }
  throw new Error("Shopify: couldn't save the customer.");
}
