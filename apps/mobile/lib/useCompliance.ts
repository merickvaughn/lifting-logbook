import { localToday } from '@lifting-logbook/core';
import type { ComplianceResponse } from '@lifting-logbook/types';
import { useCallback, useState } from 'react';

import { useApiClient } from '../api';
import { useLatestRequest } from './useLatestRequest';

export type ComplianceState =
  | { status: 'loading' }
  | { status: 'loaded'; compliance: ComplianceResponse }
  | { status: 'error' };

/**
 * Program compliance over the 91 days ending the lifter's today (`GET /compliance`, #3339), as
 * the Today tab's line and History's section show it. The screen calls `reload` when it is shown
 * and on a refresh; a later read that fails keeps what was read before, as the other reads do.
 */
export function useCompliance(): { state: ComplianceState; reload: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<ComplianceState>({ status: 'loading' });

  const reload = useCallback(() => {
    const id = requests.begin();
    client.fetchCompliance(localToday()).then(
      (compliance) => requests.isLatest(id) && setState({ status: 'loaded', compliance }),
      (err: unknown) => {
        console.warn('[compliance] read failed', err);
        if (requests.isLatest(id)) setState((s) => (s.status === 'loaded' ? s : { status: 'error' }));
      },
    );
  }, [client, requests]);

  return { state, reload };
}
