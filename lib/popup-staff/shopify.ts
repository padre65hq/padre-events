import "server-only";

/**
 * Shopify GraphQL Admin API, server-side only. Read-only: the scopes needed
 * are read_products, read_inventory and read_locations. Nothing here writes
 * to Shopify.
 *
 * API version is pinned. 2026-10 is the current stable release (Shopify
 * supports each for at least 12 months); change SHOPIFY_API_VERSION to move.
 *
 * Credentials, either:
 *   SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET  a Dev Dashboard app installed
 *       on the store. Exchanged for a 24-hour token (client credentials
 *       grant), cached in memory and renewed before it expires.
 *   SHOPIFY_ADMIN_TOKEN  the shpat_… token of an existing admin-created
 *       custom app (these can no longer be created, but old ones still work).
 */

export const DEFAULT_API_VERSION = "2026-10";

export class ShopifyError extends Error {
  constructor(
    message: string,
    public retryable: boolean,
  ) {
    super(message);
  }
}

function conf() {
  const shop = (process.env.SHOPIFY_STORE_DOMAIN ?? "").trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  return {
    shop,
    version: process.env.SHOPIFY_API_VERSION || DEFAULT_API_VERSION,
    adminToken: process.env.SHOPIFY_ADMIN_TOKEN,
    clientId: process.env.SHOPIFY_CLIENT_ID,
    clientSecret: process.env.SHOPIFY_CLIENT_SECRET,
  };
}

export function shopifyConfigured(): boolean {
  const c = conf();
  return /^[a-z0-9-]+\.myshopify\.com$/.test(c.shop) && Boolean(c.adminToken || (c.clientId && c.clientSecret));
}

let cachedToken: { token: string; expiresAt: number } | null = null;

async function accessToken(): Promise<string> {
  const c = conf();
  if (c.adminToken) return c.adminToken;
  if (cachedToken && cachedToken.expiresAt > Date.now() + 5 * 60_000) return cachedToken.token;
  const res = await fetch(`https://${c.shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: c.clientId ?? "",
      client_secret: c.clientSecret ?? "",
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new ShopifyError("Couldn't reach Shopify to sign in.", true);
  });
  if (!res.ok) {
    throw new ShopifyError(`Shopify refused the app credentials (HTTP ${res.status}).`, res.status >= 500);
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new ShopifyError("Shopify returned no access token.", false);
  cachedToken = { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return data.access_token;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type GqlError = { message: string; extensions?: { code?: string } };
type Throttle = { maximumAvailable: number; currentlyAvailable: number; restoreRate: number };
type GqlResponse<T> = {
  data?: T;
  errors?: GqlError[];
  extensions?: { cost?: { requestedQueryCost?: number; throttleStatus?: Throttle } };
};

/**
 * One GraphQL call with retries: HTTP 429 and THROTTLED wait for the bucket
 * to refill; 5xx and network errors back off exponentially (1s, 2s, 4s, 8s).
 * Any other error fails straight away.
 */
export async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const c = conf();
  if (!shopifyConfigured()) throw new ShopifyError("Shopify isn't connected yet.", false);
  let lastErr: ShopifyError | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await sleep(Math.min(8000, 1000 * 2 ** (attempt - 1)));
    let res: Response;
    try {
      res = await fetch(`https://${c.shop}/admin/api/${c.version}/graphql.json`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-shopify-access-token": await accessToken() },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
      });
    } catch (err) {
      if (err instanceof ShopifyError && !err.retryable) throw err;
      lastErr = new ShopifyError("Couldn't reach Shopify.", true);
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      cachedToken = null;
      throw new ShopifyError(`Shopify refused access (HTTP ${res.status}). Check the app's scopes.`, false);
    }
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after")) || 2;
      await sleep(wait * 1000);
      lastErr = new ShopifyError("Shopify rate limit.", true);
      continue;
    }
    if (res.status >= 500) {
      lastErr = new ShopifyError(`Shopify is having trouble (HTTP ${res.status}).`, true);
      continue;
    }
    const body = (await res.json().catch(() => ({}))) as GqlResponse<T>;
    if (body.errors?.length) {
      if (body.errors.some((e) => e.extensions?.code === "THROTTLED")) {
        const ts = body.extensions?.cost?.throttleStatus;
        const need = body.extensions?.cost?.requestedQueryCost ?? 100;
        const wait = ts ? Math.ceil(Math.max(0, need - ts.currentlyAvailable) / Math.max(1, ts.restoreRate)) : 2;
        await sleep(Math.min(10, wait + 1) * 1000);
        lastErr = new ShopifyError("Shopify rate limit.", true);
        continue;
      }
      throw new ShopifyError(`Shopify error: ${body.errors[0].message.slice(0, 200)}`, false);
    }
    if (!body.data) throw new ShopifyError("Shopify returned no data.", true);
    // Stay well inside the cost bucket between pages.
    const ts = body.extensions?.cost?.throttleStatus;
    if (ts && ts.currentlyAvailable < ts.maximumAvailable * 0.2) await sleep(1000);
    return body.data;
  }
  throw lastErr ?? new ShopifyError("Shopify request failed.", true);
}

