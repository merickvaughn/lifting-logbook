'use client';

import type { MouseEvent, ReactNode } from 'react';
import { focusMain, SKIP_TARGET_ID } from '@/lib/focus-main';
import styles from './SkipLink.module.css';

/**
 * Wraps a layout's page content, after its header, as the skip link's `href` target (#2573). The
 * link's click still focuses the page's own `<main>`; this is where the `href` lands without it,
 * and following a fragment moves the browser's Tab starting point here. No `tabindex`: it wraps
 * the whole page, so a click on any text in it would take focus and send the next Tab back to the
 * top of the page.
 */
export function SkipTarget({ children }: { children: ReactNode }) {
  return <div id={SKIP_TARGET_ID}>{children}</div>;
}

/**
 * "Skip to main content", the first Tab stop on every page (WCAG 2.2 SC 2.4.1, #2252). Hidden
 * until focused. It moves focus to the page's `<main>`.
 * Rendered first in the root layout's `<body>`, ahead of the user-avatar button and the header.
 */
export function SkipLink() {
  const skip = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    focusMain();
  };
  return (
    <a href={`#${SKIP_TARGET_ID}`} className={styles.skipLink} onClick={skip}>
      Skip to main content
    </a>
  );
}
