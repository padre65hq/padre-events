"use client";

import { useEffect, useRef, useState } from "react";

import styles from "../social.module.css";
import { api } from "./client";

/**
 * "Save & Share": hands the photo to the phone's share sheet, where the guest
 * picks Instagram (then Story), Save Image, Messages and so on.
 *
 * A web page can't open Instagram's Story editor with a photo already in it;
 * only installed apps can. The share sheet is the closest a website gets.
 * Where there is no share sheet (most computers), the button downloads the
 * full-quality original instead.
 *
 * The JPEG is fetched in advance on phones (unless data saver is on), because
 * iPhone only allows the share sheet straight after a tap, not after a wait.
 */

function canShareFiles() {
  try {
    return typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "x.jpg", { type: "image/jpeg" })] });
  } catch {
    return false;
  }
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" width="20" height="20">
      <path d="M12 15V4m0 0L8 8m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7 11H5.5v9h13v-9H17" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function ShareButton({ photoId }: { photoId: string }) {
  const [sheet, setSheet] = useState(false);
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
    const ok = canShareFiles();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the device's capabilities once, after mount
    setSheet(ok);
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (ok && !saveData) fetchFile().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoId]);

  const record = (action: "instagram" | "save") => api(`/social/api/photos/${photoId}/share`, { body: { action } }).catch(() => {});

  const share = async () => {
    setNote("");
    try {
      let f = file.current;
      if (!f) {
        setBusy(true);
        f = await fetchFile();
        setBusy(false);
      }
      await navigator.share({ files: [f] });
      record("instagram");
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

  const download = () => {
    // Computers: the full-quality original, which records itself as a download.
    const a = document.createElement("a");
    a.href = `/social/api/photos/${photoId}/download`;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <>
      <button className={`${styles.btn} ${styles.btnPrimary} ${styles.shareBtn}`} onClick={sheet ? share : download} disabled={busy}>
        <ShareIcon />
        Save &amp; Share
      </button>
      {note && (
        <p className={styles.hint} role="status" style={{ flexBasis: "100%", textAlign: "right" }}>
          {note}
        </p>
      )}
    </>
  );
}
