import { readFile } from "node:fs/promises";

import { localPath, localSignature, storageDriver } from "@/lib/social/storage";
import { safeEqualStr } from "@/lib/social/secrets";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/**
 * Development stand-in for R2 signed URLs. Refuses to serve anything unless
 * the local storage driver is in use, so it is inert in production.
 */
export async function GET(req: Request) {
  if (process.env.VERCEL || storageDriver() !== "local") return new Response("Not found", { status: 404 });
  const q = new URL(req.url).searchParams;
  const key = q.get("k") ?? "";
  const exp = Number(q.get("e"));
  const name = q.get("n") ?? "";
  const sig = q.get("s") ?? "";
  if (!key || !Number.isFinite(exp) || exp < Date.now() / 1000) return new Response("Expired", { status: 403 });
  if (!safeEqualStr(sig, localSignature("GET", key, exp, name))) return new Response("Forbidden", { status: 403 });

  let body: Buffer;
  try {
    body = await readFile(localPath(key));
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const ext = key.split(".").pop() ?? "";
  const type =
    { webp: "image/webp", jpg: "image/jpeg", png: "image/png", heic: "image/heic" }[ext] ?? "application/octet-stream";
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Content-Length": String(body.byteLength),
    "Cache-Control": `private, max-age=${Math.max(0, Math.floor(exp - Date.now() / 1000))}`,
  };
  if (name) {
    const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    headers["Content-Disposition"] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  }
  return new Response(new Uint8Array(body), { headers });
}
