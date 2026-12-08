'use client';

import { useLayoutEffect } from 'react';
import { arrivedByLink } from '@/lib/last-navigation';

/**
 * Opens a Settings page at the top when a link leads to it (#1881). Next keeps the scroll
 * position when the new page's own content is already in view, and the layout's heading and
 * section tabs sit above that content. Back and Forward are left to the browser.
 */
export default function ScrollToTopOnEnter() {
  useLayoutEffect(() => {
    if (arrivedByLink()) window.scrollTo(0, 0);
  }, []);
  return null;
}
