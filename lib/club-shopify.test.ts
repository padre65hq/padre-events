import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CREATE, FIND, PHONE_CHECK_TAG, phoneKey, SMS_CONSENT, TAGS, toE164, UPDATE, upsertClubCustomer, WAITLIST_TAG,
  type ClubEntry, type Gql,
} from "./club-shopify.ts";

type C = { id: string; email: string; note: string | null; firstName: string | null; lastName: string | null; phone: string | null; tags: string[]; sms: boolean };

/** In-memory Shopify. Phones must be valid E.164 and unique, as in the real thing. */
function fakeShop(initial: C[] = []) {
  const cs = [...initial];
  const calls: string[] = [];
  const phoneErr = (p: unknown) => {
    if (p === undefined) return null;
    if (typeof p !== "string" || !/^\+\d{8,15}$/.test(p)) return { field: ["phone"], message: "Phone is invalid" };
    if (cs.some((c) => c.phone === p)) return { field: ["phone"], message: "Phone has already been taken" };
    return null;
  };
  const gql: Gql = async <T,>(q: string, v: Record<string, unknown> = {}) => {
    const input = v.input as Record<string, unknown>;
    if (q === FIND) {
      calls.push("find");
      const email = String(v.q).match(/email:"(.*)"/)![1].toLowerCase();
      return { customers: { nodes: cs.filter((c) => c.email.toLowerCase() === email).slice(0, 1) } } as T;
    }
    if (q === CREATE) {
      calls.push("create");
      const pe = phoneErr(input.phone);
      if (pe) return { customerCreate: { customer: null, userErrors: [pe] } } as T;
      const c: C = { id: `gid://${cs.length + 1}`, email: String(input.email), note: String(input.note), firstName: (input.firstName as string) ?? null,
        lastName: (input.lastName as string) ?? null, phone: (input.phone as string) ?? null, tags: [...(input.tags as string[])], sms: false };
      cs.push(c);
      return { customerCreate: { customer: { id: c.id, phone: c.phone }, userErrors: [] } } as T;
    }
    if (q === UPDATE) {
      calls.push("update");
      const c = cs.find((x) => x.id === input.id)!;
      const pe = phoneErr(input.phone);
      if (pe) return { customerUpdate: { customer: null, userErrors: [pe] } } as T;
      if (input.note !== undefined) c.note = String(input.note);
      if (input.firstName) c.firstName = String(input.firstName);
      if (input.lastName) c.lastName = String(input.lastName);
      if (input.phone) c.phone = String(input.phone);
      return { customerUpdate: { customer: { phone: c.phone }, userErrors: [] } } as T;
    }
    if (q === TAGS) {
      calls.push("tags");
      const c = cs.find((x) => x.id === v.id)!;
      for (const t of v.tags as string[]) if (!c.tags.includes(t)) c.tags.push(t);
      return { tagsAdd: { userErrors: [] } } as T;
    }
    if (q === SMS_CONSENT) {
      calls.push("sms");
      const c = cs.find((x) => x.id === input.customerId)!;
      if (!c.phone) return { customerSmsMarketingConsentUpdate: { userErrors: [{ field: ["phone"], message: "no phone" }] } } as T;
      c.sms = true;
      return { customerSmsMarketingConsentUpdate: { userErrors: [] } } as T;
    }
    throw new Error("unexpected query");
  };
  return { gql, cs, calls };
}

const at = "2026-12-04T10:00:00.000Z";
const entry = (over: Partial<ClubEntry> = {}): ClubEntry => ({
  email: "ana@example.com", firstName: "Ana", lastName: "Lopez", phoneTyped: "07700 900123",
  phoneE164: toE164("07700 900123"), sms: false, at, ...over,
});

test("toE164 and phoneKey", () => {
  assert.equal(toE164("07700 900123"), "+447700900123");
  assert.equal(toE164("+44 (0)7700"), null);
  assert.equal(toE164("0044 7700 900123"), "+447700900123");
  assert.equal(phoneKey("07700 900123"), phoneKey("+44 7700 900123"));
  assert.equal(phoneKey("123-456 789"), "d:123456789");
});

test("not in Shopify: created from the Klaviyo email, tagged, phone set, no SMS without the tick", async () => {
  const s = fakeShop();
  const r = await upsertClubCustomer(entry(), s.gql);
  assert.equal(r.created, true);
  const c = s.cs[0];
  assert.equal(c.phone, "+447700900123");
  assert.deepEqual(c.tags, [WAITLIST_TAG]);
  assert.match(c.note!, /Club notify me, 4 Dec 2026.*Phone as typed: 07700 900123\./);
  assert.equal(c.sms, false);
  assert.ok(!s.calls.includes("sms"));
});

