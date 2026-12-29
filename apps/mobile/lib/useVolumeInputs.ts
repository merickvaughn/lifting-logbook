import type { VolumeResolverInputs } from '@lifting-logbook/view-models/volume';
import { useEffect, useState } from 'react';

import { useApiClient } from '../api';

/**
 * The lifter's muscle settings and custom lifts, for counting weekly sets (#3241): the phone's
 * copy of the web's `loadVolumeResolvers`. Read once `wanted` turns true, so a screen whose counts
 * are folded away reads nothing. The counts are a summary, so a failed read isn't an error: it
 * counts without it and its flag says so. Null until both reads have settled.
 */
export function useVolumeInputs(wanted: boolean): VolumeResolverInputs | null {
  const client = useApiClient();
  const [inputs, setInputs] = useState<VolumeResolverInputs | null>(null);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (wanted) setStarted(true);
  }, [wanted]);

  useEffect(() => {
    if (!started) return;
    let current = true;
    void Promise.all([
      client.fetchAllLiftMetadata().catch(() => null),
      // Deleted ones too, so a planned one keeps its name and is counted (#2568).
      client.fetchCustomLifts({ includeArchived: true }).catch(() => null),
    ]).then(([overrides, customLifts]) => {
      if (!current) return;
      setInputs({
        overrides: overrides ?? [],
        customLifts: customLifts ?? [],
        overridesFailed: overrides === null,
        customLiftsFailed: customLifts === null,
      });
    });
    return () => {
      current = false;
    };
  }, [client, started]);

  return inputs;
}
