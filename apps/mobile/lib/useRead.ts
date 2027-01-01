import { useCallback, useEffect, useRef, useState } from 'react';

import { useLatestRequest } from './useLatestRequest';

/** A list read when a screen opens, with Try again, and writes for the saves that change it. */
export interface Read<T> {
  /** Null while reading, and after a failed read. */
  data: T | null;
  failed: boolean;
  /** Reads it again, showing "Loading…" until the answer. */
  retry: () => void;
  /** Replaces the data with what a save answered, unless the read has moved on to another key. */
  setData: (data: T) => void;
}

/**
 * Reads `load` on mount, again when `key` changes, and on `retry` (#3451). Only the newest read may
 * set state (`useLatestRequest`), and data read for an earlier key is never shown. A failed read
 * warns `[macrocycle] <what> read failed` and leaves `failed` set for a Try again.
 */
export function useRead<T>(key: string, what: string, load: () => Promise<T>): Read<T> {
  const requests = useLatestRequest();
  const [state, setState] = useState<{ key: string; data: T | null; failed: boolean }>({ key, data: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const keyRef = useRef(key);
  keyRef.current = key;
  useEffect(() => {
    const id = requests.begin();
    setState({ key, data: null, failed: false });
    loadRef.current().then(
      (data) => requests.isLatest(id) && setState({ key, data, failed: false }),
      (err: unknown) => {
        if (!requests.isLatest(id)) return;
        console.warn(`[macrocycle] ${what} read failed`, err);
        setState({ key, data: null, failed: true });
      },
    );
  }, [key, what, attempt, requests]);
  const current = state.key === key;
  const setData = useCallback(
    (data: T) => {
      // A save that answers after the lifter switched program belongs to the old key: drop it.
      if (keyRef.current !== key) return;
      requests.invalidate();
      setState({ key, data, failed: false });
    },
    [key, requests],
  );
  return {
    data: current ? state.data : null,
    failed: current && state.failed,
    retry: useCallback(() => setAttempt((n) => n + 1), []),
    setData,
  };
}
