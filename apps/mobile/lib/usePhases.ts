import type { PhaseStretchResponse, UserSettingsResponse } from '@lifting-logbook/types';
import { useCallback, useEffect, useState } from 'react';

import { useApiClient } from '../api';
import { useLatestRequest } from './useLatestRequest';

export type PhasesState =
  | { status: 'loading' }
  | { status: 'error' }
  /** `settings` is null when only the settings read failed: the phases still work, as on the web. */
  | { status: 'loaded'; stretches: PhaseStretchResponse[]; settings: UserSettingsResponse | null };

/**
 * Settings → Phases' reads (#3166), as the web page makes them: the phase stretches and the
 * lifter's settings, together. The lead time loads on its own, so its failure leaves the phases
 * usable. `reload` reads both again, for the whole screen's Retry; `reloadSettings` reads only the
 * settings, for the lead time's Retry, so the phase cards keep any form or offer they have open.
 */
export function usePhases(): PhasesState & { reload: () => void; reloadSettings: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<PhasesState>({ status: 'loading' });

  const reload = useCallback(() => {
    const id = requests.begin();
    setState({ status: 'loading' });
    Promise.all([client.fetchPhaseStretches(), client.fetchUserSettings().catch(() => null)]).then(
      ([stretches, settings]) => requests.isLatest(id) && setState({ status: 'loaded', stretches, settings }),
      () => requests.isLatest(id) && setState({ status: 'error' }),
    );
  }, [client, requests]);

  const reloadSettings = useCallback(() => {
    client.fetchUserSettings().then(
      (settings) => setState((now) => (now.status === 'loaded' ? { ...now, settings } : now)),
      () => undefined, // still unread: the Retry stays, as before it was pressed
    );
  }, [client]);

  useEffect(() => {
    reload();
    return requests.invalidate;
  }, [reload, requests]);

  return { ...state, reload, reloadSettings };
}
