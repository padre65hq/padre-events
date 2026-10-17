"use client";

/** Small browser helpers shared by the Social screens. */

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
      cache: "no-store",
      signal: init.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "network", "You appear to be offline. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) {
    if (res.status === 401 && data.error === "signed_out" && typeof window !== "undefined") {
      window.location.assign("/social");
    }
    // Photos switched back to coming soon while this page was open.
    if (res.status === 403 && data.error === "photos_not_live" && typeof window !== "undefined") {
      window.location.assign("/social");
    }
    throw new ApiError(res.status, data.error ?? "error", data.message ?? "Something went wrong. Try again.");
  }
  return data as T;
}

const compact = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 });
const plain = new Intl.NumberFormat("en-GB");

export function count(n: number) {
  return n >= 10_000 ? compact.format(n) : plain.format(n);
}

export function bytes(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function fileType(mime: string) {
  return { "image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WebP", "image/heic": "HEIC" }[mime] ?? "Image";
}

const rtf = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

export function when(iso: string) {
  const diff = (Date.parse(iso) - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return "just now";
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 7 * 86_400) return rtf.format(Math.round(diff / 86_400), "day");
  return dateFmt.format(new Date(iso));
}

export function requestId() {
  return crypto.randomUUID();
}

/** sessionStorage can throw (private mode, blocked storage); never let it break a page. */
export const session = {
  get(key: string): string | null {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      sessionStorage.setItem(key, value);
    } catch {}
  },
  del(key: string) {
    try {
      sessionStorage.removeItem(key);
    } catch {}
  },
};
