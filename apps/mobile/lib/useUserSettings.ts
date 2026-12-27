import type { UserSettingsResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import { useCallback, useEffect, useState } from 'react';

import { useApiClient } from '../api';
import { useLatestRequest } from './useLatestRequest';

export type UserSettingsState =
  | { status: 'loading'; settings: null; unit: WeightUnit }
  | { status: 'loaded'; settings: UserSettingsResponse; unit: WeightUnit }
  | { status: 'error'; settings: null; unit: WeightUnit };

/**
 * The signed-in lifter's settings (`GET /users/me/settings`), read when the screen mounts, with
 * `unit` resolved: the lifter's weight unit, or the app default (`DEFAULT_WEIGHT_UNIT`) while it
 * loads, after a failed read, or when it is unset. `reload` reads again, for a Retry or after a
 * screen saves a setting.
 */
export function useUserSettings(): UserSettingsState & { reload: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<UserSettingsState>({ status: 'loading', settings: null, unit: DEFAULT_WEIGHT_UNIT });

  const reload = useCallback(() => {
    const id = requests.begin();
    // A read again keeps the settings on screen; only the first read shows loading.
    setState((s) => (s.status === 'loaded' ? s : { status: 'loading', settings: null, unit: DEFAULT_WEIGHT_UNIT }));
    client.fetchUserSettings().then(
      (settings) =>
        requests.isLatest(id) && setState({ status: 'loaded', settings, unit: settings.unit ?? DEFAULT_WEIGHT_UNIT }),
      () => requests.isLatest(id) && setState((s) => (s.status === 'loaded' ? s : { status: 'error', settings: null, unit: DEFAULT_WEIGHT_UNIT })),
    );
  }, [client, requests]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { ...state, reload };
}
