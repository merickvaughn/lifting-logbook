import type { BodyWeightResponse } from '@lifting-logbook/types';
import { useCallback, useRef, useState } from 'react';

import { useApiClient } from '../api';
import { useLatestRequest } from './useLatestRequest';
import { useReadOnOpen } from './useReadOnOpen';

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

  /** Whether the newest read is still on its way. */
  const reading = useRef(false);
  const refresh = useCallback(() => {
    const id = requests.begin();
    reading.current = true;
    setState((s) => (s.status === 'loaded' ? { ...s, refreshing: true } : { status: 'loading' }));
    client.fetchBodyWeights().then(
      (entries) => {
        if (!requests.isLatest(id)) return;
        reading.current = false;
        const oldestFirst = entries.slice().sort((a, b) => a.date.localeCompare(b.date));
        setState({ status: 'loaded', entries: oldestFirst, refreshing: false, failed: false });
      },
      (err: unknown) => {
        if (!requests.isLatest(id)) return;
        reading.current = false;
        console.warn('[history] fetchBodyWeights failed', err);
        setState((s) => (s.status === 'loaded' ? { ...s, refreshing: false, failed: true } : { status: 'error' }));
      },
    );
  }, [client, requests]);

  useReadOnOpen(active, refresh);

  // A read still on its way may have been answered before this change, and would bring back the
  // old list: read again, so the answer that counts comes after the change. (Dropping the read
  // instead would also lose a weigh-in recorded meanwhile on another screen.)
  const changed = useCallback(
    (change: (entries: BodyWeightResponse[]) => BodyWeightResponse[]) => {
      setState((s) => (s.status !== 'loaded' ? s : { ...s, entries: change(s.entries) }));
      if (reading.current) refresh();
    },
    [refresh],
  );
  const saved = useCallback(
    (entry: BodyWeightResponse) =>
      changed((entries) => [...entries.filter((e) => e.date !== entry.date), entry].sort((a, b) => a.date.localeCompare(b.date))),
    [changed],
  );
  const deleted = useCallback((date: string) => changed((entries) => entries.filter((e) => e.date !== date)), [changed]);

  return { state, refresh, saved, deleted };
}
