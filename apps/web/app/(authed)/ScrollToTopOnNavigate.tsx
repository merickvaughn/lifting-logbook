'use client';

import { useLayoutEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { focusMain } from '@/lib/focus-main';
import { arrivedByLink, navigationCount } from '@/lib/last-navigation';

/**
 * Opens a page at the top when a link leads to it from another page (#1892). Next scrolls after
 * a navigation only if the new page's top edge is out of view, and it ignores that the sticky
 * header covers the top of the window, so on a phone, where the header is three rows tall, a
 * shallow scroll carried over and the new page's heading sat under the header. It replaces the
 * Settings-only fix for the same cause (#1881).
 *
 * Left alone: Back and Forward (the browser restores the position), a link with a hash (it
 * scrolls to its target), an address change that keeps the path, such as `?block=` on the
 * focus page, and a page rewriting its own address with `history.replaceState` (the
 * non-cycle workout), which starts no router navigation.
 *
 * It also gives keyboard focus a place in the new page when the old page took the focused link
 * away with it (#2513): the target of a link with a hash, else `<main>`. Focus that is still
 * somewhere, on a header link or on a field the new page focused itself, stays there.
 */
export default function ScrollToTopOnNavigate() {
  const pathname = usePathname();
  const previous = useRef(pathname);
  const handled = useRef(navigationCount());
  useLayoutEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    const count = navigationCount();
    if (count === handled.current) return;
    handled.current = count;
    const { hash } = window.location;
    if (arrivedByLink() && !hash) window.scrollTo(0, 0);
    if (document.activeElement === document.body) {
      focusMain(document.getElementById(hash.slice(1)) ?? undefined);
    }
  }, [pathname]);
  return null;
}
