import {
  VOLUME_INPUTS_TIMEOUT_MS,
  volumeResolverInputs,
  type VolumeResolverInputs,
} from '@lifting-logbook/view-models/volume';
import { useEffect, useRef, useState } from 'react';

import { useApiClient } from '../api';

/** A read's answer, or null when it fails or takes longer than the counts wait. */
function inTime<T>(read: Promise<T>): Promise<T | null> {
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
 * it and its flag says so, and the next program opened reads again. Null until the first reads
 * settle.
 */
export function useVolumeInputs(openFor: string | null): VolumeResolverInputs | null {
  const client = useApiClient();
  const [inputs, setInputs] = useState<VolumeResolverInputs | null>(null);
  // Both reads have worked: nothing left to read again.
  const complete = useRef(false);

  useEffect(() => {
    if (openFor === null || complete.current) return;
    let current = true;
    void Promise.all([
      inTime(client.fetchAllLiftMetadata()),
      // Deleted ones too, so a planned one keeps its name and is counted (#2568).
      inTime(client.fetchCustomLifts({ includeArchived: true })),
    ]).then(([overrides, customLifts]) => {
      if (!current) return;
      const next = volumeResolverInputs(overrides, customLifts);
      complete.current = !next.overridesFailed && !next.customLiftsFailed;
      setInputs(next);
    });
    return () => {
      current = false;
    };
  }, [client, openFor]);

  return inputs;
}
