import type { BodyWeightResponse } from '@lifting-logbook/types';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useApiClient } from '../api';
import { useLatestRequest } from './useLatestRequest';

export type WeighInsState =
  | { status: 'loading' }
  | { status: 'error' }
  /** Oldest first. `failed` says a later read failed and this is what was loaded before. */
  | { status: 'loaded'; entries: BodyWeightResponse[]; refreshing: boolean; failed: boolean };

/**
 * The lifter's weigh-ins for History → Measurements (#3284), read when the view first opens, as
 * the web reads them when its tab opens, and again when the lifter comes back to the tab.
 * `refresh` reads again and keeps what is shown until the new read lands, or if it fails. `saved`
 * and `deleted` change the list at once rather than wait for a read, as on the web.
 */
export function useWeighIns(active: boolean) {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<WeighInsState>({ status: 'loading' });
  const [asked, setAsked] = useState(false);

  const refresh = useCallback(() => {
    const id = requests.begin();
    setState((s) => (s.status === 'loaded' ? { ...s, refreshing: true } : { status: 'loading' }));
    client.fetchBodyWeights().then(
      (entries) => {
        if (!requests.isLatest(id)) return;
        const oldestFirst = entries.slice().sort((a, b) => a.date.localeCompare(b.date));
        setState({ status: 'loaded', entries: oldestFirst, refreshing: false, failed: false });
      },
      (err: unknown) => {
        if (!requests.isLatest(id)) return;
        console.warn('[history] fetchBodyWeights failed', err);
        setState((s) => (s.status === 'loaded' ? { ...s, refreshing: false, failed: true } : { status: 'error' }));
      },
    );
  }, [client, requests]);

  useEffect(() => {
    if (active && !asked) {
      setAsked(true);
      refresh();
    }
  }, [active, asked, refresh]);

  // Coming back to the tab reads again, so a weigh-in recorded on Today or Physique shows: now if
  // Measurements is open, else when it next opens. The first focus is the mount. Through a ref, so
  // a change of view doesn't re-run this.
  const focused = useRef(false);
  const latest = useRef({ active, asked, refresh });
  useEffect(() => {
    latest.current = { active, asked, refresh };
  });
  useFocusEffect(
    useCallback(() => {
      const now = latest.current;
      if (focused.current && now.asked) {
        if (now.active) now.refresh();
        else setAsked(false);
      }
      focused.current = true;
    }, []),
  );

  // A read already on its way was answered before this change, so it would bring back the old
  // list: drop it, and its spinner with it.
  const saved = useCallback(
    (entry: BodyWeightResponse) => {
      requests.invalidate();
      setState((s) =>
        s.status !== 'loaded'
          ? s
          : {
              ...s,
              refreshing: false,
              entries: [...s.entries.filter((e) => e.date !== entry.date), entry].sort((a, b) => a.date.localeCompare(b.date)),
            },
      );
    },
    [requests],
  );
  const deleted = useCallback(
    (date: string) => {
      requests.invalidate();
      setState((s) => (s.status !== 'loaded' ? s : { ...s, refreshing: false, entries: s.entries.filter((e) => e.date !== date) }));
    },
    [requests],
  );

  return { state, refresh, saved, deleted };
}
