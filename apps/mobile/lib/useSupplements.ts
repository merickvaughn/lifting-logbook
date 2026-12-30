import type { SupplementStackResponse } from '@lifting-logbook/types';
import { useCallback, useEffect, useState } from 'react';

import { useApiClient } from '../api';
import { useLatestRequest } from './useLatestRequest';

export type SupplementsState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; stack: SupplementStackResponse };

/**
 * The lifter's supplement stack, read from `GET /supplements` as the web page reads it (#3305).
 * `reload` is the error's Retry and the read when a screen is shown again.
 */
export function useSupplements(): SupplementsState & { reload: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<SupplementsState>({ status: 'loading' });

  const reload = useCallback(() => {
    const id = requests.begin();
    setState({ status: 'loading' });
    client.fetchSupplements().then(
      (stack) => requests.isLatest(id) && setState({ status: 'loaded', stack }),
      (err: unknown) => {
        // Greppable in the device log; the screen shows the error with Retry.
        console.warn('[supplements] stack read failed', err);
        if (requests.isLatest(id)) setState({ status: 'error' });
      },
    );
  }, [client, requests]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { ...state, reload };
}