test("ticked: SMS consent set", async () => {
  const s = fakeShop();
  await upsertClubCustomer(entry({ sms: true }), s.gql);
  assert.equal(s.cs[0].sms, true);
});

test("existing customer with no phone: no duplicate, phone filled, names kept", async () => {
  const s = fakeShop([{ id: "gid://9", email: "ANA@example.com", note: "VIP", firstName: "Anita", lastName: null, phone: null, tags: ["Pop-up"], sms: false }]);
  await upsertClubCustomer(entry(), s.gql);
  assert.equal(s.cs.length, 1);
  const c = s.cs[0];
  assert.equal(c.firstName, "Anita");
  assert.equal(c.lastName, "Lopez");
  assert.equal(c.phone, "+447700900123");
  assert.deepEqual(c.tags, ["Pop-up", WAITLIST_TAG]);
  assert.match(c.note!, /^VIP\n\nClub notify me/);
});

test("phone already on another customer: kept as typed, tagged Phone to check, rest saved", async () => {
  const s = fakeShop([
    { id: "gid://1", email: "other@example.com", note: null, firstName: null, lastName: null, phone: "+447700900123", tags: [], sms: false },
    { id: "gid://2", email: "ana@example.com", note: null, firstName: null, lastName: null, phone: null, tags: [], sms: false },
  ]);
  const r = await upsertClubCustomer(entry({ sms: true }), s.gql);
  assert.equal(r.phoneToCheck, true);
  const c = s.cs[1];
  assert.equal(c.phone, null);
  assert.equal(c.firstName, "Ana");
  assert.match(c.note!, /Phone as typed: 07700 900123/);
  assert.deepEqual(c.tags, [WAITLIST_TAG, PHONE_CHECK_TAG]);
  assert.equal(c.sms, false);
});

test("number that doesn't normalise: no phone field, Phone to check, still created", async () => {
  const s = fakeShop();
  await upsertClubCustomer(entry({ phoneTyped: "7700 9001", phoneE164: null }), s.gql);
  assert.equal(s.cs[0].phone, null);
  assert.deepEqual(s.cs[0].tags, [WAITLIST_TAG, PHONE_CHECK_TAG]);
  assert.match(s.cs[0].note!, /Phone as typed: 7700 9001/);
});

test("new customer whose phone is taken: created without it and flagged", async () => {
  const s = fakeShop([{ id: "gid://1", email: "other@example.com", note: null, firstName: null, lastName: null, phone: "+447700900123", tags: [], sms: false }]);
  const r = await upsertClubCustomer(entry(), s.gql);
  assert.equal(r.created, true);
  assert.equal(s.cs.length, 2);
  assert.deepEqual(s.cs[1].tags, [WAITLIST_TAG, PHONE_CHECK_TAG]);
});

test("Shopify already has a phone and they typed none: phone untouched, ticked means SMS consent", async () => {
  const s = fakeShop([{ id: "gid://3", email: "ana@example.com", note: null, firstName: "Ana", lastName: "L", phone: "+447000000001", tags: [], sms: false }]);
  await upsertClubCustomer(entry({ phoneTyped: "", phoneE164: null, sms: true }), s.gql);
  assert.equal(s.cs[0].phone, "+447000000001");
  assert.equal(s.cs[0].sms, true);
  assert.deepEqual(s.cs[0].tags, [WAITLIST_TAG]);
});

test("sent twice (a retry): one customer, one note line", async () => {
  const s = fakeShop();
  await upsertClubCustomer(entry(), s.gql);
  await upsertClubCustomer(entry(), s.gql);
  assert.equal(s.cs.length, 1);
  assert.equal(s.cs[0].note!.match(/Club notify me/g)!.length, 1);
});

test("own tag and note (Winter sneak peek): tagged with it, note line once, no SMS consent", async () => {
  const s = fakeShop([{ id: "gid://5", email: "ana@example.com", note: "VIP", firstName: "Ana", lastName: null, phone: null, tags: [], sms: false }]);
  const opts = { tag: "Winter sneak peek", note: (e: ClubEntry) => `Winter sneak peek, ${e.at.slice(0, 10)}. Phone as typed: ${e.phoneTyped}.` };
  await upsertClubCustomer(entry(), s.gql, opts);
  await upsertClubCustomer(entry(), s.gql, opts);
  assert.equal(s.cs.length, 1);
  assert.deepEqual(s.cs[0].tags, ["Winter sneak peek"]);
  assert.equal(s.cs[0].note!.match(/Winter sneak peek/g)!.length, 1);
  assert.equal(s.cs[0].phone, "+447700900123");
  assert.equal(s.cs[0].sms, false);
});
