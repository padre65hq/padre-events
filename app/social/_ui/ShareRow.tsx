"use client";

import { useEffect, useRef, useState } from "react";

import styles from "../social.module.css";
import { api } from "./client";

/**
 * "Save & Share": hands the full-quality original to the phone's share sheet,
 * where the guest picks Instagram (then Story), Save Image, Messages and so on.
 *
 * A web page can't open Instagram's Story editor with a photo already in it;
 * only installed apps can. The share sheet is the closest a website gets.
 * Where there is no share sheet (most computers), the button downloads the
 * original instead.
 *
 * iPhone only opens the share sheet straight after a tap, not after a long
 * wait, so originals up to 8 MB are fetched in the background beforehand
 * (unless data saver is on). A larger one is fetched on the first tap; if the
 * phone has timed out by then, the button asks for one more tap.
 */

const PREFETCH_MAX = 8 * 1024 * 1024;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" };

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

export default function ShareButton({ photoId, original }: { photoId: string; original: { bytes: number; type: string } }) {
  const [sheet, setSheet] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<File | null>(null);
  const loading = useRef<Promise<File> | null>(null);

  const download = `/social/api/photos/${photoId}/download`;

  const fetchFile = () => {
    if (file.current) return Promise.resolve(file.current);
    loading.current ??= (async () => {
      // Follows the redirect to private storage; nothing is recorded until it's shared.
      const res = await fetch(`${download}?prefetch=1`, { credentials: "same-origin" });
      if (!res.ok) throw new Error("fetch");
      const blob = await res.blob();
      const type = blob.type || original.type;
      file.current = new File([blob], `padre65-${photoId.slice(0, 8)}.${EXT[type] ?? "jpg"}`, { type });
      return file.current;
    })().catch((err) => {
      loading.current = null;
      throw err;
    });
    return loading.current;
  };

  useEffect(() => {
    const ok = canShareFiles();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the device's capabilities once, after mount
    setSheet(ok);
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (ok && !saveData && original.bytes <= PREFETCH_MAX) fetchFile().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoId]);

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
      // Shared or saved: counts as a full-quality download.
      api(`/social/api/photos/${photoId}/share`, { body: { action: "save" } }).catch(() => {});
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

  const save = () => {
    // Computers: a normal download of the original, which records itself.
    const a = document.createElement("a");
    a.href = download;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <>
      <button className={`${styles.btn} ${styles.btnPrimary} ${styles.shareBtn}`} onClick={sheet ? share : save} disabled={busy}>
        <ShareIcon />
        {busy ? "Preparing…" : "Save & Share"}
      </button>
      {note && (
        <p className={styles.hint} role="status" style={{ flexBasis: "100%", textAlign: "right" }}>
          {note}
        </p>
      )}
    </>
  );
}
