import { useCallback, useRef, useState } from 'react';

/**
 * Runs one task at a time, for a button that writes (#3306). `busy` disables the button, but only
 * from the next render, so a quick double tap would start the task twice; `run` also refuses a
 * task while one is running, and says whether it started this one. A task handles its own errors:
 * one it lets through still reaches the caller.
 */
export function useSingleFlight(): { busy: boolean; run: (task: () => Promise<void>) => Promise<boolean> } {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (task: () => Promise<void>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    try {
      await task();
      return true;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, run };
}
