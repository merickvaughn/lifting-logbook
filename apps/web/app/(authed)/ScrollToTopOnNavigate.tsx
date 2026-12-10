'use client';

import { useLayoutEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { arrivedByLink } from '@/lib/last-navigation';

/**
 * Opens a page at the top when a link leads to it from another page (#1892). Next scrolls after
 * a navigation only if the new page's top edge is out of view, and it ignores that the sticky
 * header covers the top of the window, so on a phone, where the header is three rows tall, a
 * shallow scroll carried over and the new page's heading sat under the header.
 *
 * Left alone: Back and Forward (the browser restores the position), a link with a hash (it
 * scrolls to its target), and an address change that keeps the path, such as `?block=` on the
 * focus page.
 */
export default function ScrollToTopOnNavigate() {
  const pathname = usePathname();
  const previous = useRef(pathname);
  useLayoutEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    if (arrivedByLink() && !window.location.hash) window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}
