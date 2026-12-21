'use client';

import { useEffect, useState } from 'react';

/**
 * Sends focus to the timer bar's Pause once a start the lifter asked for is running (#2541, #2575).
 *
 * Returns the function to call right after starting. The bar renders only once the session runs,
 * so focus waits for `running`; a start made while a session already runs focuses at once. Pause,
 * not the bar's primary action, so an Enter pressed out of habit can't skip a phase. If the bar
 * isn't there, focus stays where it was.
 */
export function useFocusTimerPause(running: boolean): () => void {
  const [request, setRequest] = useState(0);

  useEffect(() => {
    if (request === 0 || !running) return;
    document.querySelector<HTMLElement>('[data-timer-pause]')?.focus();
    setRequest(0);
  }, [request, running]);

  return () => setRequest((n) => n + 1);
}
