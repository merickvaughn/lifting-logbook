import { isCalculatedBodyFatMethod } from '@lifting-logbook/core';
import { bodyFatMethodOf } from '@lifting-logbook/view-models/measurements';
import type { BodyFatMethod, BodyMeasurementResponse } from '@lifting-logbook/types';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useApiClient } from '../api';
import { useLatestRequest } from './useLatestRequest';

export type BodyMeasurementsState =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'loaded';
      /** Every body measurement but weight, as the API lists them. */
      entries: BodyMeasurementResponse[];
      /** The calculated body-fat methods the API has readings for (#2072). */
      calculated: BodyFatMethod[];
      /** The newest body-fat reading's method, calculated ones included, when the API has said. */
      newestMethod: BodyFatMethod | undefined;
      refreshing: boolean;
      /** A later read failed, and this is what was loaded before. */
      failed: boolean;
    };

/**
 * The lifter's body measurements for History → Measurements' charts (#3353), read when the view
 * first opens, as the web reads them with its page, and again when the lifter comes back to the
 * tab, since they are recorded on Physique. Which body-fat methods the API calculates is read
 * alongside; without it the chart offers the recorded methods, as on the web.
 */
export function useBodyMeasurements(active: boolean) {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<BodyMeasurementsState>({ status: 'loading' });
  const [asked, setAsked] = useState(false);

  const refresh = useCallback(() => {
    const id = requests.begin();
    setState((s) => (s.status === 'loaded' ? { ...s, refreshing: true } : { status: 'loading' }));
    Promise.all([
      client.fetchMeasurements({ excludeKind: 'weight' }),
      client.fetchBodyFatHistory().catch((err: unknown) => {
        console.warn('[history] fetchBodyFatHistory (methods) failed', err);
        return null;
      }),
    ]).then(
      ([entries, history]) => {
        if (!requests.isLatest(id)) return;
        setState((s) => {
          // A failed methods read keeps the methods read before, as the web does, so a calculated
          // method the lifter is looking at doesn't drop out on one bad refresh.
          if (!history) {
            const before = s.status === 'loaded' ? s : undefined;
            return {
              status: 'loaded',
              entries,
              calculated: before?.calculated ?? [],
              newestMethod: before?.newestMethod,
              refreshing: false,
              failed: false,
            };
          }
          return {
            status: 'loaded',
            entries,
            calculated: history.methods.filter(isCalculatedBodyFatMethod),
            newestMethod: history.methods[0],
            refreshing: false,
            failed: false,
          };
        });
      },
      (err: unknown) => {
        if (!requests.isLatest(id)) return;
        console.warn('[history] fetchMeasurements failed', err);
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

  // Coming back to the tab reads again, so measurements recorded on Physique show: now if
  // Measurements is open, else when it next opens. Through a ref, so a change of view doesn't re-run this.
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

  // A value deleted in the chart's list (#3367) goes at once, as on the web; then a read, so an answer
  // already on its way can't bring it back, and calculated body fat is worked out again without it.
  const deleted = useCallback(
    (gone: BodyMeasurementResponse) => {
      setState((s) =>
        s.status !== 'loaded'
          ? s
          : {
              ...s,
              entries: s.entries.filter(
                (e) => !(e.date === gone.date && e.kind === gone.kind && e.side === gone.side && bodyFatMethodOf(e) === bodyFatMethodOf(gone)),
              ),
            },
      );
      refresh();
    },
    [refresh],
  );

  return { state, refresh, deleted };
}
