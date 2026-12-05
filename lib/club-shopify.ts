/**
 * Club waitlist ("Notify me" on club.padre65.com/?p=…) on the person's Shopify customer.
 *
 * No "server-only" and no Shopify client here, so the rules can be tested with a fake
 * (lib/club-shopify.test.ts); the caller passes `gql` in.
 *
 * Rules (Daniel, 4 Dec 2026):
 * - find the customer by email; create one if missing, from the email Klaviyo gave us;
 *   never a duplicate. Names are only filled in where Shopify has none.
 * - tag "Club waitlist" and add a dated note line.
 * - the phone is always kept exactly as typed (in the note). The real phone field is also
 *   set when the number normalises to E.164 and the customer has none. If Shopify refuses
 *   it (invalid, or already on another customer), the customer is tagged "Phone to check".
 * - SMS marketing consent is set when they pressed Submit under the line "By clicking Submit
 *   you agree to receive occasional SMS messages from Padre Club" (Daniel, 5 Dec 2026: no
 *   tickbox), and only once Shopify holds a phone for them.
 */

export const WAITLIST_TAG = "Club waitlist";
export const PHONE_CHECK_TAG = "Phone to check";

export type Gql = <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;

export type ShopifyPerson = {
  id: string;
  note: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
};

export type ClubEntry = {
  email: string;
  firstName: string;
  lastName: string;
  /** Exactly as typed, or "" when they typed none (Shopify already had a phone). */
  phoneTyped: string;
  /** The typed number as E.164 when it normalises, else null. */
  phoneE164: string | null;
  /** True only when they ticked "text me". */
  sms: boolean;
  /** When they pressed Notify me (ISO); the note date and the consent time. */
  at: string;
};

type UserError = { field: string[] | null; message: string };

export const FIND = /* GraphQL */ `
  query ClubFindCustomer($q: String!) {
    customers(first: 1, query: $q) { nodes { id note firstName lastName phone } }
  }
`;
export const CREATE = /* GraphQL */ `
  mutation ClubWaitlistCreate($input: CustomerInput!) {
    customerCreate(input: $input) { customer { id phone } userErrors { field message } }
  }
`;
export const UPDATE = /* GraphQL */ `
  mutation ClubWaitlistUpdate($input: CustomerInput!) {
    customerUpdate(input: $input) { customer { id phone } userErrors { field message } }
  }
`;
export const TAGS = /* GraphQL */ `
  mutation ClubWaitlistTags($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) { userErrors { field message } }
  }
`;
export const SMS_CONSENT = /* GraphQL */ `
  mutation ClubWaitlistSms($input: CustomerSmsMarketingConsentUpdateInput!) {
    customerSmsMarketingConsentUpdate(input: $input) { customer { id } userErrors { field message } }
  }
`;

/** UK numbers as Shopify wants them (+44…); null when it doesn't normalise. */
export function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw.replace(/[^\d+]/g, "");
  if (/^\+\d{8,15}$/.test(d)) return d;
  if (/^00\d{8,15}$/.test(d)) return `+${d.slice(2)}`;
  if (/^44\d{9,10}$/.test(d)) return `+${d}`;
  if (/^0\d{9,10}$/.test(d)) return `+44${d.slice(1)}`;
  return null;
}

/** What sign-in matches on: E.164 when the number normalises, else its digits. */
export function phoneKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const e164 = toE164(raw);
  if (e164) return e164;
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 6 ? `d:${digits}` : null;
}

/** "Ana Maria Lopez" -> first "Ana", last "Maria Lopez". */
export function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") };
}

export async function findShopifyCustomer(email: string, gql: Gql): Promise<ShopifyPerson | null> {
  const q = `email:"${email.replace(/["\\]/g, "")}"`;
  const r = await gql<{ customers: { nodes: ShopifyPerson[] } }>(FIND, { q });
  return r.customers.nodes[0] ?? null;
}

function noteFor(e: ClubEntry): string {
  const day = new Date(e.at).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London",
  });
  return [
    `Club notify me, ${day} (club.padre65.com).`,
    e.phoneTyped ? `Phone as typed: ${e.phoneTyped}.` : null,
    e.sms ? "Agreed to texts by pressing Submit." : null,
  ].filter(Boolean).join(" ");
}

function smsInput(e: ClubEntry) {
  return { marketingState: "SUBSCRIBED", marketingOptInLevel: "SINGLE_OPT_IN", consentUpdatedAt: e.at };
}

const isPhoneError = (errs: UserError[]) =>
  errs.some((x) => x.field?.some((f) => /phone/i.test(f)) || /phone/i.test(x.message));

