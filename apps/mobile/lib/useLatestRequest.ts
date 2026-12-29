import { useCallback, useEffect, useMemo, useRef } from 'react';

export type LatestRequest = {
  /** Starts a request: returns its number, the newest so far. */
  begin: () => number;
  /** Whether `id` is still the newest request, so its answer may set state. */
  isLatest: (id: number) => boolean;
  /** The newest request's number (0 before the first). */
  latest: () => number;
  /** Makes every request so far stale, as a new client or leaving the screen does. */
  invalidate: () => void;
};

/**
 * Only the newest request may set state. Each load takes the next number; unmounting or
 * `invalidate()` moves the counter on, so a slower earlier request (from Retry too) is ignored.
 * The screens each kept their own copy of this counter before #3128.
 */
export function useLatestRequest(): LatestRequest {
  const counter = useRef(0);
  const begin = useCallback(() => ++counter.current, []);
  const isLatest = useCallback((id: number) => id === counter.current, []);
  const latest = useCallback(() => counter.current, []);
  const invalidate = useCallback(() => {
    counter.current++;
  }, []);
  useEffect(() => invalidate, [invalidate]);
  return useMemo(() => ({ begin, isLatest, latest, invalidate }), [begin, isLatest, latest, invalidate]);
}
