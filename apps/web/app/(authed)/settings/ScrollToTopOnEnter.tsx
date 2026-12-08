'use client';

import { useLayoutEffect } from 'react';
import { arrivedByLink } from '@/lib/last-navigation';

/**
 * Opens Settings at the top when a link leads into it (#1881). Next keeps the scroll position
 * when the new page's own content is already in view, and this layout's heading and section
 * tabs sit above that content. Mounted by the layout, so moving between sections keeps the
 * position, and Back and Forward are left to the browser.
 */
export default function ScrollToTopOnEnter() {
  useLayoutEffect(() => {
    if (arrivedByLink()) window.scrollTo(0, 0);
  }, []);
  return null;
}
