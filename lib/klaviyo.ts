import "server-only";

/**
 * Klaviyo, read only: turns the profile ID in a personal email link
 * (club.padre65.com/?p={{ person.id }}) into that person's email and name.
 *
 * Needs KLAVIYO_PRIVATE_KEY: a private API key for the Padre65 Klaviyo account with
 * read access to profiles only (Daniel creates it in Klaviyo and pastes it into Vercel).
 * KLAVIYO_API_URL is overridable so local tests can point at a stub; nothing else should
 * set it.
 */

const API = process.env.KLAVIYO_API_URL ?? "https://a.klaviyo.com/api";
const REVISION = process.env.KLAVIYO_REVISION ?? "2024-10-15";

/** Klaviyo profile IDs are 26-character ULIDs; allow a little slack, nothing else. */
export const PROFILE_ID = /^[0-9A-Za-z]{20,40}$/;

export type KlaviyoPerson = { email: string; firstName: string; lastName: string };

export function klaviyoConfigured(): boolean {
  return Boolean(process.env.KLAVIYO_PRIVATE_KEY);
}

/** The person behind a profile ID, or null when Klaviyo doesn't know it (or it has no email). */
export async function klaviyoProfile(id: string): Promise<KlaviyoPerson | null> {
  if (!PROFILE_ID.test(id)) return null;
  const key = process.env.KLAVIYO_PRIVATE_KEY;
  if (!key) throw new Error("KLAVIYO_PRIVATE_KEY is not set.");
  const res = await fetch(
    `${API}/profiles/${encodeURIComponent(id)}/?fields%5Bprofile%5D=email,first_name,last_name`,
    {
      headers: { Authorization: `Klaviyo-API-Key ${key}`, accept: "application/vnd.api+json", revision: REVISION },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    },
  );
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`Klaviyo profile lookup failed (HTTP ${res.status}).`);
  const body = (await res.json()) as {
    data?: { attributes?: { email?: string | null; first_name?: string | null; last_name?: string | null } };
  };
  const a = body.data?.attributes;
  if (!a?.email) return null;
  return { email: a.email.trim(), firstName: (a.first_name ?? "").trim(), lastName: (a.last_name ?? "").trim() };
}