// ---------------------------------------------------------------------------
// Queries. Page sizes keep every request well under the 1,000-point cost cap.
// ---------------------------------------------------------------------------

export const LOCATIONS_QUERY = /* GraphQL */ `
  query PopupLocations {
    locations(first: 50, includeInactive: false) {
      nodes { id name isActive }
    }
  }
`;

export const PRODUCTS_QUERY = /* GraphQL */ `
  query PopupProducts($after: String) {
    products(first: 50, after: $after, query: "status:active") {
      nodes {
        id
        title
        handle
        status
        productType
        category { name }
        collections(first: 10) { nodes { title } }
        options { name }
        featuredMedia { preview { image { url } } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const VARIANTS_QUERY = /* GraphQL */ `
  query PopupVariants($after: String) {
    productVariants(first: 100, after: $after) {
      nodes {
        id
        title
        position
        price
        sku
        selectedOptions { name value }
        product { id }
        inventoryItem { id tracked }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const STOCK_QUERY = /* GraphQL */ `
  query PopupStock($location: ID!, $after: String) {
    location(id: $location) {
      id
      inventoryLevels(first: 100, after: $after) {
        nodes {
          quantities(names: ["available"]) { name quantity }
          item { id tracked }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;

export type ShopifyLocation = { id: string; name: string; isActive: boolean };
export type ShopifyProduct = {
  id: string;
  title: string;
  productType: string;
  category: { name: string } | null;
  collections: { nodes: { title: string }[] };
  handle: string;
  status: string;
  options: { name: string }[];
  featuredMedia: { preview: { image: { url: string } | null } | null } | null;
};
export type ShopifyVariant = {
  id: string;
  title: string;
  price: string;
  position: number;
  sku: string | null;
  selectedOptions: { name: string; value: string }[];
  product: { id: string };
  inventoryItem: { id: string; tracked: boolean } | null;
};
type Page<N> = { nodes: N[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
export type StockLevel = {
  quantities: { name: string; quantity: number }[];
  item: { id: string; tracked: boolean };
};

export async function fetchLocations(): Promise<ShopifyLocation[]> {
  const data = await gql<{ locations: { nodes: ShopifyLocation[] } }>(LOCATIONS_QUERY);
  return data.locations.nodes;
}

async function paged<N>(fetchPage: (after: string | null) => Promise<Page<N>>, maxPages = 100): Promise<N[]> {
  const out: N[] = [];
  let after: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    const page = await fetchPage(after);
    out.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
  throw new ShopifyError("Catalogue is larger than expected; stopped paging.", false);
}

export async function fetchCatalogue(): Promise<{ products: ShopifyProduct[]; variants: ShopifyVariant[] }> {
  const products = await paged(
    async (after) => (await gql<{ products: Page<ShopifyProduct> }>(PRODUCTS_QUERY, { after })).products,
  );
  const variants = await paged(
    async (after) => (await gql<{ productVariants: Page<ShopifyVariant> }>(VARIANTS_QUERY, { after })).productVariants,
  );
  return { products, variants };
}

export async function fetchStock(locationId: string): Promise<StockLevel[]> {
  return paged(async (after) => {
    const data = await gql<{ location: { inventoryLevels: Page<StockLevel> } | null }>(STOCK_QUERY, {
      location: locationId,
      after,
    });
    if (!data.location) throw new ShopifyError("The configured pop-up location no longer exists in Shopify.", false);
    return data.location.inventoryLevels;
  });
}

/**
 * The group a product sits under in the app, in this order:
 *  1. the merchant's own product type, if set;
 *  2. the shop's own "type" collections (T Shirts, Caps, Foulards,
 *     Outerwear, Jeans, Tracksuits…) — the same grouping as the website.
 *     Collections that aren't a type are skipped: All Products, Homepage,
 *     empty ones, and seasons ("Spring '26", "Summer 2027");
 *  3. Shopify's standard category, with a few names matched to the shop's;
 *  4. Other.
 * A new type collection is picked up automatically on the next hourly sync.
 */
const NOT_A_TYPE = [/^all\b/i, /home\s*page/i, /\b(spring|summer|autumn|fall|winter|ss|aw)\b/i, /'\d{2}\b/, /\b20\d{2}\b/, /^core collection$/i];
const CATEGORY_NAMES: Record<string, string> = {
  "Baseball Caps": "Caps",
  "Scarves & Shawls": "Foulards",
  "T-Shirts": "T Shirts",
  Uncategorized: "Other",
};
export function groupOf(p: Pick<ShopifyProduct, "productType" | "category" | "collections">): string {
  const own = p.productType?.trim();
  if (own) return own;
  const types = (p.collections?.nodes ?? [])
    .map((c) => c.title.trim())
    .filter((t) => t && !NOT_A_TYPE.some((re) => re.test(t)))
    .sort((a, b) => a.localeCompare(b));
  if (types.length) return types[0];
  const name = p.category?.name?.trim();
  return name ? (CATEGORY_NAMES[name] ?? name) : "Other";
}

/** Shopify CDN images can be resized by URL; product tiles need ~200px. */
export function thumb(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname !== "cdn.shopify.com") return null;
    u.searchParams.set("width", "240");
    return u.toString();
  } catch {
    return null;
  }
}
