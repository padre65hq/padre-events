import "server-only";

import { sdb, t, type Db, type Space } from "./db";
import { demoCatalogueRefresh, demoStockRefresh } from "./demo";
import { fetchCatalogue, fetchStock, groupOf, ShopifyError, shopifyConfigured, thumb } from "./shopify";

/**
 * One sync, two triggers.
 *
 *  - The scheduler (Supabase pg_cron, once a minute) calls /staff/api/cron.
 *  - Phones reading the stock cache call refreshIfDue() after responding, as
 *    a fallback if the scheduler is late.
 *
 * Both go through the same lease in the settings row, so at most one sync
 * runs at a time across every server instance, and Shopify is asked at most
 * about once a minute however many phones are open. Phones never talk to
 * Shopify; they only read the cache.
 *
 * Stock refresh asks for one thing: available quantities at the configured
 * location. The catalogue (titles, images, variants) is refreshed only on
 * setup, when the location changes, and on "Refresh now".
 */

export const STOCK_INTERVAL_SEC = 60;
/** Older than this while pop-up mode is on and the stock is marked stale. */
export const STALE_AFTER_SEC = 180;
const LEASE_SEC = 120;

type SettingsRow = {
  location_id: string | null;
  location_name: string | null;
  popup_active: boolean;
  stock_synced_at: Date | null;
  stock_attempt_at: Date | null;
  stock_error: string | null;
  stock_error_at: Date | null;
  catalogue_synced_at: Date | null;
  catalogue_error: string | null;
  catalogue_error_at: Date | null;
  lease_until: Date | null;
  demo_outage: boolean;
};

export async function getSettings(d: Db, space: Space): Promise<SettingsRow> {
  const [row] = await d.query<SettingsRow>(`select * from ${t(space, "settings")} where id`);
  return row;
}

export type SyncStatus = {
  space: Space;
  shopifyConnected: boolean;
  locationId: string | null;
  locationName: string | null;
  popupActive: boolean;
  stockSyncedAt: string | null;
  stockError: string | null;
  stockErrorAt: string | null;
  catalogueSyncedAt: string | null;
  catalogueError: string | null;
  stale: boolean;
  staleReason: string | null;
  demoOutage: boolean;
};

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

export function describe(space: Space, s: SettingsRow, now = Date.now()): SyncStatus {
  const synced = s.stock_synced_at ? new Date(s.stock_synced_at).getTime() : null;
  const errAt = s.stock_error_at ? new Date(s.stock_error_at).getTime() : null;
  let staleReason: string | null = null;
  if (!s.location_id) staleReason = "No pop-up location chosen yet — stock unknown.";
  else if (!synced) staleReason = "Stock hasn't been fetched from Shopify yet.";
  else if (errAt && errAt >= synced) staleReason = "Latest Shopify refresh failed — showing the last good figures.";
  else if (!s.popup_active && now - synced > STALE_AFTER_SEC * 1000)
    staleReason = "Pop-up mode is off, so stock isn't refreshing.";
  else if (now - synced > STALE_AFTER_SEC * 1000) staleReason = "Stock hasn't refreshed for a few minutes.";
  return {
    space,
    shopifyConnected: space === "demo" ? true : shopifyConfigured(),
    locationId: s.location_id,
    locationName: s.location_name,
    popupActive: s.popup_active,
    stockSyncedAt: iso(s.stock_synced_at),
    stockError: s.stock_error,
    stockErrorAt: iso(s.stock_error_at),
    catalogueSyncedAt: iso(s.catalogue_synced_at),
    catalogueError: s.catalogue_error,
    stale: staleReason !== null,
    staleReason,
    demoOutage: s.demo_outage,
  };
}

