import styles from "../social.module.css";
import Header from "./Header";

/**
 * Shown to a signed-in guest until an admin makes the photos live
 * (Admin → Photos → "Make photos live").
 *
 * COPY NEEDED — Daniel: the words on this screen must be copy Padre65 has
 * already published (brand rule: never write new brand copy). Nothing in
 * website/docs/brand-copy.md fits, so both lines are placeholders. Replace the
 * two strings below; the bracketed text shows on screen until you do.
 */
const COPY = {
  title: "[COPY NEEDED: coming-soon headline]",
  body: "[COPY NEEDED: one line saying the photos aren’t up yet]",
};

export default function ComingSoon({ label }: { label: string }) {
  return (
    <>
      <Header label={label} minimal />
      <main className={styles.auth} style={{ minHeight: "70dvh" }}>
        <div className={styles.stack}>
          <h1 className={styles.authTitle}>{COPY.title}</h1>
          <p className={styles.authLine}>{COPY.body}</p>
        </div>
      </main>
    </>
  );
}
