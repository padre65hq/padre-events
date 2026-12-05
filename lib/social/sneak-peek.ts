import "server-only";

import { findShopifyCustomer, splitName, toE164, upsertClubCustomer, type ClubEntry, type ShopifyPerson } from "@/lib/club-shopify";
import { klaviyoConfigured, klaviyoProfile, PROFILE_ID, type KlaviyoPerson } from "@/lib/klaviyo";
import { normalisePhone, phoneError } from "@/lib/phone-rules";
import { gql, shopifyConfigured } from "@/lib/popup-staff/shopify";

import type { Db } from "./db";
import { HttpError } from "./http";
import { hashIp, randomId } from "./secrets";
import { POLICIES, reserve } from "./throttle";

/**
 * Winter Sneak Peek (Daniel, 5 Dec 2026): club.padre65.com/sneak-peek.
 *
 * The Sneak Peek button in the December pop-up email links to /sneak-peek?p={{ person.id }}.
 * The page asks sneakPeekWelcome who that is (Klaviyo profile ID -> email -> Shopify customer)
 * and is told only a first name and, if Shopify has a phone, its last two digits. Without a
 * link (or with one we can't read) the page asks for first name, email and phone instead.
 *
 * Submit saves the row (the database is the record), answers, and then tags the Shopify
 * customer "Winter sneak peek" (created if missing; the phone kept as typed in the note, the
 * real phone field filled when it is valid E.164 and the customer has none). The minute timer
 * (/staff/api/cron) retries anything Shopify couldn't take. No code, no sign-in.
 *
 * Consent: no tickbox (Daniel's call). Submit, under the line in CONSENT_TEXT, is recorded as
 * agreement to that message: the wording, the time and the source go in the row and in the
 * Shopify note. Shopify's SMS marketing consent is NOT set: the line promises one message
 * about the sneak peek, not marketing texts in general (decision recorded 5 Dec 2026).
 */

export const SNEAK_PEEK_TAG = "Winter sneak peek";
export const CONSENT_TEXT = "We’ll message you with the winter sneak peek.";
const SOURCE = "club sneak-peek";
const MAX_ATTEMPTS = 12;
const SUBMIT_POLICY = { ...POLICIES.request, limit: 20 };

type Row = {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  phone_typed: string | null;
  phone_e164: string | null;
  consent_at: Date;
};

function locked(retryAfterSec: number): never {
  const mins = Math.max(1, Math.ceil(retryAfterSec / 60));
  throw new HttpError(429, "locked", `Too many attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`);
}

/** The person behind ?p=, or null when there is no usable link (the page then asks instead). */
async function person(p: string | undefined): Promise<KlaviyoPerson | null> {
  if (!p || !PROFILE_ID.test(p) || !klaviyoConfigured()) return null;
  try {
    return await klaviyoProfile(p);
  } catch (err) {
    console.error(`[sneak-peek] Klaviyo lookup failed: ${(err as Error).message}`);
    return null;
  }
}

/** Shopify's view of them, or null when Shopify isn't connected or can't be reached (never fatal). */
async function shopifyPerson(email: string): Promise<ShopifyPerson | null> {
  if (!shopifyConfigured()) return null;
  try {
    return await findShopifyCustomer(email, gql);
  } catch (err) {
    console.error(`[sneak-peek] Shopify lookup failed: ${(err as Error).message}`);
    return null;
  }
}

async function rowByEmail(d: Db, email: string): Promise<Row | null> {
  const [r] = await d.query<Row>(
    `select id, email, first_name, last_name, phone_typed, phone_e164, consent_at
       from social.sneak_peek_signups where lower(email) = lower($1)`,
    [email],
  );
  return r ?? null;
}

const firstWord = (s: string) => s.trim().split(/\s+/)[0] ?? "";

export type SneakPeekWelcome =
  | { known: false }
  | { known: true; firstName: string; phoneEnding: string; needsPhone: boolean };

/** What the page may know about the person behind ?p=: a first name and at most two digits. */
export async function sneakPeekWelcome(d: Db, p: string, ip: string): Promise<SneakPeekWelcome> {
  const v = await reserve(d, "lookup", `sneak:${hashIp(ip)}`);
  if (!v.ok) locked(v.retryAfterSec);
  const who = await person(p);
  if (!who) return { known: false };
  const [row, shop] = await Promise.all([rowByEmail(d, who.email), shopifyPerson(who.email)]);
  const phone = shop?.phone || row?.phone_typed || "";
  return {
    known: true,
    firstName: firstWord(shop?.firstName || who.firstName || row?.first_name || ""),
    phoneEnding: phone ? phone.replace(/\D/g, "").slice(-2) : "",
    needsPhone: !phone,
  };
}

export type SneakPeekBody = { p?: string; firstName?: string; email?: string; phone?: string };

