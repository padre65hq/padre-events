import { requireStaff } from "@/lib/popup-staff/auth";
import { fetchLocations, ShopifyError, shopifyConfigured } from "@/lib/popup-staff/shopify";
import { handler, HttpError, json } from "@/lib/social/http";

export const preferredRegion = "dub1";

export const GET = handler(async () => {
  const s = await requireStaff("manager");
  if (s.space === "demo") {
    return json({ locations: [{ id: "gid://shopify/Location/demo", name: "Pop-up (demo)", isActive: true }] });
  }
  if (!shopifyConfigured()) {
    throw new HttpError(503, "not_connected", "Shopify is not connected yet. See the setup notes.");
  }
  try {
    return json({ locations: await fetchLocations() });
  } catch (err) {
    throw new HttpError(502, "shopify", err instanceof ShopifyError ? err.message : "Could not reach Shopify.");
  }
});
