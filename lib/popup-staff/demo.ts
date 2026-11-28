import "server-only";

import { randomUUID } from "node:crypto";

import { t, type Db } from "./db";
import { addDays, londonDate } from "./london";
import { ShopifyError } from "./shopify";

/**
 * Demo mode: sample catalogue, six boxes, enquiries and requests, all in the
 * staff_demo schema. Products are fictional ("Sample …") and have no images,
 * so no campaign or product photography is reused. Nothing here ever touches
 * the live schema or Shopify.
 */

const DEMO_LOCATION = { id: "gid://shopify/Location/demo", name: "Pop-up (demo)" };

type DemoProduct = {
  key: string;
  title: string;
  type: string;
  price: string;
  options: string[];
  variants: { opts: string[]; stock: number | "not_stocked" | "untracked"; box?: number | null }[];
  box: number | null;
};

// Colour is an option on the trousers but a separate product for the polo,
// as it can be in the real catalogue.
const PRODUCTS: DemoProduct[] = [
  {
    key: "overshirt",
    type: "Shirts",
    price: "145.00",
    title: "Sample Overshirt",
    options: ["Size"],
    box: 1,
    variants: [
      { opts: ["S"], stock: 2 },
      { opts: ["M"], stock: 4 },
      { opts: ["L"], stock: 1 },
      { opts: ["XL"], stock: 0 },
    ],
  },
  {
    key: "polo-cream",
    type: "Knitwear",
    price: "120.00",
    title: "Sample Knit Polo — Cream",
    options: ["Size"],
    box: 2,
    variants: [
      { opts: ["S"], stock: 3 },
      { opts: ["M"], stock: 0 },
      { opts: ["L"], stock: 2 },
    ],
  },
  {
    key: "polo-black",
    type: "Knitwear",
    price: "120.00",
    title: "Sample Knit Polo — Black",
    options: ["Size"],
    box: 2,
    variants: [
      { opts: ["S"], stock: 1 },
      { opts: ["M"], stock: 5 },
      { opts: ["L"], stock: 3 },
    ],
  },
  {
    key: "trousers",
    type: "Trousers",
    price: "160.00",
    title: "Sample Pleated Trousers",
    options: ["Colour", "Waist"],
    box: 3,
    variants: [
      { opts: ["Stone", "30"], stock: 2 },
      { opts: ["Stone", "32"], stock: 3 },
      { opts: ["Stone", "34"], stock: 1 },
      { opts: ["Navy", "30"], stock: 0, box: 4 },
      { opts: ["Navy", "32"], stock: 2, box: 4 },
      { opts: ["Navy", "34"], stock: 1, box: 4 },
    ],
  },
  {
    key: "tee",
    type: "T-shirts",
    price: "55.00",
    title: "Sample Heavyweight Tee",
    options: ["Size"],
    box: 5,
    variants: [
      { opts: ["S"], stock: 6 },
      { opts: ["M"], stock: 8 },
      { opts: ["L"], stock: 4 },
      { opts: ["XXL"], stock: "not_stocked" },
    ],
  },
  {
    key: "jacket",
    type: "Outerwear",
    price: "240.00",
    title: "Sample Chore Jacket",
    options: ["Size"],
    box: 6,
    variants: [
      { opts: ["M"], stock: 1 },
      { opts: ["L"], stock: 2 },
      { opts: ["XL"], stock: 1, box: null },
    ],
  },
  {
    key: "cap",
    type: "Accessories",
    price: "40.00",
    title: "Sample Cap",
    options: ["Size"],
    box: null,
    variants: [{ opts: ["One size"], stock: "untracked" }],
  },
];

const BOXES = [
  { n: 1, label: "Box 1", colour: "#A02C2C", description: "Shirts" },
  { n: 2, label: "Box 2", colour: "#2F5D9E", description: "Knitwear" },
  { n: 3, label: "Box 3", colour: "#2E7D4F", description: "Trousers — stone" },
  { n: 4, label: "Box 4", colour: "#D9A21B", description: "Trousers — navy" },
  { n: 5, label: "Box 5", colour: "#1F1F1F", description: "Tees" },
  { n: 6, label: "Box 6", colour: "#F2EFE8", description: "Outerwear" },
];

/** The one shared identity every device uses since personal codes were removed. */
export const TEAM_ID = "00000000-0000-4000-9000-0000000000aa";

