import type { Metadata } from 'next';
import Link from 'next/link';
import { SKIP_TARGET_ID } from '@/lib/focus-main';
import styles from './not-found.module.css';

// The tab and the title announced on load say where the user is (SC 2.4.2).
export const metadata: Metadata = {
  title: 'Page not found — Lifting Logbook',
};

// Without this file Next.js serves its built-in 404, which paints a white page under the
// dark themes' light text (1.11:1) and puts nothing in a main landmark (#2228).
export default function NotFound() {
  return (
    <main id={SKIP_TARGET_ID} tabIndex={-1} className={styles.page}>
      <h1 className={styles.heading}>Page not found</h1>
      <p className={styles.body}>
        There&apos;s nothing at this address. It may have moved, or the link may be wrong.
      </p>
      <Link href="/" className={`${styles.link} focus-ring`}>
        Go to the home page
      </Link>
    </main>
  );
}