/** Submit. Returns the row ID to send to Shopify after the response, and the first name to greet. */
export async function sneakPeekSubmit(d: Db, body: SneakPeekBody, ip: string): Promise<{ id: string; firstName: string }> {
  const v = await reserve(d, "request", `sneak:${hashIp(ip)}`, SUBMIT_POLICY);
  if (!v.ok) locked(v.retryAfterSec);

  const who = await person(body.p);
  let email: string, firstName: string, lastName: string;
  if (who) {
    email = who.email;
    firstName = who.firstName;
    lastName = who.lastName;
  } else {
    const typedName = (body.firstName ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
    email = (body.email ?? "").trim().toLowerCase();
    if (!typedName) throw new HttpError(400, "name", "Enter your first name.");
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpError(400, "email", "Enter your email address.");
    }
    ({ firstName, lastName } = splitName(typedName));
  }

  const [row, shop] = await Promise.all([rowByEmail(d, email), shopifyPerson(email)]);
  firstName = shop?.firstName || firstName || row?.first_name || "";
  lastName = shop?.lastName || lastName || row?.last_name || "";

  const typed = normalisePhone(body.phone ?? "");
  const known = shop?.phone || row?.phone_typed || "";
  if (!known || typed) {
    const msg = phoneError(typed);
    if (msg) throw new HttpError(400, "phone", msg === "Required" ? "Enter your phone number." : msg + ".");
  }
  const phoneTyped = typed || row?.phone_typed || "";

  const id = row?.id ?? randomId();
  await d.query(
    `insert into social.sneak_peek_signups
       (id, email, klaviyo_profile_id, first_name, last_name, phone_typed, phone_e164,
        consent_text, consent_at, source, shopify_status, shopify_attempts, shopify_error)
     values ($1, $2, $3, $4, $5, $6, $7, $8, now(), $9, 'pending', 0, null)
     on conflict (id) do update set
       klaviyo_profile_id = coalesce(excluded.klaviyo_profile_id, social.sneak_peek_signups.klaviyo_profile_id),
       first_name = coalesce(excluded.first_name, social.sneak_peek_signups.first_name),
       last_name = coalesce(excluded.last_name, social.sneak_peek_signups.last_name),
       phone_typed = coalesce(excluded.phone_typed, social.sneak_peek_signups.phone_typed),
       phone_e164 = coalesce(excluded.phone_e164, social.sneak_peek_signups.phone_e164),
       consent_text = excluded.consent_text, consent_at = now(), updated_at = now(),
       shopify_status = 'pending', shopify_attempts = 0, shopify_error = null`,
    [
      id, email, who ? body.p : null, firstName || null, lastName || null,
      phoneTyped || null, toE164(phoneTyped), CONSENT_TEXT, SOURCE,
    ],
  );
  return { id, firstName: firstWord(firstName) };
}

/** The Shopify note line: date, source, the wording shown above Submit, the phone as typed. */
function noteFor(e: ClubEntry): string {
  const day = new Date(e.at).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London",
  });
  return [
    `Winter sneak peek, ${day} (source: ${SOURCE}, club.padre65.com/sneak-peek).`,
    `Pressed Submit under: "${CONSENT_TEXT}"`,
    e.phoneTyped ? `Phone as typed: ${e.phoneTyped}.` : null,
  ].filter(Boolean).join(" ");
}

/** Sends one signup to Shopify. Safe to call twice: one being sent or already sent is left alone. */
export async function sendSneakPeekToShopify(d: Db, id: string): Promise<void> {
  const claimed = await d.query<{ id: string }>(
    `update social.sneak_peek_signups set shopify_tried_at = now(), shopify_attempts = shopify_attempts + 1
      where id = $1 and shopify_status in ('pending', 'failed')
        and (shopify_tried_at is null or shopify_tried_at < now() - interval '2 minutes' or shopify_attempts = 0)
      returning id`,
    [id],
  );
  if (!claimed.length) return;
  const [r] = await d.query<Row>(
    `select id, email, first_name, last_name, phone_typed, phone_e164, consent_at
       from social.sneak_peek_signups where id = $1`,
    [id],
  );
  const fail = (msg: string) =>
    d.query(`update social.sneak_peek_signups set shopify_status = 'failed', shopify_error = $2 where id = $1`, [id, msg.slice(0, 300)]);
  if (!shopifyConfigured()) return void (await fail("Shopify isn't connected."));
  try {
    const res = await upsertClubCustomer(
      {
        email: r.email,
        firstName: r.first_name ?? "",
        lastName: r.last_name ?? "",
        phoneTyped: r.phone_typed ?? "",
        phoneE164: r.phone_e164,
        sms: false, // see the consent note at the top of this file
        at: new Date(r.consent_at).toISOString(),
      },
      gql,
      { tag: SNEAK_PEEK_TAG, note: noteFor },
    );
    await d.query(
      `update social.sneak_peek_signups set shopify_status = 'sent', shopify_customer_id = $2, shopify_error = $3,
         shopify_sent_at = now() where id = $1`,
      [id, res.customerId, res.phoneToCheck ? "Tagged Phone to check." : null],
    );
  } catch (err) {
    // Never log the person's details; the Shopify message is enough.
    const msg = err instanceof Error ? err.message : "Unexpected error sending to Shopify.";
    console.error(`[sneak-peek] not sent to Shopify: ${msg}`);
    await fail(msg);
  }
}

/** Minute timer: retries signups not yet in Shopify, a few at a time, backing off. */
export async function sendPendingSneakPeek(d: Db): Promise<number> {
  const due = await d.query<{ id: string }>(
    `select id from social.sneak_peek_signups
      where shopify_status in ('pending', 'failed') and shopify_attempts < $1
        and (shopify_tried_at is null or shopify_tried_at < now() - make_interval(mins => least(60, 2 * shopify_attempts)))
        and (shopify_attempts > 0 or consent_at < now() - interval '2 minutes')
      order by created_at limit 10`,
    [MAX_ATTEMPTS],
  );
  for (const { id } of due) await sendSneakPeekToShopify(d, id);
  return due.length;
}
