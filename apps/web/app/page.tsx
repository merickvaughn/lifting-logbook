import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SKIP_TARGET_ID } from "@/lib/focus-main";
import styles from "./home.module.css";
import type { Metadata } from 'next';

// The app's own page, so its name comes first.
export const metadata: Metadata = { title: 'Lifting Logbook — Track your lifts' };

// `DEV_AUTH_TOKEN` mirrors the middleware/layout escape hatch for mock-API
// dev mode, hard-gated to non-production so it cannot bypass auth in deployed
// environments. See `app/(authed)/layout.tsx` for the rationale.
export default async function Home() {
  // Bracket access on NODE_ENV defeats Next.js's SWC transform that would
  // otherwise inline the build-time value and make the runtime check unreachable.
  const devBypass =
    process.env["NODE_ENV"] !== "production" && process.env.DEV_AUTH_TOKEN;
  if (!devBypass) {
    const { userId } = await auth();
    if (userId) redirect("/macrocycle");
  }
  return (
    <main id={SKIP_TARGET_ID} className={styles.page}>
      <div className={styles.card}>
        <div className={styles.brand}>
          <h1 className={styles.wordmark}>Lifting Logbook</h1>
          <p className={styles.tagline}>Track your lifts. Run the program.</p>
        </div>
        <nav className={styles.ctaList} aria-label="Primary navigation">
          <Link href="/macrocycle" className={styles.cta}>
            <span>Current Macrocycle</span>
            <span className={styles.ctaArrow} aria-hidden="true">
              →
            </span>
          </Link>
          {/* History, where weigh-ins are recorded too, was reachable only through another page (#2870). */}
          <Link href="/history" className={styles.cta}>
            <span>History</span>
            <span className={styles.ctaArrow} aria-hidden="true">
              →
            </span>
          </Link>
          <Link href="/settings/training-maxes" className={styles.cta}>
            <span>Training Maxes</span>
            <span className={styles.ctaArrow} aria-hidden="true">
              →
            </span>
          </Link>
          {/* Focus work was reachable only from Programs (#2556). */}
          <Link href="/programs/focus" className={styles.cta}>
            <span>Focus Work</span>
            <span className={styles.ctaArrow} aria-hidden="true">
              →
            </span>
          </Link>
          {/* Import was reachable only through Settings (#1964). */}
          <Link href="/import" className={styles.cta}>
            <span>Import Your Data</span>
            <span className={styles.ctaArrow} aria-hidden="true">
              →
            </span>
          </Link>
          <Link
            href="/onboarding"
            className={`${styles.cta} ${styles.ctaSecondary}`}
          >
            <span>Get Started</span>
            <span className={styles.ctaArrow} aria-hidden="true">
              →
            </span>
          </Link>
        </nav>
      </div>
    </main>
  );
}
