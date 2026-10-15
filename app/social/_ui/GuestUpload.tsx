"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import admin from "../admin/admin.module.css";
import UploadPhotos from "../admin/_ui/UploadPhotos";
import styles from "../social.module.css";
import { Loader } from "./bits";
import { api, ApiError, when } from "./client";
import Header from "./Header";

type Mine = {
  id: string;
  filename: string | null;
  state: "uploading" | "processing" | "pending" | "published" | "rejected" | "failed";
  reason: string | null;
  error: string | null;
  thumb: string | null;
  createdAt: string;
};

const STATE: Record<Mine["state"], [string, "" | "ok" | "warn"]> = {
  uploading: ["Uploading", ""],
  processing: ["Processing", ""],
  pending: ["Waiting for approval", ""],
  published: ["Published", "ok"],
  rejected: ["Not approved", "warn"],
  failed: ["Upload failed", "warn"],
};

/**
 * A guest's upload page: the same reliable uploader the admins use, and
 * "My uploads" underneath, so every photo's state is visible — and anything
 * not yet published can be withdrawn.
 */
export default function GuestUpload({ label }: { label: string }) {
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setMine((await api<{ uploads: Mine[] }>("/social/api/my-uploads")).uploads);
      setError("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t load your uploads.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    load();
  }, [load]);

  const withdraw = async (m: Mine) => {
    if (!confirm("Remove this photo? It will be deleted.")) return;
    try {
      await api(`/social/api/my-uploads/${m.id}`, { method: "DELETE" });
      setMine((list) => list?.filter((x) => x.id !== m.id) ?? null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t remove it.");
    }
  };

  return (
    <>
      <Header label={label} />
      <main className={admin.main}>
        <Link className={styles.iconBtn} href="/social?tab=all" style={{ marginLeft: -10 }}>
          ← All photos
        </Link>
        <UploadPhotos who="guest" onDone={load} />

        <h2 className={styles.sectionTitle} style={{ marginTop: 28 }}>
          My uploads
        </h2>
        {error && <p className={styles.error}>{error}</p>}
        {!mine && !error && <Loader label="Loading" />}
        {mine && mine.length === 0 && <p className={styles.hint}>Nothing uploaded yet.</p>}
        {mine && mine.length > 0 && (
          <ul className={admin.photoGrid}>
            {mine.map((m) => (
              <li key={m.id} className={admin.photoCard}>
                <div className={admin.photoThumb}>
                  {m.state === "published" ? (
                    <Link href={`/social/photo/${m.id}?tab=all`} aria-label="Open photo">
                      {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL */}
                      {m.thumb && <img src={m.thumb} alt="" loading="lazy" />}
                    </Link>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- private signed URL
                    m.thumb && <img src={m.thumb} alt="" loading="lazy" />
                  )}
                </div>
                <div>
                  <span className={`${admin.badge} ${STATE[m.state][1] === "ok" ? admin.badgeOk : STATE[m.state][1] === "warn" ? admin.badgeWarn : ""}`}>
                    {STATE[m.state][0]}
                  </span>{" "}
                  <span className={admin.small}>{when(m.createdAt)}</span>
                </div>
                {m.reason && <div className={admin.small}>{m.reason}</div>}
                {m.error && <div className={styles.error}>{m.error}</div>}
                {m.state !== "published" && m.state !== "uploading" && m.state !== "processing" && (
                  <button className={`${styles.btn} ${admin.mini}`} onClick={() => withdraw(m)}>
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
