import "server-only";

import { NextResponse } from "next/server";
import type { ZodType } from "zod";

/**
 * Request plumbing shared by every /event/api route.
 *
 * CSRF: cookies are SameSite=Lax, and on top of that every state-changing
 * request must carry a same-origin Origin header and a JSON body. A form on
 * another site can do neither.
 */

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message ?? code);
  }
}

const NO_STORE = { "Cache-Control": "no-store, private, max-age=0" };

export function json(data: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return NextResponse.json(data, { status: init.status ?? 200, headers: { ...NO_STORE, ...init.headers } });
}

export function fail(err: unknown) {
  if (err instanceof HttpError) {
    return json({ error: err.code, message: err.message, ...err.extra }, { status: err.status });
  }
  // Log the shape of the failure, never request data: bodies can carry codes.
  console.error("[social] unhandled", err instanceof Error ? `${err.name}: ${err.message}` : "unknown");
  return json({ error: "server_error", message: "Something went wrong. Try again." }, { status: 500 });
}

/** Wraps a handler so thrown HttpErrors become responses. */
export function handler<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      return fail(err);
    }
  };
}

function allowedOrigins(): string[] {
  // The production origin is fixed rather than read from NEXT_PUBLIC_SITE_URL,
  // whose stored value on Vercel turned out not to match it exactly.
  const list = ["https://club.padre65.com", "https://events.padre65.com"];
  if (process.env.NEXT_PUBLIC_SITE_URL) list.push(process.env.NEXT_PUBLIC_SITE_URL);
  if (process.env.NODE_ENV !== "production") list.push("http://localhost:3000", "http://127.0.0.1:3000");
  if (process.env.SOCIAL_EXTRA_ORIGINS) list.push(...process.env.SOCIAL_EXTRA_ORIGINS.split(","));
  if (process.env.VERCEL_URL) list.push(`https://${process.env.VERCEL_URL}`);
  if (process.env.VERCEL_BRANCH_URL) list.push(`https://${process.env.VERCEL_BRANCH_URL}`);
  return list.map((o) => o.trim().replace(/\/$/, ""));
}

export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin || !allowedOrigins().includes(origin)) throw new HttpError(403, "bad_origin", "Request refused.");
}

export async function readJson<T>(req: Request, schema: ZodType<T>, maxBytes = 16_384): Promise<T> {
  assertSameOrigin(req);
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    throw new HttpError(415, "bad_content_type");
  }
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "too_large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "bad_json");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "invalid", "Check the details and try again.");
  return parsed.data;
}

/** Vercel sets x-forwarded-for; the left-most entry is the client. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "local").trim();
}
