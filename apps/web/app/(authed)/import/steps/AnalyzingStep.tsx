import styles from '../import.module.css';

/** Shown while the server previews the file. */
export function AnalyzingStep() {
  return (
    <div className={styles.analyzing}>
      <div className={styles.spinner} aria-hidden="true" />
      <p>Analyzing your file…</p>
    </div>
  );
}
