import { act } from '@testing-library/react';
import { timerStorage } from '../../timerSettings';

/**
 * Settles, inside `act`, every timer storage call already queued (`useWorkoutTimer`'s
 * read after mount among them) and the hook's handling of what it read.
 *
 * `timerStorage` runs its calls in order, so a load queued now resolves only after every
 * earlier call has. The second load gives the hook's `.then` on the read it was waiting on
 * time to run. Promises aren't faked by Jest's fake timers, so this works under them too.
 */
export async function settleTimerStorage(): Promise<void> {
  await act(async () => {
    await timerStorage.loadSettings();
    await timerStorage.loadSettings();
  });
}