/** Takes the lease if nobody holds it. Atomic: one UPDATE … RETURNING. */
async function takeLease(d: Db, space: Space, onlyIfDue: boolean): Promise<boolean> {
  const rows = await d.query(
    `update ${t(space, "settings")} set lease_until = now() + make_interval(secs => $1::int)
      where id and (lease_until is null or lease_until < now())
        ${onlyIfDue ? `and popup_active and location_id is not null
        and (stock_attempt_at is null or stock_attempt_at < now() - make_interval(secs => $2::int))` : ""}
      returning id`,
    onlyIfDue ? [LEASE_SEC, STOCK_INTERVAL_SEC - 5] : [LEASE_SEC],
  );
  return rows.length > 0;
}

async function releaseLease(d: Db, space: Space) {
  await d.query(`update ${t(space, "settings")} set lease_until = null where id`);
}

function message(err: unknown): string {
  if (err instanceof ShopifyError) return err.message;
  // Never log or store request data; the error class and message are enough.
  return "Unexpected error while syncing.";
}

/** Scheduler and read-path entry point. Returns what it did. */
export async function refreshIfDue(space: Space): Promise<"ran" | "not_due"> {
  const d = await sdb();
  if (!(await takeLease(d, space, true))) return "not_due";
  try {
    // Once an hour the minute run also picks up new products, prices and
    // photos, so nobody has to press "Sync products + stock".
    const [cat] = await d.query<{ due: boolean }>(
      `select (catalogue_synced_at is null or catalogue_synced_at < now() - interval '60 minutes')
              and (catalogue_error_at is null or catalogue_error_at < now() - interval '15 minutes') as due
         from ${t(space, "settings")} where id`,
    );
    if (cat?.due) await runCatalogue(d, space);
    await runStock(d, space);
  } finally {
    await releaseLease(d, space);
  }
  return "ran";
}

export type ManualResult = { ok: true } | { ok: false; busy: true } | { ok: false; error: string };

/** "Refresh now" and setup: catalogue first (if asked), then stock. */
export async function refreshNow(space: Space, opts: { catalogue: boolean }): Promise<ManualResult> {
  const d = await sdb();
  if (!(await takeLease(d, space, false))) return { ok: false, busy: true };
  try {
    if (opts.catalogue) {
      const err = await runCatalogue(d, space);
      if (err) return { ok: false, error: err };
    }
    const s = await getSettings(d, space);
    if (!s.location_id) return { ok: true };
    const err = await runStock(d, space);
    return err ? { ok: false, error: err } : { ok: true };
  } finally {
    await releaseLease(d, space);
  }
}

async function runCatalogue(d: Db, space: Space): Promise<string | null> {
  try {
    if (space === "demo") await demoCatalogueRefresh(d);
    else await syncCatalogueLive(d);
    await d.query(
      `update ${t(space, "settings")} set catalogue_synced_at = now(), catalogue_error = null, catalogue_error_at = null where id`,
    );
    return null;
  } catch (err) {
    const msg = message(err);
    console.error(`[staff] catalogue sync failed (${space}): ${msg}`);
    await d.query(
      `update ${t(space, "settings")} set catalogue_error = $1, catalogue_error_at = now() where id`,
      [msg],
    );
    return msg;
  }
}

async function runStock(d: Db, space: Space): Promise<string | null> {
  await d.query(`update ${t(space, "settings")} set stock_attempt_at = now() where id`);
  try {
    const s = await getSettings(d, space);
    if (!s.location_id) throw new ShopifyError("No pop-up location chosen.", false);
    if (space === "demo") await demoStockRefresh(d, s.demo_outage);
    else await syncStockLive(d, s.location_id);
    await d.query(
      `update ${t(space, "settings")} set stock_synced_at = now(), stock_error = null, stock_error_at = null where id`,
    );
    return null;
  } catch (err) {
    const msg = message(err);
    console.error(`[staff] stock sync failed (${space}): ${msg}`);
    // The cached figures stay; describe() marks them stale.
    await d.query(`update ${t(space, "settings")} set stock_error = $1, stock_error_at = now() where id`, [msg]);
    return msg;
  }
}

