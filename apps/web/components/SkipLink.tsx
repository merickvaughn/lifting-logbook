'use client';

import type { MouseEvent } from 'react';
import { focusMain } from '@/lib/focus-main';
import styles from './SkipLink.module.css';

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
    <a href="#main" className={styles.skipLink} onClick={skip}>
      Skip to main content
    </a>
  );
}
