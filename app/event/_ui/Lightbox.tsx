"use client";

import { useEffect, useRef } from "react";

import styles from "../social.module.css";

/**
 * Full screen: the whole photo on black. Close with the ×, by clicking the
 * background, or with Escape. Focus goes to the close button and back to
 * whatever opened it.
 */
export default function Lightbox({ src, w, h, alt, onClose }: { src: string; w: number; h: number; alt: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        // One control: keep focus on it.
        e.preventDefault();
        close.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      opener?.focus?.();
    };
  }, [onClose]);

  return (
    <div className={styles.lightbox} role="dialog" aria-modal="true" aria-label="Photo, full screen" onClick={onClose}>
      {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL */}
      <img src={src} alt={alt} width={w} height={h} onClick={(e) => e.stopPropagation()} />
      <button ref={close} className={styles.lightboxClose} onClick={onClose} aria-label="Close full screen">
        <svg viewBox="0 0 24 24" aria-hidden="true" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