export type ClubResult = { customerId: string; phoneToCheck: boolean; created: boolean };

/**
 * What to write: the tag and the dated note line. The club waitlist uses the defaults; the
 * Winter Sneak Peek (lib/social/sneak-peek.ts) passes its own tag and note.
 */
export type UpsertOptions = { tag?: string; note?: (e: ClubEntry) => string };

/** Puts one person on the waitlist in Shopify. Throws when Shopify fails, so it is retried. */
export async function upsertClubCustomer(e: ClubEntry, gql: Gql, opts: UpsertOptions = {}): Promise<ClubResult> {
  const tag = opts.tag ?? WAITLIST_TAG;
  const noteOf = opts.note ?? noteFor;
  // Typed but not a number Shopify can hold: keep it as typed and flag it.
  let phoneToCheck = Boolean(e.phoneTyped) && !e.phoneE164;

  for (let round = 0; round < 2; round++) {
    const existing = await findShopifyCustomer(e.email, gql);
    if (existing) {
      const block = noteOf(e);
      const note = existing.note?.includes(block)
        ? undefined
        : existing.note?.trim() ? `${existing.note.trim()}\n\n${block}` : block;
      const base = {
        id: existing.id,
        ...(note !== undefined ? { note } : {}),
        ...(!existing.firstName && e.firstName ? { firstName: e.firstName } : {}),
        ...(!existing.lastName && e.lastName ? { lastName: e.lastName } : {}),
      };
      const wantPhone = !existing.phone && e.phoneE164 ? e.phoneE164 : null;
      let phone = existing.phone;
      let res = await gql<{ customerUpdate: { customer: { phone: string | null } | null; userErrors: UserError[] } }>(
        UPDATE, { input: wantPhone ? { ...base, phone: wantPhone } : base },
      );
      if (wantPhone && res.customerUpdate.userErrors.length && isPhoneError(res.customerUpdate.userErrors)) {
        // Invalid, or already on another customer: keep everything else, flag the phone.
        phoneToCheck = true;
        res = await gql(UPDATE, { input: base });
      } else if (wantPhone && !res.customerUpdate.userErrors.length) {
        phone = wantPhone;
      }
      if (res.customerUpdate.userErrors.length) throw new Error(`Shopify: ${res.customerUpdate.userErrors[0].message}`);
      await finish(existing.id, phone);
      return { customerId: existing.id, phoneToCheck, created: false };
    }

    let input: Record<string, unknown> = {
      email: e.email,
      firstName: e.firstName || undefined,
      lastName: e.lastName || undefined,
      note: noteOf(e),
      tags: [tag],
      ...(e.phoneE164 ? { phone: e.phoneE164 } : {}),
    };
    let res = await gql<{ customerCreate: { customer: { id: string; phone: string | null } | null; userErrors: UserError[] } }>(
      CREATE, { input },
    );
    if (e.phoneE164 && res.customerCreate.userErrors.length && isPhoneError(res.customerCreate.userErrors)) {
      phoneToCheck = true;
      input = { ...input, phone: undefined };
      res = await gql(CREATE, { input });
    }
    const errs = res.customerCreate.userErrors;
    if (!errs.length && res.customerCreate.customer) {
      const c = res.customerCreate.customer;
      await finish(c.id, c.phone);
      return { customerId: c.id, phoneToCheck, created: true };
    }
    if (errs.some((x) => /taken/i.test(x.message))) continue; // created a moment ago: update it instead
    throw new Error(`Shopify: ${errs[0]?.message ?? "customer not created"}`);
  }
  throw new Error("Shopify: couldn't save the customer.");

  /** Tags, then the texting consent if they asked for it and Shopify holds a phone. */
  async function finish(id: string, phone: string | null) {
    if (e.sms) {
      if (phone) {
        const c = await gql<{ customerSmsMarketingConsentUpdate: { userErrors: UserError[] } }>(SMS_CONSENT, {
          input: { customerId: id, smsMarketingConsent: smsInput(e) },
        });
        if (c.customerSmsMarketingConsentUpdate.userErrors.length) phoneToCheck = true;
      } else {
        phoneToCheck = true; // asked to be texted, but there is no number Shopify can text
      }
    }
    const t = await gql<{ tagsAdd: { userErrors: UserError[] } }>(TAGS, {
      id, tags: phoneToCheck ? [tag, PHONE_CHECK_TAG] : [tag],
    });
    if (t.tagsAdd.userErrors.length) throw new Error(`Shopify: ${t.tagsAdd.userErrors[0].message}`);
  }
}
