"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError, bytes } from "../../_ui/client";
import admin from "../admin.module.css";

type State = "waiting" | "uploading" | "processing" | "done" | "failed" | "cancelled";
type Item = {
  clientId: string;
  file: File;
  state: State;
  progress: number;
  error?: string;
  jobId?: string;
  url?: string | null;
  contentType?: string;
};

const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,.jpg,.jpeg,.png,.webp";
const CONCURRENCY = 3;
const MAX_BYTES = 25 * 1024 * 1024;

/**
 * Upload: files go straight from this browser to private storage (signed
 * URLs, three at a time, with progress), then the server checks and
 * processes each one. Every photo lands as a draft; nothing is published here.
 */
/** "admin": official photos, drafts, up to 200 at once. "guest": waits for approval, up to 20 at once. */
export default function UploadPhotos({ who = "admin", onDone }: { who?: "admin" | "guest"; onDone?: () => void }) {
  const base = who === "admin" ? "/social/api/admin/uploads" : "/social/api/uploads";
  const maxBatch = who === "admin" ? 200 : 20;
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const xhrs = useRef(new Map<string, XMLHttpRequest>());
  const itemsRef = useRef<Item[]>([]);
  const running = useRef(0);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const update = useCallback((id: string, patch: Partial<Item>) => {
    setItems((list) => list.map((i) => (i.clientId === id ? { ...i, ...patch } : i)));
    itemsRef.current = itemsRef.current.map((i) => (i.clientId === id ? { ...i, ...patch } : i));
  }, []);

  // Leaving mid-upload loses the rest of the batch; the browser asks first.
  const busy = items.some((i) => i.state === "uploading" || i.state === "processing" || i.state === "waiting");
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const put = (item: Item) =>
    new Promise<void>((resolve, reject) => {
      const x = new XMLHttpRequest();
      xhrs.current.set(item.clientId, x);
      x.open("PUT", item.url!);
      x.setRequestHeader("content-type", item.contentType!);
      x.upload.onprogress = (e) => e.lengthComputable && update(item.clientId, { progress: e.loaded / e.total });
      x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(`Storage refused the file (${x.status}).`)));
      x.onerror = () => reject(new Error("The connection dropped."));
      x.onabort = () => reject(new Error("cancelled"));
      x.send(item.file);
    });

  // Plain functions: the queue lives in refs, so there are no stale values to guard against.
  const runOne = async (id: string) => {
      const item = itemsRef.current.find((i) => i.clientId === id);
      if (!item || item.state !== "waiting") {
        xhrs.current.delete(id); // release the slot pump() reserved
        return;
      }
      running.current++;
      try {
        let current = item;
        if (!current.url) {
          // Retrying: ask again for the same file; the server hands back the same job.
          const r = await api<{ uploads: { clientId: string; jobId?: string; url?: string | null; contentType?: string; error?: string; state?: string }[] }>(
            base,
            { body: { files: [{ clientId: id, name: item.file.name, size: item.file.size, type: item.file.type }] } },
          );
          const u = r.uploads[0];
          if (u.error) throw new Error(u.error);
          current = { ...current, jobId: u.jobId, url: u.url, contentType: u.contentType };
          update(id, { jobId: u.jobId, url: u.url, contentType: u.contentType });
          if (!u.url) {
            // Already uploaded earlier; just finish processing.
            update(id, { state: "processing", progress: 1 });
            await api(`${base}/${u.jobId}`, { body: { action: "finalise" } });
            update(id, { state: "done" });
            return;
          }
        }
        update(id, { state: "uploading", progress: 0, error: undefined });
        await put(current);
        update(id, { state: "processing", progress: 1 });
        const res = await api<{ state: string }>(`${base}/${current.jobId}`, { body: { action: "finalise" } });
        update(id, { state: res.state === "done" ? "done" : "processing" });
        onDone?.();
      } catch (err) {
        const msg = err instanceof ApiError || err instanceof Error ? err.message : "Upload failed.";
        if (msg === "cancelled") return;
        // A fresh signed URL is fetched on retry.
        update(id, { state: "failed", error: msg, url: null });
      } finally {
        xhrs.current.delete(id);
        running.current--;
        pump();
      }
  };

  function pump() {
    while (running.current < CONCURRENCY) {
      const next = itemsRef.current.find((i) => i.state === "waiting" && !xhrs.current.has(i.clientId));
      if (!next) return;
      xhrs.current.set(next.clientId, new XMLHttpRequest()); // reserve the slot
      runOne(next.clientId);
    }
  }

  const add = async (files: FileList | File[]) => {
    setError("");
    if (files.length > maxBatch) {
      setError(`Choose up to ${maxBatch} photos at a time.`);
      return;
    }
    const list = [...files].map<Item>((file) => ({ clientId: crypto.randomUUID(), file, state: "waiting", progress: 0 }));
    const tooBig = list.filter((i) => i.file.size > MAX_BYTES);
    tooBig.forEach((i) => Object.assign(i, { state: "failed", error: "Larger than 25 MB." }));
    const ok = list.filter((i) => i.state === "waiting");
    setItems((cur) => [...cur, ...list]);
    itemsRef.current = [...itemsRef.current, ...list];
    // Authorise in chunks; each file then uploads on its own.
    for (let n = 0; n < ok.length; n += 50) {
      const chunk = ok.slice(n, n + 50);
      try {
        const r = await api<{ uploads: { clientId: string; jobId?: string; url?: string | null; contentType?: string; error?: string }[] }>(
          base,
          { body: { files: chunk.map((i) => ({ clientId: i.clientId, name: i.file.name, size: i.file.size, type: i.file.type })) } },
        );
        for (const u of r.uploads) {
          if (u.error) update(u.clientId, { state: "failed", error: u.error });
          else update(u.clientId, { jobId: u.jobId, url: u.url, contentType: u.contentType });
        }
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : "Couldn’t start the upload.";
        chunk.forEach((i) => update(i.clientId, { state: "failed", error: msg }));
        setError(msg);
      }
    }
    pump();
  };

  const cancelOne = async (i: Item) => {
    xhrs.current.get(i.clientId)?.abort();
    update(i.clientId, { state: "cancelled" });
    if (i.jobId) await api(`${base}/${i.jobId}`, { body: { action: "cancel" } }).catch(() => {});
  };

  const retry = (i: Item) => {
    update(i.clientId, { state: "waiting", error: undefined, progress: 0 });
    pump();
  };

  const counts = {
    done: items.filter((i) => i.state === "done").length,
    failed: items.filter((i) => i.state === "failed").length,
    active: items.filter((i) => ["waiting", "uploading", "processing"].includes(i.state)).length,
  };

  return (
    <>
      <h1 className={admin.h1}>Upload photos</h1>
      <p className={admin.sub}>
        {who === "admin"
          ? "JPEG, PNG, WebP or iPhone HEIC, up to 25 MB each. Uploads arrive as drafts: tag and publish them on the Photos page."
          : "Up to 20 photos at a time. They appear in the gallery once they’ve been approved."}
      </p>

      <label
        className={`${admin.panel} ${admin.drop} ${dragging ? admin.dropActive : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length) add(e.dataTransfer.files);
        }}
      >
        <span className={styles.sectionTitle}>{who === "admin" ? "Drop photos here" : "Choose photos"}</span>
        <span className={styles.hint}>{who === "admin" ? "or click to choose them" : "from your camera roll or files"}</span>
        <input
          type="file"
          multiple
          accept={ACCEPT}
          className={styles.visuallyHidden}
          onChange={(e) => {
            if (e.target.files?.length) add(e.target.files);
            e.target.value = "";
          }}
        />
      </label>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {items.length > 0 && (
        <>
          <div className={admin.toolbar}>
            <div className={admin.counts} aria-live="polite">
              <span>
                <strong>{counts.done}</strong> done
              </span>
              {counts.active > 0 && (
                <span>
                  <strong>{counts.active}</strong> in progress
                </span>
              )}
              {counts.failed > 0 && (
                <span>
                  <strong>{counts.failed}</strong> need attention
                </span>
              )}
            </div>
            {counts.failed > 0 && (
              <button className={`${styles.btn} ${admin.mini}`} onClick={() => items.filter((i) => i.state === "failed").forEach(retry)}>
                Retry all failed
              </button>
            )}
            {who === "admin" && counts.done > 0 && counts.active === 0 && (
              <Link className={`${styles.btn} ${styles.btnPrimary} ${admin.mini}`} href="/social/admin/photos?filter=drafts">
                Tag and publish
              </Link>
            )}
          </div>
          <div className={admin.tableWrap}>
            <table className={admin.table}>
              <thead>
                <tr>
                  <th>Photo</th>
                  <th>Size</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.clientId}>
                    <td style={{ wordBreak: "break-all" }}>{i.file.name}</td>
                    <td className={`${admin.small} ${admin.nowrap}`}>{bytes(i.file.size)}</td>
                    <td style={{ minWidth: 200 }}>
                      {i.state === "waiting" && <span className={admin.small}>Waiting</span>}
                      {i.state === "uploading" && (
                        <div className={admin.progress} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(i.progress * 100)} aria-label={`Uploading ${i.file.name}`}>
                          <span style={{ width: `${Math.round(i.progress * 100)}%` }} />
                        </div>
                      )}
                      {i.state === "processing" && <Loader label="Processing" />}
                      {i.state === "done" && (
                        <span className={`${admin.badge} ${admin.badgeOk}`}>{who === "admin" ? "Uploaded · draft" : "Uploaded · waiting for approval"}</span>
                      )}
                      {i.state === "cancelled" && <span className={admin.small}>Cancelled</span>}
                      {i.state === "failed" && <span className={styles.error} style={{ fontSize: 13 }}>{i.error}</span>}
                    </td>
                    <td>
                      {(i.state === "waiting" || i.state === "uploading") && (
                        <button className={`${styles.btn} ${admin.mini}`} onClick={() => cancelOne(i)}>
                          Cancel
                        </button>
                      )}
                      {i.state === "failed" && i.file.size <= MAX_BYTES && (
                        <button className={`${styles.btn} ${admin.mini}`} onClick={() => retry(i)}>
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
