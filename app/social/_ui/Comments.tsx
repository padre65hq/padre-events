"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import styles from "../social.module.css";
import { HeartIcon, Loader } from "./bits";
import { api, ApiError, count, requestId, when } from "./client";

type Comment = {
  id: string;
  parentId: string | null;
  author: { id: string | null; label: string };
  body: string;
  createdAt: string;
  mine: boolean;
  deleted: boolean;
  likes: number;
  liked: boolean;
};
type Thread = Comment & { replyCount: number; replies: Comment[] };
type ListOut = { items: Thread[]; labels: Record<string, string>; next: string | null };
type Person = { id: string; label: string };
type ReplyTarget = { threadId: string; author: Person };

const MAX = 1000;
const TOKEN = /@\[([0-9a-f-]{36})\]/gi;

export default function Comments({
  photoId,
  me,
  onCount,
}: {
  photoId: string;
  me: string;
  onCount: React.Dispatch<React.SetStateAction<number>>;
}) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null);
  const jumped = useRef(false);
  const openedForJump = useRef(false);

  // No state is set before the first await, so this can run from an effect.
  const fetchPage = useCallback(
    async (cursor: string | null) => {
      try {
        const r = await api<ListOut>(`/social/api/photos/${photoId}/comments${cursor ? `?cursor=${cursor}` : ""}`);
        setThreads((prev) => (cursor ? [...prev, ...r.items.filter((c) => !prev.some((p) => p.id === c.id))] : r.items));
        setLabels((l) => ({ ...l, ...r.labels }));
        setNext(r.next);
        setError("");
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Couldn’t load comments.");
      } finally {
        setLoading(false);
      }
    },
    [photoId],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    fetchPage(null);
  }, [fetchPage]);


  const more = (cursor: string | null) => {
    setLoading(true);
    setError("");
    fetchPage(cursor);
  };

  const patch = (id: string, fn: (c: Comment) => Comment) =>
    setThreads((list) =>
      list.map((t) => (t.id === id ? { ...t, ...fn(t) } : { ...t, replies: t.replies.map((r) => (r.id === id ? fn(r) : r)) })),
    );

  const like = async (c: Comment) => {
    const nextLiked = !c.liked;
    patch(c.id, (x) => ({ ...x, liked: nextLiked, likes: x.likes + (nextLiked ? 1 : -1) }));
    try {
      const r = await api<{ liked: boolean; likes: number }>(`/social/api/comments/${c.id}/like`, { body: { liked: nextLiked } });
      patch(c.id, (x) => ({ ...x, liked: r.liked, likes: r.likes }));
    } catch {
      patch(c.id, (x) => ({ ...x, liked: !nextLiked, likes: x.likes + (nextLiked ? -1 : 1) }));
    }
  };

  const remove = async (c: Comment) => {
    try {
      await api(`/social/api/comments/${c.id}`, { method: "DELETE" });
      setThreads((list) =>
        list
          .map((t) =>
            t.id === c.id
              ? { ...t, deleted: true, body: "", mine: false, likes: 0, liked: false }
              : {
                  ...t,
                  replies: t.replies.filter((r) => r.id !== c.id),
                  replyCount: t.replies.some((r) => r.id === c.id) ? t.replyCount - 1 : t.replyCount,
                },
          )
          .filter((t) => !(t.deleted && t.replyCount === 0)),
      );
      onCount((n) => Math.max(0, n - 1));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const expand = async (t: Thread) => {
    try {
      const r = await api<{ items: Comment[]; labels: Record<string, string> }>(`/social/api/photos/${photoId}/comments?thread=${t.id}`);
      setLabels((l) => ({ ...l, ...r.labels }));
      setThreads((list) => list.map((x) => (x.id === t.id ? { ...x, replies: r.items, replyCount: r.items.length } : x)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t load the replies.");
    }
  };

  // Arriving from a notification: scroll to that comment once it's on screen.
  useEffect(() => {
    if (jumped.current || loading) return;
    const id = window.location.hash.slice(1);
    if (!id.startsWith("c-")) return;
    const el = document.getElementById(id);
    if (!el) {
      // Probably a reply tucked behind "View more replies": open those once, then look again.
      if (!openedForJump.current) {
        openedForJump.current = true;
        threads.filter((t) => t.replyCount > t.replies.length).forEach((t) => expand(t));
      }
      return;
    }
    jumped.current = true;
    // After the photo above has laid out, or the jump lands short.
    const t = setTimeout(() => {
      el.scrollIntoView({ block: "center" });
      el.setAttribute("data-flash", "true");
    }, 350);
    return () => clearTimeout(t);
  }, [loading, threads]);

  const startReply = (c: Comment, threadId: string) => {
    if (!c.author.id) return;
    setReplyTo({ threadId, author: { id: c.author.id, label: c.author.label } });
  };

  const one = (c: Comment, threadId: string) => (
    <div className={styles.comment} id={`c-${c.id}`}>
      {c.deleted ? (
        <p className={styles.hint}>Comment deleted</p>
      ) : (
        <>
          <div className={styles.commentHead}>
            <span className={styles.commentAuthor}>{c.author.label}</span>
            <time className={styles.commentTime} dateTime={c.createdAt} title={new Date(c.createdAt).toLocaleString("en-GB")}>
              {when(c.createdAt)}
            </time>
          </div>
          <p className={styles.commentBody}>{render(c.body, labels)}</p>
          <div className={styles.commentActions}>
            <button
              className={styles.commentAction}
              aria-pressed={c.liked}
              onClick={() => like(c)}
              aria-label={c.liked ? `Unlike comment. ${c.likes} likes` : `Like comment. ${c.likes} likes`}
            >
              <HeartIcon filled={c.liked} />
              {c.likes > 0 && <span aria-hidden="true">{count(c.likes)}</span>}
            </button>
            {c.author.id !== me && (
              <button className={styles.commentAction} onClick={() => startReply(c, threadId)}>
                Reply
              </button>
            )}
            {c.author.id === me && (
              <button className={styles.commentAction} onClick={() => confirm("Delete your comment?") && remove(c)}>
                Delete
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );

  return (
    <section className={styles.section} id="comments" aria-labelledby="comments-title">
      <h2 className={styles.sectionTitle} id="comments-title">
        Comments
      </h2>
      {threads.length === 0 && !loading && !error && <p className={styles.hint}>No comments yet.</p>}
      <ol className={styles.comments}>
        {threads.map((t) => (
          <li key={t.id}>
            {one(t, t.id)}
            {(t.replies.length > 0 || t.replyCount > t.replies.length) && (
              <ol className={styles.replies}>
                {t.replies.map((r) => (
                  <li key={r.id}>{one(r, t.id)}</li>
                ))}
                {t.replyCount > t.replies.length && (
                  <li>
                    <button className={styles.moreReplies} onClick={() => expand(t)}>
                      View {t.replyCount - t.replies.length} more {t.replyCount - t.replies.length === 1 ? "reply" : "replies"}
                    </button>
                  </li>
                )}
              </ol>
            )}
          </li>
        ))}
      </ol>
      {loading && <Loader label="Loading comments" />}
      {error && (
        <p className={styles.error} role="alert">
          {error}{" "}
          <button className={styles.linkBtn} onClick={() => more(null)}>
            Retry
          </button>
        </p>
      )}
      {next && !loading && (
        <button className={styles.btn} style={{ marginTop: 12 }} onClick={() => more(next)}>
          Show more comments
        </button>
      )}
      <Composer
        photoId={photoId}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onPosted={(c, l, n) => {
          setLabels((x) => ({ ...x, ...l }));
          if (c.parentId) {
            setThreads((list) =>
              list.map((t) =>
                t.id === c.parentId && !t.replies.some((r) => r.id === c.id)
                  ? { ...t, replies: [...t.replies, c], replyCount: t.replyCount + 1 }
                  : t,
              ),
            );
          } else {
            setThreads((list) => (list.some((x) => x.id === c.id) || next ? list : [...list, { ...c, replyCount: 0, replies: [] }]));
          }
          setReplyTo(null);
          onCount(n);
        }}
      />
    </section>
  );
}

/** Mentions render as text with the guest's current label. Never as HTML. */
function render(body: string, labels: Record<string, string>) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of body.matchAll(TOKEN)) {
    out.push(body.slice(last, m.index));
    out.push(
      <span key={m.index} className={styles.mention}>
        @{labels[m[1].toLowerCase()] ?? "someone"}
      </span>,
    );
    last = (m.index ?? 0) + m[0].length;
  }
  out.push(body.slice(last));
  return out;
}

/**
 * Plain textarea. Typing @ opens suggestions; choosing one writes "@Label" and
 * remembers which guest it meant. On send, each remembered "@Label" becomes an
 * @[id] token, so a mention is bound to a person, not to a string. Replying
 * starts the text with the person being replied to.
 */
function Composer({
  photoId,
  replyTo,
  onCancelReply,
  onPosted,
}: {
  photoId: string;
  replyTo: ReplyTarget | null;
  onCancelReply: () => void;
  onPosted: (c: Comment, labels: Record<string, string>, n: number) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [mentions, setMentions] = useState<Person[]>([]);
  const [query, setQuery] = useState<{ start: number; q: string } | null>(null);
  const [options, setOptions] = useState<Person[]>([]);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const pendingId = useRef<string | null>(null);
  const lastReply = useRef<string | null>(null);

  // Starting a reply: put "@Name " at the front and move the cursor into the box.
  useEffect(() => {
    if (!replyTo || lastReply.current === replyTo.author.id + replyTo.threadId) return;
    lastReply.current = replyTo.author.id + replyTo.threadId;
    const prefix = `@${replyTo.author.label} `;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- responding to the user pressing Reply
    setText((t) => (t.startsWith(prefix) ? t : prefix + t));
    setMentions((m) => (m.some((x) => x.id === replyTo.author.id) ? m : [...m, replyTo.author]));
    pendingId.current = null;
    requestAnimationFrame(() => {
      area.current?.focus();
      area.current?.setSelectionRange(area.current.value.length, area.current.value.length);
      area.current?.scrollIntoView({ block: "center" });
    });
  }, [replyTo]);

  const detect = (value: string, caret: number) => {
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret));
    setQuery(m ? { start: caret - m[2].length - 1, q: m[2] } : null);
  };

  useEffect(() => {
    if (!query) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await api<{ results: Person[] }>(`/social/api/people?q=${encodeURIComponent(query.q)}`, { signal: ctrl.signal });
        setOptions(r.results);
        setActive(0);
      } catch {}
    }, query.q ? 150 : 0);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query]);

  const choose = (p: Person) => {
    if (!query || !area.current) return;
    const caret = area.current.selectionStart;
    const insert = `@${p.label} `;
    const value = text.slice(0, query.start) + insert + text.slice(caret);
    setText(value);
    setMentions((m) => (m.some((x) => x.id === p.id) ? m : [...m, p]));
    setQuery(null);
    requestAnimationFrame(() => {
      const pos = query.start + insert.length;
      area.current?.setSelectionRange(pos, pos);
      area.current?.focus();
    });
  };

  const encode = (value: string) => {
    let out = value;
    // Longest labels first, so "Alex Bro" is not consumed by "Alex".
    for (const p of [...mentions].sort((a, b) => b.label.length - a.label.length)) {
      out = out.split(`@${p.label}`).join(`@[${p.id}]`);
    }
    return out;
  };

  const submit = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError("");
    // One id per message, kept across retries, so a resend cannot post twice.
    pendingId.current ??= requestId();
    try {
      const r = await api<{ comment: Comment; labels: Record<string, string>; comments: number }>(`/social/api/photos/${photoId}/comments`, {
        body: { body: encode(body), requestId: pendingId.current, parentId: replyTo?.threadId ?? null },
      });
      pendingId.current = null;
      lastReply.current = null;
      setText("");
      setMentions([]);
      onPosted(r.comment, r.labels, r.comments);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t post. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const open = query !== null && options.length > 0;
  const length = text.length;

  return (
    <form
      className={styles.composer}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {replyTo && (
        <div className={styles.replyingTo}>
          Replying to {replyTo.author.label}
          <button
            type="button"
            className={styles.linkBtn}
            style={{ minHeight: 28, fontSize: 12 }}
            onClick={() => {
              lastReply.current = null;
              setText((t) => t.replace(`@${replyTo.author.label} `, ""));
              onCancelReply();
            }}
          >
            Cancel
          </button>
        </div>
      )}
      <label className={styles.visuallyHidden} htmlFor={`${id}-c`}>
        {replyTo ? `Reply to ${replyTo.author.label}` : "Add a comment"}
      </label>
      {open && (
        <ul className={styles.mentionList} id={`${id}-m`} role="listbox" aria-label="People">
          {options.map((p, i) => (
            <li
              key={p.id}
              id={`${id}-m-${i}`}
              role="option"
              aria-selected={i === active}
              className={styles.option}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(p)}
            >
              {p.label}
            </li>
          ))}
        </ul>
      )}
      <textarea
        id={`${id}-c`}
        ref={area}
        className={`${styles.input} ${styles.textarea}`}
        placeholder={replyTo ? "Write a reply" : "Add a comment"}
        value={text}
        maxLength={MAX + 200}
        onChange={(e) => {
          setText(e.target.value);
          pendingId.current = null;
          detect(e.target.value, e.target.selectionStart);
        }}
        onSelect={(e) => detect(e.currentTarget.value, e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (open) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => (a + 1) % options.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => (a - 1 + options.length) % options.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              choose(options[active]);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setQuery(null);
              return;
            }
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
        }}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-m`}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${id}-m-${active}` : undefined}
        aria-describedby={`${id}-hint`}
      />
      <div className={styles.composerFoot}>
        <span className={styles.hint} id={`${id}-hint`}>
          Use @ to mention someone{length > MAX - 100 ? ` · ${MAX - length} left` : ""}
        </span>
        <button className={`${styles.btn} ${styles.btnPrimary}`} type="submit" disabled={busy || !text.trim() || length > MAX}>
          {busy ? "Posting…" : replyTo ? "Reply" : "Post"}
        </button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
