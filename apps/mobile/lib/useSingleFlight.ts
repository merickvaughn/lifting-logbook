import { useCallback, useRef, useState } from 'react';

/**
 * Runs one task at a time, for a button that writes (#3306). `busy` disables the button, but only
 * from the next render, so a quick double tap would start the task twice; `run` also refuses a
 * task while one is running. It returns `undefined` for a refused task, and the task's own errors
 * reach the caller.
 */
export function useSingleFlight(): { busy: boolean; run: <T>(task: () => Promise<T>) => Promise<T | undefined> } {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(task: () => Promise<T>): Promise<T | undefined> => {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    try {
      return await task();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, run };
}