const pid = (key: string) => `gid://shopify/Product/demo-${key}`;
const vid = (key: string, opts: string[]) =>
  `gid://shopify/ProductVariant/demo-${key}-${opts.join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
const bid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

export const DEMO_STAFF = {
  manager: { id: "00000000-0000-4000-9000-000000000001", name: "Demo Manager", role: "manager", view: "foh" },
  foh: { id: "00000000-0000-4000-9000-000000000002", name: "Alex (demo)", role: "staff", view: "foh" },
  boh: { id: "00000000-0000-4000-9000-000000000003", name: "Sam (demo)", role: "staff", view: "boh" },
} as const;

export async function seedDemoIfEmpty(d: Db) {
  const [row] = await d.query<{ n: number }>(`select count(*)::int as n from ${t("demo", "staff_members")}`);
  if (row.n === 0) return seedDemo(d);
  // Seeded before categories and prices existed: start the sample again.
  const [old] = await d.query<{ n: number }>(
    `select count(*)::int as n from ${t("demo", "products")} where product_type is null`,
  );
  if (old.n > 0) await resetDemo(d);
}

export async function resetDemo(d: Db) {
  await d.tx(async (tx) => {
    for (const table of ["item_requests", "enquiries", "variant_boxes", "boxes", "stock", "variants", "products"]) {
      await tx.query(`delete from ${t("demo", table)}`);
    }
    await tx.query(
      `update ${t("demo", "settings")} set demo_outage = false, stock_error = null, stock_error_at = null,
         catalogue_error = null, catalogue_error_at = null, lease_until = null where id`,
    );
  });
  await seedDemo(d);
}

async function seedDemo(d: Db) {
  await d.tx(async (tx) => {
    await tx.query(
      `insert into ${t("demo", "staff_members")} (id, name, role, code_lookup) values ($1, 'Pop-up team', 'manager', $2)
       on conflict (id) do nothing`,
      [TEAM_ID, `team-${TEAM_ID}`],
    );
    for (const s of Object.values(DEMO_STAFF)) {
      await tx.query(
        `insert into ${t("demo", "staff_members")} (id, name, role, code_lookup, preferred_view)
         values ($1, $2, $3, $4, $5) on conflict (id) do nothing`,
        [s.id, s.name, s.role, `demo-not-a-code-${s.id}`, s.view],
      );
    }
    await tx.query(
      `update ${t("demo", "settings")} set location_id = $1, location_name = $2, popup_active = true where id`,
      [DEMO_LOCATION.id, DEMO_LOCATION.name],
    );
    for (const [i, b] of BOXES.entries()) {
      await tx.query(
        `insert into ${t("demo", "boxes")} (id, label, colour, description, sort) values ($1, $2, $3, $4, $5)
         on conflict (id) do nothing`,
        [bid(b.n), b.label, b.colour, b.description, i],
      );
    }
    await writeCatalogue(tx);
    for (const p of PRODUCTS) {
      for (const v of p.variants) {
        const box = v.box === undefined ? p.box : v.box;
        if (box) {
          await tx.query(
            `insert into ${t("demo", "variant_boxes")} (variant_id, box_id) values ($1, $2) on conflict do nothing`,
            [vid(p.key, v.opts), bid(box)],
          );
        }
        const state = typeof v.stock === "number" ? "stocked" : v.stock;
        await tx.query(
          `insert into ${t("demo", "stock")} (variant_id, location_id, state, available, synced_at)
           values ($1, $2, $3, $4, now()) on conflict (variant_id) do nothing`,
          [vid(p.key, v.opts), DEMO_LOCATION.id, state, typeof v.stock === "number" ? v.stock : null],
        );
      }
    }
    await tx.query(
      `update ${t("demo", "settings")} set stock_synced_at = now(), stock_attempt_at = now(), catalogue_synced_at = now() where id`,
    );

    const today = londonDate();
    const m = DEMO_STAFF.manager.id;
    const a = DEMO_STAFF.foh.id;
    const enquiries = [
      {
        kind: "didnt_fit",
        p: "overshirt",
        v: ["L"],
        desired: "Wants XL with 2cm shorter sleeves",
        name: "Jordan Example",
        email: "jordan@example.com",
        pref: "email",
        perm: "granted",
        due: addDays(today, -1),
        action: "Check made-to-order feasibility",
        status: "open",
        by: a,
      },
      {
        kind: "sleep_on_it",
        p: "trousers",
        v: ["Navy", "32"],
        name: "Riley Sample",
        instagram: "@riley.sample",
        pref: "instagram",
        perm: "granted",
        due: today,
        action: "Contact customer about purchase",
        status: "open",
        by: a,
      },
      {
        kind: "sleep_on_it",
        p: "polo-black",
        v: null,
        due: addDays(today, 1),
        action: "Contact customer about purchase",
        status: "open",
        notes: "Came in with a friend; no contact left",
        by: m,
      },
      {
        kind: "didnt_fit",
        p: "jacket",
        v: ["M"],
        desired: "Size S — not made in S",
        name: "Casey Demo",
        phone: "07700 900123",
        pref: "phone",
        perm: "declined",
        due: addDays(today, -3),
        action: "Check made-to-order feasibility",
        status: "closed",
        outcome: "unable_to_supply",
        by: a,
      },
    ] as const;
    for (const e of enquiries) {
      const prod = PRODUCTS.find((p) => p.key === e.p)!;
      await tx.query(
        `insert into ${t("demo", "enquiries")}
          (id, client_key, kind, product_id, product_title, variant_id, variant_title, desired_fit, customer_name,
           email, phone, instagram, notes, preferred_contact, follow_up_permission, due_date, next_action, status,
           outcome, created_by, updated_by, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$20, now() - interval '1 day')`,
        [
          randomUUID(),
          randomUUID(),
          e.kind,
          pid(prod.key),
          prod.title,
          e.v ? vid(prod.key, [...e.v]) : null,
          e.v ? e.v.join(" / ") : null,
          "desired" in e ? e.desired : null,
          "name" in e ? e.name : null,
          "email" in e ? e.email : null,
          "phone" in e ? e.phone : null,
          "instagram" in e ? e.instagram : null,
          "notes" in e ? e.notes : null,
          "pref" in e ? e.pref : null,
          "perm" in e ? e.perm : null,
          e.due,
          e.action,
          e.status,
          "outcome" in e ? e.outcome : null,
          e.by,
        ],
      );
    }
    for (const [key, opts, mins] of [
      ["tee", ["M"], 4],
      ["jacket", ["XL"], 1],
    ] as const) {
      const prod = PRODUCTS.find((p) => p.key === key)!;
      await tx.query(
        `insert into ${t("demo", "item_requests")}
          (id, client_key, product_id, product_title, variant_id, variant_title, requested_by, requested_at)
         values ($1, $2, $3, $4, $5, $6, $7, now() - make_interval(mins => $8::int))`,
        [randomUUID(), randomUUID(), pid(key), prod.title, vid(key, [...opts]), opts.join(" / "), a, mins],
      );
    }
  });
}

async function writeCatalogue(d: Db) {
  for (const p of PRODUCTS) {
    await d.query(
      `insert into ${t("demo", "products")} (id, title, handle, status, image_url, option_names, product_type, removed, synced_at)
       values ($1, $2, $3, 'ACTIVE', null, $4::text::jsonb, $5, false, now())
       on conflict (id) do update set title = excluded.title, product_type = excluded.product_type, removed = false, synced_at = now()`,
      [pid(p.key), p.title, `sample-${p.key}`, JSON.stringify(p.options), p.type],
    );
    for (const [i, v] of p.variants.entries()) {
      await d.query(
        `insert into ${t("demo", "variants")} (id, product_id, title, selected_options, sku, tracked, position, price, synced_at)
         values ($1, $2, $3, $4::text::jsonb, $5, $6, $7, $8, now())
         on conflict (id) do update set title = excluded.title, price = excluded.price, removed = false, synced_at = now()`,
        [
          vid(p.key, v.opts),
          pid(p.key),
          v.opts.join(" / "),
          JSON.stringify(p.options.map((name, j) => ({ name, value: v.opts[j] }))),
          `DEMO-${p.key.toUpperCase()}-${i + 1}`,
          v.stock !== "untracked",
          i + 1,
          p.price,
        ],
      );
    }
  }
}

export async function demoCatalogueRefresh(d: Db) {
  await writeCatalogue(d);
}

/** Demo "Shopify": restamps the figures, or fails when the outage switch is on. */
export async function demoStockRefresh(d: Db, outage: boolean) {
  if (outage) throw new ShopifyError("Simulated Shopify outage (demo).", true);
  await d.query(`update ${t("demo", "stock")} set synced_at = now()`);
}
