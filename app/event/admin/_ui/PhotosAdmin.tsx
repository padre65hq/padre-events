"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError, bytes, when } from "../../_ui/client";
import admin from "../admin.module.css";
import PhotosLiveToggle from "./PhotosLiveToggle";

type Filter = "drafts" | "published" | "failed" | "all";
type Photo = {
  id: string;
  status: string;
  processing: string;
  original_filename: string | null;
  editorial_rank: number | null;
  no_tags_ack: boolean;
  created_at: string;
  published_at: string | null;
  thumb: string | null;
  people: number;
  products: number;
  likes: number;
  comments: number;
  last_error: string | null;
  hype_rank: number | null;
  kind: string;
  uploader_label: string | null;
  reject_reason: string | null;
};

const TABS: [Filter, string][] = [
  ["drafts", "Drafts"],
  ["published", "Published"],
  ["failed", "Problems"],
  ["all", "All"],
];

const STATUS: Record<string, string> = {
  pending_review: "Draft",
  unpublished: "Unpublished",
  published: "Published",
  uploading: "Unfinished upload",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export default function PhotosAdmin({ initialFilter }: { initialFilter: Filter }) {
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [storageBytes, setStorageBytes] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async (f: Filter) => {
    try {
      const r = await api<{ photos: Photo[]; storageBytes: number }>(`/event/api/admin/photos?filter=${f}`);
      setPhotos(r.photos);
      setStorageBytes(r.storageBytes);
      setError("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t load photos.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    load(filter);
  }, [load, filter]);

  const switchTab = (f: Filter) => {
    setFilter(f);
    setPhotos(null);
    setSelected(new Set());
    setNotice("");
    window.history.replaceState(null, "", `/event/admin/photos?filter=${f}`);
  };

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setNotice("");
    try {
      setNotice(await fn());
      setSelected(new Set());
      await load(filter);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const bulk = (action: "publish" | "unpublish" | "delete") =>
    run(async () => {
      const r = await api<{ done: number; failed: { id: string; message: string }[] }>("/event/api/admin/photos", {
        body: { ids: [...selected], action },
      });
      const verb = { publish: "published", unpublish: "unpublished", delete: "deleted" }[action];
      return r.failed.length
        ? `${r.done} ${verb}. ${r.failed.length} not: ${[...new Set(r.failed.map((f) => f.message))].join(" ")}`
        : `${r.done} ${verb}.`;
    });

  const setRank = async (p: Photo, value: string) => {
    const rank = value.trim() === "" ? null : Number(value);
    if (rank === p.editorial_rank) return;
    try {
      await api(`/event/api/admin/photos/${p.id}`, { body: { action: "rank", rank } });
      setPhotos((list) => list?.map((x) => (x.id === p.id ? { ...x, editorial_rank: rank } : x)) ?? null);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : "Couldn’t save that number.");
    }
  };

  return (
    <>
      <h1 className={admin.h1}>Photos</h1>
      <p className={admin.sub}>
        Drafts are only visible here. Tag each photo, or mark it as having nothing to tag, then publish it. The running-order number puts
        photos in order before guest activity starts to move them (1 is first). Storage used: {bytes(storageBytes)} of the 10 GB free
        allowance.
      </p>

      <PhotosLiveToggle />

      <div className={admin.toolbar}>
        <nav className={admin.nav} aria-label="Filter photos" style={{ flex: "none" }}>
          {TABS.map(([f, label]) => (
            <a
              key={f}
              href={`/event/admin/photos?filter=${f}`}
              aria-current={filter === f ? "page" : undefined}
              onClick={(e) => {
                e.preventDefault();
                switchTab(f);
              }}
            >
              {label}
            </a>
          ))}
        </nav>
        <Link className={`${styles.btn} ${styles.btnPrimary} ${admin.mini}`} href="/event/admin/upload">
          Upload photos
        </Link>
      </div>

      {photos && photos.length > 0 && (
        <div className={admin.toolbar}>
          <label className={admin.small}>
            <input
              type="checkbox"
              checked={selected.size === photos.length}
              onChange={() => setSelected(selected.size === photos.length ? new Set() : new Set(photos.map((p) => p.id)))}
            />{" "}
            Select all ({selected.size} selected)
          </label>
          {filter !== "published" && filter !== "failed" && (
            <button className={`${styles.btn} ${admin.mini}`} disabled={busy || !selected.size} onClick={() => bulk("publish")}>
              Publish selected
            </button>
          )}
          {filter !== "drafts" && filter !== "failed" && (
            <button className={`${styles.btn} ${admin.mini}`} disabled={busy || !selected.size} onClick={() => bulk("unpublish")}>
              Unpublish selected
            </button>
          )}
          <button
            className={`${styles.btn} ${admin.mini}`}
            disabled={busy || !selected.size}
            onClick={() => confirm(`Delete ${selected.size} photo(s) and every stored copy? This can’t be undone.`) && bulk("delete")}
          >
            Delete selected
          </button>
          {filter === "failed" && (
            <button
              className={`${styles.btn} ${admin.mini}`}
              disabled={busy}
              title="Removes uploads that were started more than six hours ago and never finished"
              onClick={() =>
                run(async () => {
                  const r = await api<{ removed: number }>("/event/api/admin/uploads/cleanup", { body: {} });
                  return `${r.removed} abandoned upload(s) removed.`;
                })
              }
            >
              Clean up abandoned uploads
            </button>
          )}
          {busy && <Loader label="Working" />}
        </div>
      )}
      {notice && (
        <p className={admin.small} role="status" style={{ marginBottom: 12 }}>
          {notice}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {!photos && !error && <Loader label="Loading photos" large />}
      {photos && photos.length === 0 && (
        <p className={admin.small}>
          {filter === "drafts" ? "No drafts. Upload photos to start." : filter === "failed" ? "Nothing needs attention." : "No photos here yet."}
        </p>
      )}

      {photos && photos.length > 0 && (
        <ul className={admin.photoGrid}>
          {photos.map((p) => (
            <li key={p.id} className={admin.photoCard}>
              <div className={admin.photoThumb}>
                <Link href={`/event/admin/photos/${p.id}?filter=${filter}`} aria-label={`Edit ${p.original_filename ?? "photo"}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL */}
                  {p.thumb ? <img src={p.thumb} alt="" loading="lazy" /> : <span className={styles.thumbState}>{p.processing === "failed" ? "Failed" : "No preview"}</span>}
                </Link>
                <input
                  type="checkbox"
                  className={admin.photoCheck}
                  aria-label={`Select ${p.original_filename ?? "photo"}`}
                  checked={selected.has(p.id)}
                  onChange={() =>
                    setSelected((s) => {
                      const n = new Set(s);
                      if (n.has(p.id)) n.delete(p.id);
                      else n.add(p.id);
                      return n;
                    })
                  }
                />
              </div>
              <div style={{ wordBreak: "break-all" }}>{p.original_filename}</div>
              {p.uploader_label && <div className={admin.small}>Uploaded by {p.uploader_label}</div>}
              {p.status === "rejected" && p.reject_reason && <div className={admin.small}>Reason given: {p.reject_reason}</div>}
              <div>
                <span className={`${admin.badge} ${p.status === "published" ? admin.badgeOk : p.processing === "failed" ? admin.badgeWarn : ""}`}>
                  {p.processing === "failed"
                    ? "Processing failed"
                    : p.kind === "guest" && p.status === "pending_review"
                      ? "Guest upload · needs approval"
                      : (STATUS[p.status] ?? p.status)}
                </span>{" "}
                {p.people + p.products > 0 ? (
                  <span className={admin.small}>
                    {p.people} people · {p.products} products
                  </span>
                ) : p.no_tags_ack ? (
                  <span className={admin.small}>nothing to tag</span>
                ) : (
                  p.processing === "ready" && <span className={admin.small}>not tagged</span>
                )}
              </div>
              {p.last_error && p.processing === "failed" && <div className={styles.error}>{p.last_error}</div>}
              {p.status === "published" && (
                <div className={admin.small}>
                  {p.likes} likes · {p.comments} comments · published {p.published_at ? when(p.published_at) : ""}
                </div>
              )}
              {p.processing === "ready" && (
                <label className={admin.small}>
                  Order{" "}
                  <input
                    className={admin.rankInput}
                    type="number"
                    min={1}
                    inputMode="numeric"
                    defaultValue={p.editorial_rank ?? ""}
                    onBlur={(e) => setRank(p, e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  />
                </label>
              )}
              {p.processing === "failed" && (
                <button
                  className={`${styles.btn} ${admin.mini}`}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api(`/event/api/admin/photos/${p.id}`, { body: { action: "retry" } });
                      return "Processed.";
                    })
                  }
                >
                  Retry processing
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
