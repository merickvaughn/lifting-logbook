'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { logClientError } from './log-client-error';

/** A read made from the browser: loading while both `data` is null and `failed` is false. */
export interface Loaded<T> {
  data: T | null;
  failed: boolean;
  retry: () => void;
  /** Puts a saved change into what was read, or the answer to a later read. */
  setData: (next: T) => void;
}

/**
 * Reads `load` on mount and again whenever `key` changes, and logs a failure as `operation`. A null
 * `key` reads nothing yet. An answer for an earlier key is dropped.
 */
export function useLoaded<T>(operation: string, key: string | null, load: (key: string) => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ key: string | null; data: T | null; failed: boolean }>({
    key: null,
    data: null,
    failed: false,
  });
  const [attempt, setAttempt] = useState(0);
  // The caller's closure is new on every render; only the key says when to read again.
  const latestLoad = useRef(load);
  useEffect(() => {
    latestLoad.current = load;
  });

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    setState({ key, data: null, failed: false });
    latestLoad
      .current(key)
      .then((data) => {
        if (!cancelled) setState({ key, data, failed: false });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.steps.test.tsx
        logClientError(operation, err, { key });
        setState({ key, data: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [operation, key, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const setData = useCallback((data: T) => setState((current) => ({ ...current, data, failed: false })), []);

  // Until the effect has run for a new key, what is held answers the old one.
  const current = key !== null && state.key === key;
  return { data: current ? state.data : null, failed: current && state.failed, retry, setData };
}
