'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { focusMain, SKIP_TARGET_ID } from '@/lib/focus-main';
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
 * It also moves keyboard focus to the new page's `<main>` when the old page took the focused link
 * away with it (#2513). Focus that is still somewhere, on a header link or on a field the new page
 * focused itself, stays there. A link with a hash is left to the page it opens (the Glossary).
 */
export default function ScrollToTopOnNavigate() {
  const pathname = usePathname();
  const previous = useRef(pathname);
  const handled = useRef(navigationCount());
  const focusDue = useRef(false);
  useLayoutEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    const count = navigationCount();
    if (count === handled.current) return;
    handled.current = count;
    if (window.location.hash) return;
    if (arrivedByLink()) window.scrollTo(0, 0);
    focusDue.current = true;
  }, [pathname]);
  // After every layout effect, so a page that focuses something itself already has. Making <main>
  // focusable any earlier also lets Next.js's own focus call on the new page, which otherwise does
  // nothing, take focus back from it.
  useEffect(() => {
    if (!focusDue.current) return;
    focusDue.current = false;
    // The skip link's target wraps every page and stays across pages, and a click on blank space
    // (or, in Safari, on a link) focuses it, so focus there is no more a place than <body> (#2573).
    const active = document.activeElement;
    if (active === document.body || active?.id === SKIP_TARGET_ID) focusMain();
  }, [pathname]);
  return null;
}
