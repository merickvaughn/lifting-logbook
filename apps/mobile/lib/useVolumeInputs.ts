import {
  VOLUME_INPUTS_TIMEOUT_MS,
  volumeResolverInputs,
  type VolumeResolverInputs,
} from '@lifting-logbook/view-models/volume';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useApiClient } from '../api';

/** A read's answer, or null when it fails or takes longer than the counts wait. */
export function inTime<T>(read: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), VOLUME_INPUTS_TIMEOUT_MS);
  });
  return Promise.race([read.catch(() => null), late]).finally(() => clearTimeout(timer));
}

/**
 * The lifter's muscle settings and custom lifts, for counting weekly sets (#3241): the phone's
 * copy of the web's `loadVolumeResolvers`, with the same time limit. Read when `openFor` (the
 * program whose details are open) first turns non-null, so a lifter who only browses reads
 * nothing. The counts are a summary, so a failed or slow read isn't an error: it counts without
 * it and its flag says so, and the next program opened reads again. Both are edited on the web,
 * so coming back to the app reads them again too. Null until the first reads settle.
 */
export function useVolumeInputs(openFor: string | null): VolumeResolverInputs | null {
  const client = useApiClient();
  const [inputs, setInputs] = useState<VolumeResolverInputs | null>(null);
  // Both reads have worked: nothing left to read until the lifter comes back to the app.
  const complete = useRef(false);
  // A pair of reads is out: opening another program waits for it rather than starting more.
  const reading = useRef(false);
  const mounted = useRef(true);
  // Counts the lifter's returns to the app, so the next one reads again.
  const [returns, setReturns] = useState(0);

  useEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      complete.current = false;
      setReturns((n) => n + 1);
    });
    return () => {
      mounted.current = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (openFor === null || complete.current || reading.current) return;
    reading.current = true;
    void Promise.all([
      inTime(client.fetchAllLiftMetadata()),
      // Deleted ones too, so a planned one keeps its name and is counted (#2568).
      inTime(client.fetchCustomLifts({ includeArchived: true })),
    ]).then(([overrides, customLifts]) => {
      reading.current = false;
      if (!mounted.current) return;
      const next = volumeResolverInputs(overrides, customLifts);
      complete.current = !next.overridesFailed && !next.customLiftsFailed;
      setInputs(next);
    });
  }, [client, openFor, returns]);

  return inputs;
}
