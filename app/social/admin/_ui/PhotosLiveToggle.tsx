"use client";

import { useEffect, useState } from "react";

import styles from "../../social.module.css";
import { api, ApiError } from "../../_ui/client";
import admin from "../admin.module.css";

/**
 * The guest gallery's on/off switch. Off: signed-in guests see the coming-soon
 * screen and the photo routes refuse them. Admins always see the gallery.
 */
export default function PhotosLiveToggle() {
  const [live, setLive] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ live: boolean }>("/social/api/admin/photos-live")
      .then((r) => setLive(r.live))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn’t load the gallery setting."));
  }, []);

  const flip = async () => {
    if (live === null) return;
    const next = !live;
    const ask = next
      ? "Make the photos live? Every signed-in guest will see the gallery straight away."
      : "Hide the photos again? Guests will see the coming-soon screen instead of the gallery.";
    if (!confirm(ask)) return;
    setBusy(true);
    setError("");
    try {
      setLive((await api<{ live: boolean }>("/social/api/admin/photos-live", { body: { live: next } })).live);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn’t change the setting.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${admin.panel} ${live === false ? admin.panelWarn : ""}`} aria-label="Guest gallery">
      <div className={admin.toolbar} style={{ margin: 0 }}>
        <strong>
          Guest gallery: {live === null ? "…" : live ? "Live — guests can see published photos" : "Coming soon — guests can sign in but can’t see photos"}
        </strong>
        <button className={`${styles.btn} ${live ? "" : styles.btnPrimary} ${admin.mini}`} disabled={busy || live === null} onClick={flip}>
          {live ? "Hide photos" : "Make photos live"}
        </button>
      </div>
      <p className={admin.small}>Admins always see the gallery. Only published photos are ever shown to guests.</p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