async function syncCatalogueLive(d: Db) {
  const { products, variants } = await fetchCatalogue();
  const keep = new Set(products.map((p) => p.id));
  await d.tx(async (tx) => {
    for (const p of products) {
      await tx.query(
        `insert into ${t("live", "products")} (id, title, handle, status, image_url, option_names, product_type, removed, synced_at)
         values ($1, $2, $3, $4, $5, $6::text::jsonb, $7, false, now())
         on conflict (id) do update set title = excluded.title, handle = excluded.handle, status = excluded.status,
           product_type = excluded.product_type,
           image_url = excluded.image_url, option_names = excluded.option_names, removed = false, synced_at = now()`,
        [
          p.id,
          p.title,
          p.handle,
          p.status,
          thumb(p.featuredMedia?.preview?.image?.url),
          JSON.stringify(p.options.map((o) => o.name)),
          groupOf(p),
        ],
      );
    }
    const seen: string[] = [];
    for (const v of variants) {
      if (!keep.has(v.product.id)) continue;
      seen.push(v.id);
      await tx.query(
        `insert into ${t("live", "variants")}
           (id, product_id, title, selected_options, sku, inventory_item_id, tracked, position, price, removed, synced_at)
         values ($1, $2, $3, $4::text::jsonb, $5, $6, $7, $8, $9, false, now())
         on conflict (id) do update set product_id = excluded.product_id, title = excluded.title,
           selected_options = excluded.selected_options, sku = excluded.sku,
           inventory_item_id = excluded.inventory_item_id, tracked = excluded.tracked,
           position = excluded.position, price = excluded.price, removed = false, synced_at = now()`,
        [
          v.id,
          v.product.id,
          v.title,
          JSON.stringify(v.selectedOptions),
          v.sku,
          v.inventoryItem?.id ?? null,
          v.inventoryItem?.tracked ?? null,
          v.position,
          v.price,
        ],
      );
    }
    // Products gone from Shopify (or archived) are hidden, not deleted, so old
    // enquiries and box assignments still make sense.
    await tx.query(`update ${t("live", "products")} set removed = true where not (id = any($1::text[]))`, [
      [...keep],
    ]);
    await tx.query(`update ${t("live", "variants")} set removed = true where not (id = any($1::text[]))`, [seen]);
  });
}

async function syncStockLive(d: Db, locationId: string) {
  const levels = await fetchStock(locationId);
  // Matched on inventory item ID (InventoryItem has no single `variant` field
  // in 2026-10; the catalogue sync stores each variant's inventory item).
  const byItem = new Map<string, { tracked: boolean; available: number | null }>();
  for (const l of levels) {
    const q = l.quantities.find((x) => x.name === "available");
    byItem.set(l.item.id, { tracked: l.item.tracked, available: q ? q.quantity : null });
  }
  const variants = await d.query<{ id: string; inventory_item_id: string | null; tracked: boolean | null }>(
    `select id, inventory_item_id, tracked from ${t("live", "variants")} where not removed`,
  );
  const ids: string[] = [];
  const states: string[] = [];
  const qty: (number | null)[] = [];
  for (const v of variants) {
    const lvl = v.inventory_item_id ? byItem.get(v.inventory_item_id) : undefined;
    // No inventory level at this location = not stocked here, which is
    // different from zero. Untracked = Shopify doesn't count it at all.
    const state = lvl ? (lvl.tracked ? "stocked" : "untracked") : v.tracked === false ? "untracked" : "not_stocked";
    ids.push(v.id);
    states.push(state);
    qty.push(state === "stocked" ? (lvl!.available ?? null) : null);
  }
  await writeStock(d, "live", locationId, ids, states, qty);
}

/** One statement for the whole location, so a minute's refresh is one round trip. */
export async function writeStock(
  d: Db,
  space: Space,
  locationId: string,
  ids: string[],
  states: string[],
  qty: (number | null)[],
) {
  await d.query(
    `insert into ${t(space, "stock")} (variant_id, location_id, state, available, synced_at)
     select v, $1, s, q, now() from unnest($2::text[], $3::text[], $4::int[]) as x(v, s, q)
     on conflict (variant_id) do update set location_id = excluded.location_id, state = excluded.state,
       available = excluded.available, synced_at = now()`,
    [locationId, ids, states, qty],
  );
}
