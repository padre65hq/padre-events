import assert from "node:assert/strict";
import { test } from "node:test";

import { CONSENT, CREATE, DARBLAY_TAG, FIND, splitName, TAGS, UPDATE, upsertDarblayCustomer, type Gql } from "./darblay-shopify.ts";

type Customer = { id: string; email: string; note: string | null; firstName: string | null; lastName: string | null; tags: string[]; subscribed: boolean };

/** A fake Shopify holding customers in memory, answering the five calls the code makes. */
function fakeShop(initial: Customer[] = [], opts: { raceOnce?: boolean } = {}) {
  const customers = [...initial];
  const calls: string[] = [];
  let raced = false;
  const gql: Gql = async <T,>(query: string, v: Record<string, unknown> = {}) => {
    const input = v.input as Record<string, unknown> | undefined;
    if (query === FIND) {
      calls.push("find");
      const email = String(v.q).match(/email:"(.*)"/)![1].toLowerCase();
      return { customers: { nodes: customers.filter((c) => c.email.toLowerCase() === email).slice(0, 1) } } as T;
    }
    if (query === CREATE) {
      calls.push("create");
      if (opts.raceOnce && !raced) {
        raced = true;
        customers.push({ id: "gid://race", email: String(input!.email), note: null, firstName: null, lastName: null, tags: [], subscribed: false });
        return { customerCreate: { customer: null, userErrors: [{ field: ["email"], message: "Email has already been taken" }] } } as T;
      }
      const consent = input!.emailMarketingConsent as { marketingState?: string } | undefined;
      const c: Customer = {
        id: `gid://${customers.length + 1}`, email: String(input!.email), note: String(input!.note),
        firstName: (input!.firstName as string) ?? null, lastName: (input!.lastName as string) ?? null,
        tags: input!.tags as string[], subscribed: consent?.marketingState === "SUBSCRIBED",
      };
      customers.push(c);
      return { customerCreate: { customer: { id: c.id }, userErrors: [] } } as T;
    }
    if (query === UPDATE) {
      calls.push("update");
      const c = customers.find((x) => x.id === input!.id)!;
      if (input!.note !== undefined) c.note = String(input!.note);
      if (input!.firstName) c.firstName = String(input!.firstName);
      if (input!.lastName) c.lastName = String(input!.lastName);
      return { customerUpdate: { userErrors: [] } } as T;
    }
    if (query === TAGS) {
      calls.push("tags");
      const c = customers.find((x) => x.id === v.id)!;
      for (const t of v.tags as string[]) if (!c.tags.includes(t)) c.tags.push(t);
      return { tagsAdd: { userErrors: [] } } as T;
    }
    if (query === CONSENT) {
      calls.push("consent");
      const c = customers.find((x) => x.id === input!.customerId)!;
      c.subscribed = true;
      return { customerEmailMarketingConsentUpdate: { userErrors: [] } } as T;
    }
    throw new Error("unexpected query");
  };
  return { gql, customers, calls };
}

const at = "2026-12-01T10:00:00.000Z";

test("new person: one customer, tagged, not subscribed when the box is unticked", async () => {
  const shop = fakeShop();
  await upsertDarblayCustomer({ name: "Ana Maria Lopez", email: "ana@example.com", newsletter: false, at }, shop.gql);
  assert.equal(shop.customers.length, 1);
  const c = shop.customers[0];
  assert.deepEqual([c.firstName, c.lastName], ["Ana", "Maria Lopez"]);
  assert.deepEqual(c.tags, [DARBLAY_TAG]);
  assert.equal(c.subscribed, false);
});

test("new person who ticked the box is subscribed", async () => {
  const shop = fakeShop();
  await upsertDarblayCustomer({ name: "Ben", email: "ben@example.com", newsletter: true, at }, shop.gql);
  assert.equal(shop.customers[0].subscribed, true);
});

test("existing customer: no duplicate, tag added, names and note kept", async () => {
  const shop = fakeShop([{ id: "gid://9", email: "Cara@Example.com", note: "VIP", firstName: "Cara", lastName: null, tags: ["Pop-up"], subscribed: true }]);
  await upsertDarblayCustomer({ name: "Someone Else", email: "cara@example.com", newsletter: false, at }, shop.gql);
  assert.equal(shop.customers.length, 1);
  const c = shop.customers[0];
  assert.equal(c.firstName, "Cara"); // never overwritten
  assert.equal(c.lastName, "Else"); // filled where blank
  assert.match(c.note!, /^VIP\n\nRSVP to the D'Arblay/);
  assert.deepEqual(c.tags, ["Pop-up", DARBLAY_TAG]);
  assert.equal(c.subscribed, true); // unticked never unsubscribes
  assert.ok(!shop.calls.includes("consent"));
});

test("RSVP twice: still one customer and one note line", async () => {
  const shop = fakeShop();
  const e = { name: "Dan", email: "dan@example.com", newsletter: false, at };
  await upsertDarblayCustomer(e, shop.gql);
  await upsertDarblayCustomer({ ...e, newsletter: true }, shop.gql);
  assert.equal(shop.customers.length, 1);
  assert.equal(shop.customers[0].note!.match(/darblay/g)!.length, 1);
  assert.equal(shop.customers[0].subscribed, true);
});

test("email taken mid-way (two requests at once): falls back to update", async () => {
  const shop = fakeShop([], { raceOnce: true });
  const id = await upsertDarblayCustomer({ name: "Eve", email: "eve@example.com", newsletter: false, at }, shop.gql);
  assert.equal(id, "gid://race");
  assert.equal(shop.customers.length, 1);
  assert.deepEqual(shop.customers[0].tags, [DARBLAY_TAG]);
});

test("splitName", () => {
  assert.deepEqual(splitName("  Solo "), { firstName: "Solo", lastName: "" });
});
