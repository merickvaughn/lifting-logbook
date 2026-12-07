import { useRouter } from 'next/navigation';
import { useCallback, useTransition } from 'react';

/**
 * Reloads the page in the background after a write, so Back and Forward show what was saved (#1773).
 *
 * Next.js serves Back and Forward from its own cache of each page, however old the copy is, and
 * only a refresh clears that cache. The logger saves through client fetches, which don't, so
 * without this, going Back to the workout's page, or Forward to the logger, shows it as it was
 * before any set on this visit was logged. The refresh keeps the logger's state: sets logged on
 * this visit win over the page's (`withExistingSets`), and the workout stays loggable
 * (`isWorkoutReadOnly`).
 */
export function useRefreshAfterWrite(): () => void {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  return useCallback(() => startRefresh(() => router.refresh()), [router]);
}
