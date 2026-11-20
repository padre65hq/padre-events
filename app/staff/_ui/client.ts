"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

/** Browser helpers for the staff tool. Nothing here caches customer data. */

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
  get offline() {
    return this.status === 0;
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    connection.report(false);
    throw new ApiError(0, "network", "No connection — nothing was saved. Check the signal and try again.");
  }
  connection.report(true);
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string } & Record<string, unknown>;
  if (!res.ok) {
    if (res.status === 401 && data.error === "signed_out") window.location.assign("/staff/login");
    throw new ApiError(res.status, data.error ?? "error", data.message ?? "Something went wrong. Try again.", data);
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// Connection state: browser online flag plus the outcome of the last request.
// ---------------------------------------------------------------------------

const connection = (() => {
  let ok = true;
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((f) => f());
  return {
    report(v: boolean) {
      if (v !== ok) {
        ok = v;
        emit();
      }
    },
    get: () => ok && (typeof navigator === "undefined" || navigator.onLine),
    subscribe(f: () => void) {
      subs.add(f);
      window.addEventListener("online", f);
      window.addEventListener("offline", f);
      return () => {
        subs.delete(f);
        window.removeEventListener("online", f);
        window.removeEventListener("offline", f);
      };
    },
  };
})();

export function useOnline() {
  return useSyncExternalStore(connection.subscribe, connection.get, () => true);
}

// ---------------------------------------------------------------------------
// Polling that pauses while the tab is hidden and resumes immediately on show.
// ---------------------------------------------------------------------------

export function usePoll<T>(path: string | null, everyMs: number) {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: ApiError | null }>({
    path,
    data: null,
    error: null,
  });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!path) return;
    let live = true;
    const load = async () => {
      try {
        const d = await api<T>(path);
        if (live) setState({ path, data: d, error: null });
      } catch (e) {
        if (live && e instanceof ApiError) setState((s) => ({ ...s, path, error: e }));
      }
    };
    void load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && load(), everyMs);
    const onVis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("online", onVis);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("online", onVis);
    };
  }, [path, everyMs, tick]);

  // Data from a previous path (e.g. another filter) isn't shown as this one's.
  const data = state.path === path ? state.data : null;
  const setData = useCallback(
    (fn: (d: T | null) => T | null) => setState((s) => ({ ...s, data: fn(s.data) })),
    [],
  );
  return { data, setData, error: state.path === path ? state.error : null, loading: data === null, reload };
}

// ---------------------------------------------------------------------------
// Unsaved changes: warn on tab close/reload, and on in-app links.
// ---------------------------------------------------------------------------

export function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onBefore = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.dataset.noguard !== undefined) return;
      if (!confirm("You have unsaved changes. Leave without saving?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onBefore);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBefore);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "just now";
  if (s < 90) return "1 min ago";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
}

export function waited(iso: string, now = Date.now()): string {
  const m = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "<1 min";
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function clock(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
}

export function dayLabel(ymd: string, today: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  const t = new Date(`${today}T12:00:00Z`);
  const diff = Math.round((d.getTime() - t.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/** London calendar date, client side, for form defaults (server applies the same rule). */
export function londonToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
}
export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function newKey(): string {
  return crypto.randomUUID();
}
