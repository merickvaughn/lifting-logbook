import type { SupplementStackResponse } from '@lifting-logbook/types';
import { useCallback, useEffect, useState } from 'react';

import { useApiClient } from '../api';
import { logSupplementError } from './logSupplementError';
import { onSupplementsChanged } from './supplementsChanged';
import { useLatestRequest } from './useLatestRequest';

export type SupplementsState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; stack: SupplementStackResponse };

/**
 * The lifter's supplement stack, read from `GET /supplements` as the web page reads it (#3305).
 * It reads when the screen mounts, and again after a write on the phone (#3306); `reload` is the
 * error's Retry. A read after a write keeps the stack on screen until the new one arrives, so the
 * screen doesn't flash a spinner; if that read fails, the stack shown stays. A screen that closes
 * after its own write, as the form does, passes `listen: false`, so it doesn't read again on its way out.
 */
export function useSupplements({ listen = true }: { listen?: boolean } = {}): SupplementsState & { reload: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<SupplementsState>({ status: 'loading' });

  const read = useCallback(
    (quiet: boolean) => {
      const id = requests.begin();
      if (!quiet) setState({ status: 'loading' });
      client.fetchSupplements().then(
        (stack) => requests.isLatest(id) && setState({ status: 'loaded', stack }),
        (err: unknown) => {
          // The screen shows the error with Retry.
          logSupplementError('stackRead', err);
          if (requests.isLatest(id)) setState((s) => (quiet && s.status === 'loaded' ? s : { status: 'error' }));
        },
      );
    },
    [client, requests],
  );
  const reload = useCallback(() => read(false), [read]);

  useEffect(() => {
    reload();
  }, [reload]);
  useEffect(() => (listen ? onSupplementsChanged(() => read(true)) : undefined), [listen, read]);

  return { ...state, reload };
}
