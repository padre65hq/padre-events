"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import styles from "../social.module.css";
import { CommentIcon, HeartIcon, Loader } from "./bits";
import { api, ApiError, bytes, count, session } from "./client";
import Comments from "./Comments";
import { FOCUS_KEY } from "./Gallery";
import Header from "./Header";
import Lightbox from "./Lightbox";
import ShareButton from "./ShareRow";
import TagOverlay from "./TagOverlay";

type Tag = { id: string; label: string; x: number; y: number; dx: number; dy: number; url?: string; name?: string };
type Detail = {
  id: string;
  w: number;
  h: number;
  preview: string;
  likes: number;
  comments: number;
  liked: boolean;
  download: { bytes: number; type: string };
  previewBytes: number;
  tags: { people: Tag[]; products: (Tag & { name: string; url: string })[] };
  snap: string;
  tab: "yours" | "all";
  position: { index: number; total: number; page: number } | null;
  prev: string | null;
  next: string | null;
};

function TagIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" strokeLinecap="round" />
    </svg>
  );
}

function ExpandIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function PhotoView({ id, tab, snap, label, me }: { id: string; tab: "yours" | "all"; snap: string | null; label: string; me: string }) {
  const router = useRouter();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [imgState, setImgState] = useState<"loading" | "loaded" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [showTags, setShowTags] = useState(false);
  const [full, setFull] = useState(false);
  const [liked, setLiked] = useState(false);
  const [likes, setLikes] = useState(0);
  const [comments, setComments] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  const focusComment = () => {
    const box = document.querySelector<HTMLTextAreaElement>("#comments textarea");
    box?.scrollIntoView({ behavior: "smooth", block: "center" });
    box?.focus({ preventScroll: true });
  };

  // No state is set before the first await, so this can run from an effect.
  const load = useCallback(async () => {
    const s = snap ?? session.get(`p65s:snap:${tab}`);
    const q = new URLSearchParams({ tab });
    if (s) q.set("snap", s);
    try {
      const r = await api<Detail>(`/event/api/photos/${id}?${q}`);
      session.set(`p65s:snap:${tab}`, r.snap);
      setError("");
      setD(r);
      setLiked(r.liked);
      setLikes(r.likes);
      setComments(r.comments);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
    }
  }, [id, tab, snap]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    load();
  }, [load]);

  // Move focus to the new photo for keyboard and screen-reader users.
  useEffect(() => {
    if (d) heading.current?.focus({ preventScroll: true });
  }, [d]);

  // Qualified view: the detail stays visible for three seconds.
  useEffect(() => {
    if (!d) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (t) clearTimeout(t);
      t = document.visibilityState === "visible" ? setTimeout(() => api(`/event/api/photos/${d.id}/view`, { body: {} }).catch(() => {}), 3000) : null;
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => {
      if (t) clearTimeout(t);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [d]);

  const go = useCallback(
    (target: string | null) => {
      if (!target || !d) return;
      router.push(`/event/photo/${target}?tab=${tab}&snap=${d.snap}`);
    },
    [d, router, tab],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (full) return;
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, [contenteditable]") || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === "ArrowLeft") go(d?.prev ?? null);
      if (e.key === "ArrowRight") go(d?.next ?? null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [d, go, full]);

  const closeFull = useCallback(() => setFull(false), []);

  const backHref = `/event?tab=${tab}${d?.position && d.position.page > 1 ? `&page=${d.position.page}` : ""}`;

  const toggleLike = async () => {
    const next = !liked;
    setLiked(next);
    setLikes((n) => n + (next ? 1 : -1));
    try {
      const r = await api<{ liked: boolean; likes: number }>(`/event/api/photos/${id}/like`, { body: { liked: next } });
      setLiked(r.liked);
      setLikes(r.likes);
    } catch {
      setLiked(!next);
      setLikes((n) => n + (next ? -1 : 1));
    }
  };

  const allTags = d ? [...d.tags.people, ...d.tags.products] : [];
  const alt = d?.tags.people.length ? `Photo with ${d.tags.people.map((p) => p.label).join(", ")}` : "Photo";

  return (
    <>
      <Header label={label} />
      <main className={styles.detail}>
        <div className={styles.detailBar}>
          <Link className={styles.iconBtn} href={backHref} onClick={() => session.set(FOCUS_KEY, id)}>
            ← {tab === "yours" ? "Your photos" : "All photos"}
          </Link>
          {d?.position && (
            <span className={styles.pagerLabel}>
              {d.position.index} of {d.position.total}
            </span>
          )}
        </div>

        {error && (
          <div className={styles.problem} role="alert">
            <p>{error}</p>
            <div className={styles.row}>
              <button
                className={styles.btn}
                onClick={() => {
                  setError("");
                  load();
                }}
              >
                Try again
              </button>
              <Link className={styles.btn} href={backHref}>
                Back to photos
              </Link>
            </div>
          </div>
        )}

        {!d && !error && (
          <div className={styles.centre}>
            <Loader label="Loading photo" large />
          </div>
        )}

        {d && (
          <>
            <h1 className={styles.visuallyHidden} tabIndex={-1} ref={heading}>
              Photo {d.position ? `${d.position.index} of ${d.position.total}` : ""}
            </h1>
            <div className={styles.stage}>
              <div className={styles.figure} style={{ aspectRatio: `${d.w} / ${d.h}`, width: `min(100%, calc(78svh * ${d.w / d.h}))` }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL */}
                <img
                  key={attempt}
                  src={d.preview}
                  alt={alt}
                  width={d.w}
                  height={d.h}
                  fetchPriority="high"
                  className={styles.zoomable}
                  style={{ opacity: imgState === "loaded" ? 1 : 0 }}
                  onClick={() => imgState === "loaded" && setFull(true)}
                  onLoad={() => setImgState("loaded")}
                  onError={() => setImgState("error")}
                  ref={(el) => {
                    if (el?.complete && el.naturalWidth > 0 && imgState !== "loaded") setImgState("loaded");
                  }}
                />
                {imgState === "loading" && (
                  <div className={styles.figureLoading}>
                    <Loader label="Loading photo" hideLabel large />
                  </div>
                )}
                {imgState === "error" && (
                  <div className={styles.figureLoading}>
                    <div className={styles.thumbState} style={{ position: "static" }}>
                      <span>Couldn’t load this photo</span>
                      <button
                        className={styles.btn}
                        onClick={() => {
                          setImgState("loading");
                          setAttempt((a) => a + 1);
                        }}
                      >
                        Retry
                      </button>
                    </div>
                  </div>
                )}
                {showTags && imgState === "loaded" && (
                  <TagOverlay
                    tags={[
                      ...d.tags.people.map((t) => ({ key: `p-${t.id}`, kind: "person" as const, label: t.label, x: t.x, y: t.y, dx: t.dx, dy: t.dy })),
                      ...d.tags.products.map((t) => ({ key: `r-${t.id}`, kind: "product" as const, label: t.name, x: t.x, y: t.y, dx: t.dx, dy: t.dy, url: t.url })),
                    ]}
                  />
                )}
                {imgState === "loaded" && (
                  <>
                    {allTags.length > 0 && (
                      <button className={`${styles.overlayBtn} ${styles.overlayTopRight}`} aria-pressed={showTags} onClick={() => setShowTags((s) => !s)}>
                        <TagIcon />
                        {showTags ? "Hide tags" : "Show tags"}
                      </button>
                    )}
                    <button className={`${styles.overlayBtn} ${styles.overlayBottomRight}`} onClick={() => setFull(true)} aria-label="View full screen">
                      <ExpandIcon />
                    </button>
                  </>
                )}
              </div>
            </div>

            <p className={styles.previewNote}>Preview image · {bytes(d.previewBytes)}. Save &amp; Share for full quality.</p>

            <div className={styles.navRow}>
              <button className={styles.btn} onClick={() => go(d.prev)} disabled={!d.prev}>
                ← Previous
              </button>
              <button className={styles.btn} onClick={() => go(d.next)} disabled={!d.next}>
                Next →
              </button>
            </div>

            <div className={`${styles.actions} ${styles.actionsLarge}`}>
              <button
                className={`${styles.metaBtn} ${liked ? "" : styles.likeHint}`}
                aria-pressed={liked}
                onClick={toggleLike}
                aria-label={liked ? `Unlike. ${likes} likes` : `Like. ${likes} likes`}
              >
                <HeartIcon filled={liked} />
                <span aria-hidden="true">{count(likes)}</span>
              </button>
              <a className={styles.metaBtn} href="#comments" aria-label={`${comments} comments`}>
                <CommentIcon />
                <span aria-hidden="true">{count(comments)}</span>
              </a>
              <span className={styles.actionsSpacer} />
              <ShareButton photoId={d.id} original={d.download} />
            </div>

            {/* A quiet nudge to like and comment; it goes once they have liked and someone has commented. */}
            {(!liked || comments === 0) && (
              <p className={styles.nudge}>
                {!liked && (
                  <button type="button" onClick={toggleLike}>
                    Like it
                  </button>
                )}
                {!liked && <span aria-hidden="true"> · </span>}
                <button type="button" onClick={focusComment}>
                  {comments === 0 ? "Be the first to comment" : "Add a comment"}
                </button>
              </p>
            )}

            {showTags && allTags.length > 0 && (
              <section className={styles.section} aria-label="Tagged in this photo">
                <ul className={styles.tagList}>
                  {d.tags.people.map((p) => (
                    <li key={p.id}>
                      <span aria-hidden="true">●</span> {p.label}
                    </li>
                  ))}
                  {d.tags.products.map((p) => (
                    <li key={p.id}>
                      <span aria-hidden="true">◆</span> Product:{" "}
                      <a href={p.url} target="_blank" rel="noopener noreferrer">
                        {p.name}
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <Comments photoId={d.id} me={me} onCount={setComments} />
          </>
        )}
      </main>
      {full && d && <Lightbox src={d.preview} w={d.w} h={d.h} alt={alt} onClose={closeFull} />}
    </>
  );
}
