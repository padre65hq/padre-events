"use client";

import { useEffect, useRef, useState } from "react";

import styles from "../social.module.css";
import { api } from "./client";

/**
 * "Add to Instagram" and "Save image".
 *
 * A web page can't open Instagram's Story editor with a picture in it, and
 * on iPhone it can't write to Photos. What it can do is hand the photo to the
 * phone's share sheet, which offers both: Instagram (then Story) and Save
 * Image. So on a phone that supports sharing files:
 *   Add to Instagram → share sheet with the photo → guest taps Instagram
 *   Save image       → iPhone: the same sheet (guest taps Save Image)
 *                      Android: a normal download, which lands in the gallery
 * On a computer, Save image downloads the full-quality original, and Add to
 * Instagram says to use a phone.
 *
 * The JPEG is fetched in advance on phones (unless data saver is on), because
 * iPhone only allows the share sheet straight after a tap, not after a wait.
 */

type Mode = "sheet" | "download" | "desktop";

function detect(): { mode: Mode; ios: boolean } {
  if (typeof navigator === "undefined") return { mode: "desktop", ios: false };
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let files = false;
  try {
    files = typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "x.jpg", { type: "image/jpeg" })] });
  } catch {}
  const touch = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  if (files && (ios || touch)) return { mode: "sheet", ios };
  return { mode: touch ? "download" : "desktop", ios };
}

function InstagramIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" width="20" height="20">
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.3" cy="6.7" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

function SaveIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" width="20" height="20">
      <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4.5 16.5v3h15v-3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function ShareRow({ photoId }: { photoId: string }) {
  const [env, setEnv] = useState<{ mode: Mode; ios: boolean } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<File | null>(null);

  const fileUrl = `/social/api/photos/${photoId}/share-file`;

  const fetchFile = async () => {
    if (file.current) return file.current;
    const res = await fetch(fileUrl, { credentials: "same-origin" });
    if (!res.ok) throw new Error("fetch");
    file.current = new File([await res.blob()], `padre65-${photoId.slice(0, 8)}.jpg`, { type: "image/jpeg" });
    return file.current;
  };

  useEffect(() => {
    const e = detect();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the device's capabilities once, after mount
    setEnv(e);
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (e.mode === "sheet" && !saveData) fetchFile().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoId]);

  const record = (action: "instagram" | "save") => api(`/social/api/photos/${photoId}/share`, { body: { action } }).catch(() => {});

  const sheet = async (action: "instagram" | "save") => {
    setNote("");
    const ready = file.current;
    try {
      const f = ready ?? (setBusy(true), await fetchFile());
      setBusy(false);
      await navigator.share({ files: [f] });
      record(action);
    } catch (err) {
      setBusy(false);
      const name = (err as Error).name;
      if (name === "AbortError") return; // closed the sheet
      if (name === "NotAllowedError" && file.current) {
        setNote("Ready. Tap again.");
        return;
      }
      setNote("Couldn’t open sharing. Try again.");
    }
  };

  const download = (href: string, action: "save" | null) => {
    const a = document.createElement("a");
    a.href = href;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (action) record(action);
  };

  const onInstagram = () => {
    if (env?.mode === "sheet") sheet("instagram");
    else setNote("Open this page on your phone to add it to your Instagram story.");
  };

  const onSave = () => {
    setNote("");
    if (env?.mode === "sheet" && env.ios) sheet("save");
    else if (env?.mode === "desktop") download(`/social/api/photos/${photoId}/download`, null); // records itself
    else download(`${fileUrl}?download=1`, "save");
  };

  return (
    <div className={styles.shareRow}>
      <button className={`${styles.btn} ${styles.btnPrimary} ${styles.shareBtn}`} onClick={onInstagram} disabled={busy}>
        <InstagramIcon />
        Add to Instagram
      </button>
      <button className={`${styles.btn} ${styles.shareBtn}`} onClick={onSave} disabled={busy}>
        <SaveIcon />
        Save image
      </button>
      {note && (
        <p className={styles.hint} role="status" style={{ gridColumn: "1 / -1" }}>
          {note}
        </p>
      )}
    </div>
  );
}
