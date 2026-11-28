import styles from "../social.module.css";

/**
 * The loader: a fine arc that draws nearly round, then retracts as it turns.
 * Indeterminate, so it is announced as a status, not a progress bar. With
 * reduced motion it holds still.
 */
export function Loader({ label = "Loading", large = false, hideLabel = false }: { label?: string; large?: boolean; hideLabel?: boolean }) {
  return (
    <span className={`${styles.loader} ${large ? styles.loaderLarge : ""}`} role="status" aria-live="polite">
      <svg className={styles.loaderSvg} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
      </svg>
      <span className={hideLabel ? styles.visuallyHidden : undefined}>{label}</span>
    </span>
  );
}

export function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6">
      <path d="M12 20.5s-7.5-4.6-9.2-9.3C1.6 7.8 3.9 4.5 7.3 4.5c2 0 3.6 1.1 4.7 2.7 1.1-1.6 2.7-2.7 4.7-2.7 3.4 0 5.7 3.3 4.5 6.7-1.7 4.7-9.2 9.3-9.2 9.3z" strokeLinejoin="round" />
    </svg>
  );
}

export function CommentIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M4 5.5h16v10.5H9.5L5 19.5V16H4z" strokeLinejoin="round" />
    </svg>
  );
}
