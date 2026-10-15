"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import styles from "../social.module.css";
import { Loader } from "./bits";
import { api, when } from "./client";

type Item = {
  id: string;
  kind: "tagged" | "mention" | "reply" | "comment" | "likes" | "comment_likes" | "upload_approved" | "upload_rejected";
  photoId: string;
  commentId: string | null;
  reason: string | null;
  actor: string | null;
  others: number;
  at: string;
  read: boolean;
  thumb: string | null;
};

const POLL_MS = 60_000;

function who(i: Item) {
  const a = i.actor ?? "Someone";
  return i.others ? `${a} and ${i.others} other${i.others === 1 ? "" : "s"}` : a;
}

function text(i: Item) {
  switch (i.kind) {
    case "tagged":
      return "You were tagged in a photo";
    case "mention":
      return `${who(i)} mentioned you in a comment`;
    case "reply":
      return `${who(i)} replied to your comment`;
    case "comment":
      return i.reason === "uploader" ? `${who(i)} commented on your photo` : `${who(i)} commented on a photo of you`;
    case "likes":
      return i.reason === "uploader" ? `${who(i)} liked your photo` : `${who(i)} liked a photo of you`;
    case "comment_likes":
      return `${who(i)} liked your comment`;
    case "upload_approved":
      return "Your photo has been published";
    case "upload_rejected":
      return i.reason ? `Your photo wasn’t approved: ${i.reason}` : "Your photo wasn’t approved";
  }
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" width="22" height="22">
      <path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 2h-15z" strokeLinejoin="round" />
      <path d="M10 20.5a2 2 0 0 0 4 0" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The bell: an unread count that refreshes every minute while the page is in
 * view (and on returning to it), and a panel of the latest notifications.
 * No background polling when the tab is hidden.
 */
export default function Notifications() {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const poll = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    try {
      const r = await api<{ unread: number }>("/social/api/notifications?count=1");
      setUnread(r.unread);
    } catch {}
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    poll();
    const t = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [poll]);

  const load = useCallback(async () => {
    try {
      const r = await api<{ items: Item[]; unread: number }>("/social/api/notifications");
      setItems(r.items);
      setUnread(r.unread);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  // Close on outside click or Escape; focus returns to the bell.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) load();
  };

  const markAll = async () => {
    setItems((list) => list?.map((i) => ({ ...i, read: true })) ?? null);
    setUnread(0);
    await api("/social/api/notifications", { body: { all: true } }).catch(() => {});
  };

  const openItem = (i: Item) => {
    setOpen(false);
    if (!i.read) {
      setUnread((n) => Math.max(0, n - 1));
      api("/social/api/notifications", { body: { ids: [i.id] } }).catch(() => {});
    }
  };

  return (
    <div className={styles.notifyWrap} ref={wrap}>
      <button
        ref={button}
        className={styles.iconBtn}
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      >
        <BellIcon />
        {unread > 0 && (
          <span className={styles.badge} aria-hidden="true">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className={styles.notifyPanel} role="dialog" aria-label="Notifications">
          <div className={styles.notifyHead}>
            <span className={styles.sectionTitle} style={{ margin: 0 }}>
              Notifications
            </span>
            {unread > 0 && (
              <button className={styles.linkBtn} onClick={markAll}>
                Mark all as read
              </button>
            )}
          </div>
          {!items && !error && (
            <div className={styles.centre} style={{ padding: 24 }}>
              <Loader label="Loading" />
            </div>
          )}
          {error && (
            <p className={styles.hint} style={{ padding: 16 }}>
              Couldn’t load notifications.{" "}
              <button className={styles.linkBtn} onClick={load}>
                Try again
              </button>
            </p>
          )}
          {items && items.length === 0 && (
            <p className={styles.hint} style={{ padding: 16 }}>
              Nothing yet. You’ll see tags, mentions, replies and likes here.
            </p>
          )}
          {items && items.length > 0 && (
            <ul className={styles.notifyList}>
              {items.map((i) => (
                <li key={i.id}>
                  <Link
                    className={styles.notifyItem}
                    data-unread={!i.read}
                    href={i.kind === "upload_rejected" ? "/social/upload" : `/social/photo/${i.photoId}?tab=all${i.commentId ? `#c-${i.commentId}` : ""}`}
                    onClick={() => openItem(i)}
                  >
                    <span className={styles.notifyThumb}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL */}
                      {i.thumb && <img src={i.thumb} alt="" loading="lazy" />}
                    </span>
                    <span className={styles.notifyText}>
                      {text(i)}
                      <span className={styles.notifyTime}>{when(i.at)}</span>
                    </span>
                    {!i.read && <span className={styles.notifyDot} aria-label="Unread" />}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
