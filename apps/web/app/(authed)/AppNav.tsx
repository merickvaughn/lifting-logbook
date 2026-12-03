'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { APP_NAV_TOOLS_ID } from '@/lib/app-nav-tools';
import styles from './AppNav.module.css';

/** Primary destinations surfaced on every authed screen. */
const LINKS: ReadonlyArray<{ href: string; label: string; match: string }> = [
  { href: '/history', label: 'History', match: '/history' },
  { href: '/programs', label: 'Programs', match: '/programs' },
  // The program and focus blocks on one timeline (#1059).
  { href: '/calendar', label: 'Calendar', match: '/calendar' },
  { href: '/supplements', label: 'Supplements', match: '/supplements' },
  { href: '/glossary', label: 'Glossary', match: '/glossary' },
  // Points at the /settings hub (#679), which lists every settings section plus
  // the Import tool; `match` keeps this active across the whole /settings/* subtree.
  { href: '/settings', label: 'Settings', match: '/settings' },
];

/**
 * Persistent top navigation for the authenticated app shell. Rendered once by
 * the (authed) layout so every protected screen has a consistent, styled way to
 * move between sections — replacing the unstyled, dashboard-only nav that left
 * /programs a dead-end (#678).
 */
export default function AppNav() {
  const pathname = usePathname() ?? '';
  // Onboarding is a focused, nav-free flow — surfacing History/Programs/Settings
  // before setup completes would let a user wander out mid-onboarding. Matches the
  // pre-shell behavior, where the nav lived only under the macrocycle layout.
  if (pathname.startsWith('/onboarding')) return null;
  const nonCycleActive = pathname.startsWith('/non-cycle/');

  return (
    <header className={styles.appHeader}>
      <Link href="/macrocycle" className={styles.brand}>
        Lifting Logbook
      </Link>
      <nav aria-label="Primary" className={styles.nav}>
        {LINKS.map(({ href, label, match }) => {
          // Boundary-safe: exact hub match or a real sub-path, so a sibling like
          // `/settings-export` can't mis-highlight `/settings` (mirrors SettingsNav).
          const active = pathname === match || pathname.startsWith(`${match}/`);
          return (
            <Link
              key={href}
              href={href}
              className={active ? `${styles.link} ${styles.active}` : styles.link}
              aria-current={active ? 'page' : undefined}
            >
              {label}
            </Link>
          );
        })}
        {/* An action rather than a section: a non-cycle workout can start from any screen,
            with or without a current macrocycle (#1577). On a non-cycle page it loads the
            page afresh: a new workout's first set moves the address to its number without
            leaving the page, so a client-side link back to /non-cycle/new would keep that
            page, and the workout just recorded, mounted. */}
        {nonCycleActive ? (
          <a href="/non-cycle/new" className={`${styles.action} ${styles.active}`} aria-current="page">
            + Workout
          </a>
        ) : (
          <Link href="/non-cycle/new" className={styles.action}>
            + Workout
          </Link>
        )}
        {/* Inside the nav so that a short control wraps with the links, not onto its own row. */}
        <div id={APP_NAV_TOOLS_ID} className={styles.tools} />
      </nav>
    </header>
  );
}
