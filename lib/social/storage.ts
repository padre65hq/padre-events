import "server-only";

import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { signLocal } from "./secrets";

/**
 * Private object storage.
 *
 * Production: Cloudflare R2 through its S3-compatible API. The bucket is never
 * public; every byte a browser receives comes from a short-lived signed URL
 * that the server issues only after checking the session and the photo.
 *
 * Signed GET URLs are time-bucketed: within a ten-minute window the same
 * object gets the same URL, so the browser can cache thumbnails instead of
 * fetching them again on every page.
 *
 * Local: files under .social-data/storage, served by a development-only route
 * that checks the same kind of signature.
 */

export type Head = { size: number; contentType: string | null };

export interface Storage {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  head(key: string): Promise<Head | null>;
  remove(key: string): Promise<void>;
  signedGet(key: string, opts?: { downloadName?: string; contentType?: string }): Promise<string>;
  signedPut(key: string, contentType: string, bytes: number): Promise<string>;
  /** Origin the browser must be allowed to reach (for CSP), or null if same-origin. */
  origin(): string | null;
}

const BUCKET_SEC = 600;

/** A URL issued now stays valid for at least BUCKET_SEC and at most twice that. */
function bucketTimes() {
  const now = Math.floor(Date.now() / 1000);
  const start = now - (now % BUCKET_SEC);
  return { start, expiresIn: BUCKET_SEC * 2, expiresAt: start + BUCKET_SEC * 2 };
}

function contentDisposition(name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// ---------------------------------------------------------------------------
// R2
// ---------------------------------------------------------------------------

async function r2(): Promise<Storage> {
  const { AwsClient } = await import("aws4fetch");
  const account = process.env.R2_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!account || !bucket || !accessKeyId || !secretAccessKey) throw new Error("R2 settings are incomplete");

  const client = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });
  const host = `https://${account}.r2.cloudflarestorage.com`;
  const url = (key: string) => `${host}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

  const check = async (res: Response, what: string) => {
    if (!res.ok) throw new Error(`R2 ${what} failed: ${res.status}`);
    return res;
  };

  return {
    async put(key, body, contentType) {
      // R2 needs the length up front (411 otherwise). On Vercel, a byte array
      // passed through the patched fetch can go out as a stream with no
      // length, so send an exact-size ArrayBuffer with Content-Length signed in.
      const exact = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
      const signed = await client.sign(url(key), {
        method: "PUT",
        body: exact,
        headers: { "content-type": contentType, "content-length": String(body.byteLength) },
      });
      await check(
        await fetch(signed.url, { method: "PUT", headers: signed.headers, body: exact, cache: "no-store" }),
        "put",
      );
    },
    async get(key) {
      const res = await check(await client.fetch(url(key)), "get");
      return new Uint8Array(await res.arrayBuffer());
    },
    async head(key) {
      const res = await client.fetch(url(key), { method: "HEAD" });
      if (res.status === 404) return null;
      await check(res, "head");
      return { size: Number(res.headers.get("content-length") ?? 0), contentType: res.headers.get("content-type") };
    },
    async remove(key) {
      const res = await client.fetch(url(key), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`R2 delete failed: ${res.status}`);
    },
    async signedGet(key, opts = {}) {
      const { start, expiresIn } = bucketTimes();
      const u = new URL(url(key));
      u.searchParams.set("X-Amz-Expires", String(expiresIn));
      if (opts.downloadName) u.searchParams.set("response-content-disposition", contentDisposition(opts.downloadName));
      if (opts.contentType) u.searchParams.set("response-content-type", opts.contentType);
      const datetime = new Date(start * 1000).toISOString().replace(/[:-]|\.\d{3}/g, "");
      const signed = await client.sign(u.toString(), { method: "GET", aws: { signQuery: true, datetime } });
      return signed.url;
    },
    async signedPut(key, contentType) {
      const u = new URL(url(key));
      u.searchParams.set("X-Amz-Expires", "900");
      const signed = await client.sign(u.toString(), {
        method: "PUT",
        headers: { "content-type": contentType },
        aws: { signQuery: true, allHeaders: true },
      });
      return signed.url;
    },
    origin: () => host,
  };
}

// ---------------------------------------------------------------------------
// Local disk (development only)
// ---------------------------------------------------------------------------

const LOCAL_ROOT = path.join(process.cwd(), ".social-data", "storage");

export function localPath(key: string): string {
  const p = path.join(LOCAL_ROOT, ...key.split("/"));
  if (!p.startsWith(LOCAL_ROOT + path.sep)) throw new Error("Bad object key");
  return p;
}

export function localSignature(method: string, key: string, exp: number, extra = ""): string {
  return signLocal(`${method}\n${key}\n${exp}\n${extra}`);
}

function local(): Storage {
  return {
    async put(key, body) {
      const p = localPath(key);
      await mkdir(path.dirname(p), { recursive: true });
      await writeFile(p, body);
    },
    async get(key) {
      return new Uint8Array(await readFile(localPath(key)));
    },
    async head(key) {
      try {
        const s = await stat(localPath(key));
        return { size: s.size, contentType: null };
      } catch {
        return null;
      }
    },
    async remove(key) {
      await rm(localPath(key), { force: true });
    },
    async signedGet(key, opts = {}) {
      const { expiresAt } = bucketTimes();
      const name = opts.downloadName ?? "";
      const q = new URLSearchParams({ k: key, e: String(expiresAt) });
      if (name) q.set("n", name);
      q.set("s", localSignature("GET", key, expiresAt, name));
      return `/social/api/dev-media?${q}`;
    },
    async signedPut(key, contentType, bytes) {
      const exp = Math.floor(Date.now() / 1000) + 900;
      const q = new URLSearchParams({ k: key, e: String(exp), t: contentType, b: String(bytes) });
      q.set("s", localSignature("PUT", key, exp, `${contentType}\n${bytes}`));
      return `/social/api/dev-media?${q}`;
    },
    origin: () => null,
  };
}

let instance: Promise<Storage> | null = null;

export function storageDriver(): "r2" | "local" {
  const d = process.env.SOCIAL_STORAGE_DRIVER ?? (process.env.R2_BUCKET ? "r2" : "local");
  if (d !== "r2" && d !== "local") throw new Error("SOCIAL_STORAGE_DRIVER must be r2 or local");
  if (d === "local" && process.env.VERCEL) throw new Error("Local storage cannot run on Vercel");
  return d;
}

export function storage(): Promise<Storage> {
  instance ??= storageDriver() === "r2" ? r2() : Promise.resolve(local());
  return instance;
}

/** Server-generated keys only. Never derived from a filename. */
export const keys = {
  original: (photoId: string, ext: string) => `originals/${photoId}.${ext}`,
  preview: (photoId: string, ext: string) => `previews/${photoId}.${ext}`,
  thumb: (photoId: string, ext: string) => `thumbnails/${photoId}.${ext}`,
  staged: (uploadId: string) => `staging/${uploadId}`,
};
