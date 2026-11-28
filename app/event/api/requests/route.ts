import { randomInt } from "node:crypto";

import { z } from "zod";

import { db } from "@/lib/social/db";
import { clientIp, handler, HttpError, json, readJson } from "@/lib/social/http";
import { tidyName } from "@/lib/social/names";
import { hashIp, randomId } from "@/lib/social/secrets";
import { sendRequestToShopify } from "@/lib/social/request-shopify";
import { reserve } from "@/lib/social/throttle";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/**
 * "Request a profile". Creates a pending request and returns a reference.
 * Grants nothing: an admin approves it and contacts the person with a code.
 *
 * The answer is the same whether or not the email belongs to an existing
 * guest, so this cannot be used to test who is on the list. A second request
 * from the same address while one is pending returns the same reference.
 */

const name = z
  .string()
  .max(60)
  .transform(tidyName)
  .refine((s) => !/[<>{}\\`$|@]/.test(s) && !/^[=+\-]/.test(s));

const Body = z.object({
  firstName: name.refine((s) => s.length >= 1),
  lastName: name,
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  phone: z.string().trim().max(30).regex(/^[0-9+() -]*$/).optional().default(""),
  instagram: z.string().trim().max(40).regex(/^@?[A-Za-z0-9._]*$/).optional().default(""),
  // Where the request came from: "club" for Join the Club on club.padre65.com.
  source: z.enum(["photos", "club"]).optional().default("photos"),
});

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const reference = () => "P65-" + Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

export const POST = handler(async (req: Request) => {
  const body = await readJson(req, Body, 2048);
  const d = await db();
  const verdict = await reserve(d, "request", hashIp(clientIp(req)));
  if (!verdict.ok) throw new HttpError(429, "slow_down", "Too many requests from this connection. Try again later.");

  const [existing] = await d.query<{ reference: string }>(
    `select reference from social.profile_requests where lower(email) = $1 and status = 'pending' limit 1`,
    [body.email],
  );
  if (existing) return json({ reference: existing.reference, status: "pending" });

  const ref = reference();
  const id = randomId();
  await d.query(
    `insert into social.profile_requests (id, reference, first_name, last_name, email, phone, instagram, source)
     values ($1, $2, $3, $4, $5, nullif($6, ''), nullif($7, ''), $8)`,
    [id, ref, body.firstName, body.lastName, body.email, body.phone, body.instagram.replace(/^@/, ""), body.source],
  );
  // Also a Shopify customer tagged "Club request". Saved above first; if Shopify is
  // slow or down, the minute timer (/staff/api/cron) retries it.
  await sendRequestToShopify(d, id).catch(() => {});
  return json({ reference: ref, status: "pending" });
});
