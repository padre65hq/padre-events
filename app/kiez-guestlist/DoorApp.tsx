"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import styles from "./door.module.css";

/* -----------------------------------------------------------------------------
 * The bouncer's screen. Search first, All guests second. One tap marks a guest
 * in; taking the mark off asks again in a sheet that has to be confirmed.
 * Names only — the server never sends anything else.
 * -------------------------------------------------------------------------- */

type Guest = { key: string; name: string; arrivedAt: string | null };
type View = "search" | "all";
type Filter = "all" | "waiting" | "in";

const POLL_MS = 8_000;

function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.]/g, "");
}

function tokens(text: string): string[] {
  return fold(text).split(/[\s-]+/).filter(Boolean);
}

/** Every word typed must start a word of the name — or, for "Pa." style surnames, be started by it. */
function matches(query: string[], name: string): boolean {
  const words = tokens(name);
  return query.every((q) => words.some((w) => w.startsWith(q) || (w.length <= 3 && q.startsWith(w))));
}

function clock(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export default function DoorApp({ test }: { test: boolean }) {
  const [guests, setGuests] = useState<Guest[] | null>(null);
  const [view, setView] = useState<View>("search");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [confirming, setConfirming] = useState<Guest | null>(null);
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const [offline, setOffline] = useState(false);
  const pending = useRef(new Map<string, boolean>());
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set());
  const inFlight = useRef(false);
  const searchBox = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const suffix = test ? "?test=door" : "";

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const response = await fetch(`/api/door${suffix}`, { cache: "no-store" });
      if (response.status === 401) {
        router.refresh();
        return;
      }
      const data = (await response.json().catch(() => null)) as { ok: boolean; guests?: Guest[] } | null;
      if (!response.ok || !data?.guests) throw new Error();
      // A mark still on its way keeps the state the bouncer gave it.
      setGuests(
        data.guests.map((g) =>
          pending.current.has(g.key)
            ? { ...g, arrivedAt: pending.current.get(g.key) ? (g.arrivedAt ?? new Date().toISOString()) : null }
            : g,
        ),
      );
      setOffline(false);
    } catch {
      setOffline(true);
    } finally {
      inFlight.current = false;
    }
  }, [router, suffix]);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.bad ? 5000 : 2200);
    return () => clearTimeout(timer);
  }, [toast]);

  const mark = useCallback(
    async (guest: Guest, arrived: boolean) => {
      const before = guest.arrivedAt;
      pending.current.set(guest.key, arrived);
      setBusyKeys(new Set(pending.current.keys()));
      const optimistic = arrived ? new Date().toISOString() : null;
      setGuests((list) => list?.map((g) => (g.key === guest.key ? { ...g, arrivedAt: optimistic } : g)) ?? list);
      try {
        const response = await fetch("/api/door", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: guest.key, arrived, test }),
        });
        const data = (await response.json().catch(() => null)) as { ok?: boolean; arrivedAt?: string | null; message?: string } | null;
        if (!response.ok || !data?.ok) throw new Error(data?.message ?? "Didn’t save. Try again.");
        setGuests((list) => list?.map((g) => (g.key === guest.key ? { ...g, arrivedAt: data.arrivedAt ?? null } : g)) ?? list);
        setToast({ text: arrived ? `${guest.name} — in` : `${guest.name} — marked not arrived` });
      } catch (error) {
        setGuests((list) => list?.map((g) => (g.key === guest.key ? { ...g, arrivedAt: before } : g)) ?? list);
        setToast({ text: error instanceof Error && error.message ? error.message : "Didn’t save. Try again.", bad: true });
      } finally {
        pending.current.delete(guest.key);
        setBusyKeys(new Set(pending.current.keys()));
      }
    },
    [test],
  );

  const inCount = guests?.filter((g) => g.arrivedAt).length ?? 0;

  const results = useMemo(() => {
    if (!guests) return [];
    const q = tokens(query);
    if (!q.length) return [];
    return guests.filter((g) => matches(q, g.name));
  }, [guests, query]);

  const allList = useMemo(() => {
    if (!guests) return [];
    return guests.filter((g) => (filter === "in" ? g.arrivedAt : filter === "waiting" ? !g.arrivedAt : true));
  }, [guests, filter]);

  function row(guest: Guest, showLetter?: string) {
    const isIn = Boolean(guest.arrivedAt);
    const busy = busyKeys.has(guest.key);
    return (
      <li key={guest.key} className={`${styles.row} ${isIn ? styles.rowIn : ""}`}>
        {showLetter ? <span className={styles.letter}>{showLetter}</span> : null}
        <div className={styles.who}>
          <span className={styles.name}>{guest.name}</span>
        </div>
        {isIn ? (
          <div className={styles.inBlock}>
            <span className={styles.inBadge}>✓ In {clock(guest.arrivedAt)}</span>
            <button className={styles.undo} type="button" disabled={busy} onClick={() => setConfirming(guest)}>
              Undo
            </button>
          </div>
        ) : (
          <button className={styles.arrive} type="button" disabled={busy} onClick={() => mark(guest, true)}>
            Arrived
          </button>
        )}
      </li>
    );
  }

  return (
    <main className={styles.shell}>
      <header className={styles.top}>
        <div className={styles.topLine}>
          <span className={styles.event}>Kiez door{test ? " · TEST" : ""}</span>
          <span className={styles.count}>
            <strong>{inCount}</strong> in
          </span>
        </div>
        {offline ? <p className={styles.offline}>No connection — showing the last list we had.</p> : null}
        {view === "search" ? (
          <div className={styles.searchWrap}>
            <input
              ref={searchBox}
              className={styles.search}
              type="search"
              placeholder="Search a name"
              autoFocus
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <button
                className={styles.clear}
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  searchBox.current?.focus();
                }}
              >
                ×
              </button>
            ) : null}
          </div>
        ) : (
          <div className={styles.filters} role="tablist">
            {(
              [
                ["all", "All"],
                ["waiting", "Not in"],
                ["in", `In ${inCount}`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                className={styles.filter}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </header>

      <section className={styles.body}>
        {!guests ? (
          <p className={styles.hint}>{offline ? "Couldn’t load the list. Retrying…" : "Loading the list…"}</p>
        ) : view === "search" ? (
          query.trim() === "" ? (
            <p className={styles.hint}>Type the first few letters of their first name.</p>
          ) : results.length === 0 ? (
            <p className={styles.hint}>
              No one called “{query.trim()}” on the list.
              <br />
              Try fewer letters, or check All guests.
            </p>
          ) : (
            <ul className={styles.list}>{results.map((g) => row(g))}</ul>
          )
        ) : allList.length === 0 ? (
          <p className={styles.hint}>No one here yet.</p>
        ) : (
          <ul className={styles.list}>
            {allList.map((g, i) => {
              const letter = g.name.charAt(0).toUpperCase();
              const previous = i > 0 ? allList[i - 1].name.charAt(0).toUpperCase() : "";
              return row(g, letter !== previous ? letter : undefined);
            })}
          </ul>
        )}
      </section>

      <nav className={styles.tabs}>
        <button
          type="button"
          className={styles.tab}
          aria-current={view === "search" ? "page" : undefined}
          onClick={() => {
            setView("search");
            setTimeout(() => searchBox.current?.focus(), 0);
          }}
        >
          Search
        </button>
        <button
          type="button"
          className={styles.tab}
          aria-current={view === "all" ? "page" : undefined}
          onClick={() => setView("all")}
        >
          All guests
        </button>
      </nav>

      {toast ? (
        <div className={`${styles.toast} ${toast.bad ? styles.toastBad : ""}`} role="status">
          {toast.text}
        </div>
      ) : null}

      {confirming ? (
        <div className={styles.scrim} onClick={() => setConfirming(null)}>
          <div className={styles.sheet} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <p className={styles.sheetTitle}>Mark {confirming.name} as NOT arrived?</p>
            <p className={styles.sheetNote}>
              They were marked in at {clock(confirming.arrivedAt)}. Only do this if it was a mistake.
            </p>
            <button className={styles.keep} type="button" autoFocus onClick={() => setConfirming(null)}>
              Keep them in
            </button>
            <button
              className={styles.danger}
              type="button"
              onClick={() => {
                const guest = confirming;
                setConfirming(null);
                mark(guest, false);
              }}
            >
              Yes, mark not arrived
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
