import Link from 'next/link';
import styles from './not-found.module.css';

// Without this file Next.js serves its built-in 404, which paints a white page under the
// dark themes' light text (1.11:1) and puts nothing in a main landmark (#2228).
export default function NotFound() {
  return (
    <main className={styles.page}>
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
