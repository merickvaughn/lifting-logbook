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
  /** Reads again behind what is shown, and keeps it if the read fails or `stillWanted` says no. */
  reread: (stillWanted: () => boolean) => void;
  /** Goes up each time a `reread` replaces the data. */
  rereads: number;
}

/**
 * Rereads when the lifter comes back to this window, such as from a settings page a step opened in
 * a new tab. `busy` holds it off while a save runs or something typed isn't saved.
 */
export function useRereadOnReturn(read: Pick<Loaded<unknown>, 'reread'>, busy: boolean): void {
  const { reread } = read;
  const isBusy = useRef(busy);
  useEffect(() => {
    isBusy.current = busy;
  });
  useEffect(() => {
    const idle = () => !isBusy.current;
    const onReturn = () => {
      if (document.visibilityState === 'visible' && idle()) reread(idle);
    };
    // Another tab hides this page; another window only takes its focus. A return that fires both
    // reads twice, and the second answer is dropped.
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [reread]);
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
  const [rereads, setRereads] = useState(0);
  const held = useRef(state);
  // The caller's closure is new on every render; only the key says when to read again.
  const latestLoad = useRef(load);
  useEffect(() => {
    latestLoad.current = load;
    held.current = state;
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
  const reread = useCallback(
    (stillWanted: () => boolean) => {
      const before = held.current;
      if (before.key === null || before.data === null) return;
      latestLoad
        .current(before.key)
        .then((data) => {
          // A save or another read since then is newer than this answer.
          if (held.current !== before || !stillWanted()) return;
          setState({ key: before.key, data, failed: false });
          setRereads((n) => n + 1);
        })
        .catch((err: unknown) => {
          // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.steps.test.tsx
          logClientError(operation, err, { key: before.key, reread: true });
        });
    },
    [operation],
  );

  // Until the effect has run for a new key, what is held answers the old one.
  const current = key !== null && state.key === key;
  return { data: current ? state.data : null, failed: current && state.failed, retry, setData, reread, rereads };
}
