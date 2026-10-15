"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import styles from "../social.module.css";
import { Loader } from "./bits";
import { api, ApiError, requestId, when } from "./client";

type Comment = { id: string; author: { id: string | null; label: string }; body: string; createdAt: string; mine: boolean };
type ListOut = { items: Comment[]; labels: Record<string, string>; next: string | null };
type Person = { id: string; label: string };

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
  const [items, setItems] = useState<Comment[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // No state is set before the first await, so this can run from an effect.
  const fetchPage = useCallback(
    async (cursor: string | null) => {
      try {
        const r = await api<ListOut>(`/social/api/photos/${photoId}/comments${cursor ? `?cursor=${cursor}` : ""}`);
        setItems((prev) => (cursor ? [...prev, ...r.items.filter((c) => !prev.some((p) => p.id === c.id))] : r.items));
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

  const remove = async (c: Comment) => {
    try {
      await api(`/social/api/comments/${c.id}`, { method: "DELETE" });
      setItems((list) => list.filter((x) => x.id !== c.id));
      onCount((n) => Math.max(0, n - 1));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <section className={styles.section} id="comments" aria-labelledby="comments-title">
      <h2 className={styles.sectionTitle} id="comments-title">
        Comments
      </h2>
      {items.length === 0 && !loading && !error && <p className={styles.hint}>No comments yet.</p>}
      <ol className={styles.comments}>
        {items.map((c) => (
          <li key={c.id} className={styles.comment}>
            <div className={styles.commentHead}>
              <span className={styles.commentAuthor}>{c.author.label}</span>
              <time className={styles.commentTime} dateTime={c.createdAt} title={new Date(c.createdAt).toLocaleString("en-GB")}>
                {when(c.createdAt)}
              </time>
              {c.author.id === me && (
                <button className={styles.linkBtn} style={{ minHeight: 28, fontSize: 12 }} onClick={() => remove(c)}>
                  Delete
                </button>
              )}
            </div>
            <p className={styles.commentBody}>{render(c.body, labels)}</p>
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
        onPosted={(c, l, n) => {
          setLabels((x) => ({ ...x, ...l }));
          setItems((list) => (list.some((x) => x.id === c.id) || next ? list : [...list, c]));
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
 * @[id] token, so a mention is bound to a person, not to a string.
 */
function Composer({ photoId, onPosted }: { photoId: string; onPosted: (c: Comment, labels: Record<string, string>, n: number) => void }) {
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
      const r = await api<{ comment: Comment; labels: Record<string, string>; comments: number }>(
        `/social/api/photos/${photoId}/comments`,
        { body: { body: encode(body), requestId: pendingId.current } },
      );
      pendingId.current = null;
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
      <label className={styles.visuallyHidden} htmlFor={`${id}-c`}>
        Add a comment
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
        placeholder="Add a comment"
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
          {busy ? "Posting…" : "Post"}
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
