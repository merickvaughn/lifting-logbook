'use client';

import type { MouseEvent } from 'react';
import styles from './SkipLink.module.css';

/**
 * "Skip to main content", the first Tab stop on every page (WCAG 2.2 SC 2.4.1, #2252). Hidden
 * until focused. It moves focus to the page's `<main>`, found when it is used, because pages,
 * layouts and shared components each render their own `<main>` and none needs an id for this.
 * Rendered first in the root layout's `<body>`, ahead of the user-avatar button and the header.
 */
export function SkipLink() {
  const skip = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    const main = document.querySelector('main');
    if (!main) return;
    // Makes <main> focusable by script only, so it never becomes a Tab stop of its own.
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    // Without preventScroll the browser scrolls a tall <main> to the very top of the viewport,
    // under the sticky header, hiding the page's title.
    main.focus({ preventScroll: true });
  };
  return (
    <a href="#main" className={styles.skipLink} onClick={skip}>
      Skip to main content
    </a>
  );
}
