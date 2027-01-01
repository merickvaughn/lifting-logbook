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
 */
export function useRefreshAfterWrite(): () => void {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  // `refreshing` only turns true on the next render, so a second write in the same tick reads this.
  const running = useRef(false);
  const again = useRef(false);

  useEffect(() => {
    if (refreshing) return;
    running.current = false;
    if (!again.current) return;
    again.current = false;
    running.current = true;
    startRefresh(() => router.refresh());
  }, [refreshing, router]);

  return useCallback(() => {
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    startRefresh(() => router.refresh());
  }, [router]);
}
