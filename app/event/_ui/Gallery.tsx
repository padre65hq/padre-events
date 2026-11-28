"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import styles from "../social.module.css";
import { CommentIcon, HeartIcon, Loader } from "./bits";
import { api, ApiError, count, session } from "./client";
import Header from "./Header";

type Card = { id: string; w: number; h: number; thumb: string; likes: number; comments: number; liked: boolean };
type Page = {
  snap: string;
  tab: "yours" | "all";
  page: number;
  pages: number;
  total: number;
  pageSize: number;
  items: Card[];
  taggedTotal: number;
};

const snapKey = (tab: string) => `p65s:snap:${tab}`;
const scrollKey = (tab: string, page: number) => `p65s:scroll:${tab}:${page}`;
export const FOCUS_KEY = "p65s:focus";

/**
 * A fresh load of the page (reload, new visit) starts a new ranking snapshot;
 * moving between pages, tabs and photos keeps the one already open.
 */
function isReload() {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return nav?.type === "reload";
  } catch {
    return false;
  }
}

let reloadHandled = false;

export default function Gallery({
  tab,
  page,
  first,
  label,
  hasTagged = true,
}: {
  tab: "yours" | "all";
  page: number;
  first: boolean;
  label: string;
  /** False hides the "Your photos" tab: nobody has tagged this guest yet. */
  hasTagged?: boolean;
}) {
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const restored = useRef(false);

  // No state is set before the first await, so this can run from an effect.
  const load = useCallback(async () => {
    if (!reloadHandled) {
      reloadHandled = true;
      if (isReload()) {
        session.del(snapKey("all"));
        session.del(snapKey("yours"));
      }
    }
    const snap = session.get(snapKey(tab));
    try {
      const q = new URLSearchParams({ tab, page: String(page) });
      if (snap) q.set("snap", snap);
      const r = await api<Page>(`/event/api/gallery?${q}`);
      session.set(snapKey(tab), r.snap);
      setData(r);
      setError("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }, [tab, page]);

  useEffect(() => {
    restored.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    load();
  }, [load]);

  // Return to the same place: the photo just viewed, or the last scroll offset.
  useLayoutEffect(() => {
    if (!data || restored.current) return;
    restored.current = true;
    const focus = session.get(FOCUS_KEY);
    session.del(FOCUS_KEY);
    const el = focus ? document.getElementById(`card-${focus}`) : null;
    if (el) {
      el.scrollIntoView({ block: "center" });
      el.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
      return;
    }
    const y = Number(session.get(scrollKey(tab, data.page)) ?? 0);
    window.scrollTo(0, y > 0 ? y : 0);
  }, [data, tab]);

  useEffect(() => {
    const save = () => data && session.set(scrollKey(tab, data.page), String(window.scrollY));
    window.addEventListener("pagehide", save);
    return () => {
      save();
      window.removeEventListener("pagehide", save);
    };
  }, [data, tab]);

  const href = (t: string, p = 1) => `/event?tab=${t}${p > 1 ? `&page=${p}` : ""}`;

  return (
    <>
      <Header label={label} />
      <nav className={styles.tabs} aria-label="Photos">
        {hasTagged && (
          <Link className={styles.tab} href={href("yours")} aria-current={tab === "yours" ? "page" : undefined}>
            Your photos
          </Link>
        )}
        <Link className={styles.tab} href={href("all")} aria-current={tab === "all" ? "page" : undefined}>
          All photos
        </Link>
      </nav>

      {data && data.items.length > 0 && <p className={styles.prompt}>Click an image to like, comment and save</p>}

      {tab === "all" && first && data && data.taggedTotal === 0 && (
        <p className={styles.note}>No photos of you yet, so here’s everything. Photos you’re tagged in will appear under Your photos.</p>
      )}

      {loading && !data && (
        <div className={styles.centre}>
          <Loader label="Loading photos" large />
        </div>
      )}

      {error && (
        <div className={styles.problem} role="alert">
          <p>{error}</p>
          <button
            className={styles.btn}
            onClick={() => {
              setLoading(true);
              setError("");
              load();
            }}
          >
            Try again
          </button>
        </div>
      )}

      {data && !error && (
        <>
          {data.items.length === 0 ? (
            <>
              <p className={styles.note}>
                {tab === "yours" ? "No photos of you yet. When you’re tagged in one it will appear here." : "No photos yet."}
              </p>
              <ul className={styles.grid}>
                <UploadTile />
              </ul>
            </>
          ) : (
            <ul className={styles.grid} aria-busy={loading}>
              {data.items.map((c, i) => (
                <PhotoCard key={c.id} card={c} eager={i < 4} tab={tab} snap={data.snap} />
              ))}
              {data.page === data.pages && <UploadTile />}
            </ul>
          )}

          {data.pages > 1 && (
            <nav className={styles.pager} aria-label="Pages">
              <Link
                className={styles.btn}
                href={href(tab, data.page - 1)}
                aria-disabled={data.page <= 1}
                tabIndex={data.page <= 1 ? -1 : undefined}
              >
                Previous
              </Link>
              <span className={styles.pagerLabel} aria-live="polite">
                Page {data.page} of {data.pages}
              </span>
              <Link
                className={styles.btn}
                href={href(tab, data.page + 1)}
                aria-disabled={data.page >= data.pages}
                tabIndex={data.page >= data.pages ? -1 : undefined}
              >
                Next
              </Link>
            </nav>
          )}
        </>
      )}
    </>
  );
}

/** The last tile in the gallery: a way in to uploading your own photos. */
function UploadTile() {
  return (
    <li className={styles.card}>
      <Link className={`${styles.thumbLink} ${styles.uploadTile}`} href="/event/upload">
        <svg viewBox="0 0 24 24" aria-hidden="true" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M12 5v14M5 12h14" strokeLinecap="round" />
        </svg>
        <span>Upload</span>
      </Link>
    </li>
  );
}

function PhotoCard({ card, eager, tab, snap }: { card: Card; eager: boolean; tab: string; snap: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [liked, setLiked] = useState(card.liked);
  const [likes, setLikes] = useState(card.likes);
  const [busy, setBusy] = useState(false);
  const img = useRef<HTMLImageElement>(null);

  // A cached image can finish before React attaches onLoad.
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth > 0) setState("loaded");
  }, [attempt]);

  const toggle = async () => {
    if (busy) return;
    const next = !liked;
    setBusy(true);
    setLiked(next);
    setLikes((n) => n + (next ? 1 : -1));
    try {
      const r = await api<{ liked: boolean; likes: number }>(`/event/api/photos/${card.id}/like`, { body: { liked: next } });
      setLiked(r.liked);
      setLikes(r.likes);
    } catch {
      setLiked(!next);
      setLikes((n) => n + (next ? -1 : 1));
    } finally {
      setBusy(false);
    }
  };

  const detail = `/event/photo/${card.id}?tab=${tab}&snap=${snap}`;

  return (
    <li className={styles.card} id={`card-${card.id}`}>
      <Link className={styles.thumbLink} href={detail} aria-label="Open photo">
        {/* eslint-disable-next-line @next/next/no-img-element -- signed private URLs, already resized */}
        <img
          key={attempt}
          ref={img}
          src={card.thumb}
          alt=""
          width={card.w}
          height={card.h}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          decoding="async"
          data-loaded={state === "loaded"}
          onLoad={() => setState("loaded")}
          onError={() => setState("error")}
        />
        {state === "loading" && (
          <span className={styles.thumbState}>
            <Loader label="Loading photo" hideLabel />
          </span>
        )}
      </Link>
      {state === "error" && (
        <div className={styles.thumbState} style={{ position: "static", padding: "8px 0" }}>
          <span>Couldn’t load</span>
          <button
            className={styles.btn}
            onClick={() => {
              setState("loading");
              setAttempt((a) => a + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}
      <div className={styles.meta}>
        <button
          className={styles.metaBtn}
          aria-pressed={liked}
          aria-label={liked ? `Unlike. ${likes} likes` : `Like. ${likes} likes`}
          onClick={toggle}
        >
          <HeartIcon filled={liked} />
          <span aria-hidden="true">{count(likes)}</span>
        </button>
        <Link className={styles.metaBtn} href={`${detail}#comments`} aria-label={`${card.comments} comments`}>
          <CommentIcon />
          <span aria-hidden="true">{count(card.comments)}</span>
        </Link>
      </div>
    </li>
  );
}
