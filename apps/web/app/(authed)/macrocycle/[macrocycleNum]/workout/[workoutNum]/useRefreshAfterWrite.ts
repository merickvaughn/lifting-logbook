import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useTransition } from 'react';

/**
 * Reloads the page in the background after a write, so Back and Forward show what was saved (#1773).
 *
 * Next.js serves Back and Forward from its own cache of each page, however old the copy is, and
 * only a refresh clears that cache. The logger saves through client fetches, which don't, so
 * without this, going Back to the workout's page, or Forward to the logger, shows it as it was
 * before any set on this visit was logged. The refresh keeps the logger's state: sets logged on
 * this visit win over the page's (`withExistingSets`), and the workout stays loggable
 * (`isWorkoutReadOnly`).
 *
 * At most one refresh runs at a time: writes made while one runs share a single refresh after it
 * (#3525). Next fetches every refresh at once, and a navigation, such as Finish workout's, doesn't
 * show until all of them have returned. With one per set, a loaded server had ten rendering the
 * workout at once, and Finish sat on "Finishing…" for more than five seconds.
 *
 * A lifter who leaves while writes wait for that later refresh leaves it unrun, and Next's copy of
 * the page stays from before those writes. So the page is marked in session storage from a write
 * until its refreshes have all returned, and a page that mounts still marked refreshes at once. Back
 * then shows the copy from before, and the saved sets and date a moment later.
 */
export function useRefreshAfterWrite(): () => void {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  // `refreshing` only turns true on the next render, so a second write in the same tick reads this.
  const running = useRef(false);
  const again = useRef(false);
  // This page's mark, fixed on mount: by the time its last refresh returns, the address may already
  // be the next page's.
  const pendingKey = useRef('');

  useEffect(() => {
    if (refreshing) return;
    const finished = running.current;
    running.current = false;
    if (again.current) {
      again.current = false;
      running.current = true;
      startRefresh(() => router.refresh());
      return;
    }
    if (finished) setPending(pendingKey.current, false);
  }, [refreshing, router]);

  // On arriving at a marked page, once. After the effect above, which on mount has nothing running
  // and so leaves the mark alone. A write while mounted refreshes through the callback instead.
  useEffect(() => {
    if (pendingKey.current) return;
    // Read in the browser only: effects never run on the server.
    pendingKey.current = `refresh-after-write:${window.location.pathname}`;
    if (!isPending(pendingKey.current)) return;
    running.current = true;
    startRefresh(() => router.refresh());
  }, [router]);

  return useCallback(() => {
    setPending(pendingKey.current, true);
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    startRefresh(() => router.refresh());
  }, [router]);
}

function isPending(key: string): boolean {
  try {
    return window.sessionStorage.getItem(key) !== null;
  } catch {
    // Storage blocked: no mark was written either, so nothing to refresh on arriving.
    return false;
  }
}

function setPending(key: string, pending: boolean): void {
  try {
    if (pending) window.sessionStorage.setItem(key, '1');
    else window.sessionStorage.removeItem(key);
  } catch {
    // Storage blocked: Back can show the page from before a refresh the lifter left unrun.
  }
}
