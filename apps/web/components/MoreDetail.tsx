import type { ReactNode } from 'react';
import styles from './MoreDetail.module.css';

/**
 * The rest of an explanation, one activation away (#2096): a native disclosure, so it opens by
 * click, tap, Enter or Space, is announced expanded or collapsed, and keeps its text in reading
 * order. For a one-line hint beside a control, use InfoTip.
 */
export default function MoreDetail({ topic, children }: { topic: string; children: ReactNode }) {
  return (
    <details className={styles.more}>
      <summary className={styles.summary}>More about {topic}</summary>
      <div className={styles.body}>{children}</div>
    </details>
  );
}
