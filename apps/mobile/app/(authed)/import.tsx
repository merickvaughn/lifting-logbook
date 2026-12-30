import type { CustomLiftResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import { userPrograms, type UserProgram } from '@lifting-logbook/view-models/userPrograms';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView } from 'react-native';

import { useApiClient } from '../../api';
import { ImportWizard } from '../../components/import/ImportWizard';
import { Screen } from '../../components/Screen';
import { useTheme } from '../../theme';

type Loaded = { programs: UserProgram[]; programsLoadFailed: boolean; customLifts: CustomLiftResponse[]; unit: WeightUnit };

/**
 * Import, opened from More (#3281): what the web's import page reads, then the wizard. Each read
 * that fails leaves the rest, as on the web: a failed program or settings read says the list may
 * be missing some, and failed custom lifts only leave them out of the lift choices.
 */
export default function ImportScreen() {
  const client = useApiClient();
  const { theme } = useTheme();
  const scrollRef = useRef<ScrollView>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // Bumped by Retry, which reads everything again with the wizard left mounted, so a file the
  // lifter chose stays chosen.
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let current = true;
    const warn = (what: string) => (e: unknown) => console.warn(`[import] ${what} failed`, e);
    void Promise.allSettled([client.fetchCustomPrograms(), client.fetchCustomLifts(), client.fetchUserSettings()]).then(
      ([programs, lifts, settings]) => {
        if (programs.status === 'rejected') warn('fetchCustomPrograms')(programs.reason);
        if (lifts.status === 'rejected') warn('fetchCustomLifts')(lifts.reason);
        if (settings.status === 'rejected') warn('fetchUserSettings')(settings.reason);
        if (!current) return;
        // The active program, read directly: this choice decides where the data is written, so a
        // failed read mustn't fall back to a template the lifter never picked (#1115).
        const active = settings.status === 'fulfilled' ? settings.value.activeProgram : null;
        setLoaded({
          programs: userPrograms(programs.status === 'fulfilled' ? programs.value : [], active),
          programsLoadFailed: programs.status === 'rejected' || settings.status === 'rejected',
          customLifts: lifts.status === 'fulfilled' ? lifts.value : [],
          unit: (settings.status === 'fulfilled' && settings.value.unit) || DEFAULT_WEIGHT_UNIT,
        });
      },
    );
    return () => {
      current = false;
    };
  }, [client, attempt]);

  return (
    <Screen testID="import-screen" align="start" scrollRef={scrollRef}>
      {loaded ? (
        <ImportWizard {...loaded} onRetryLoad={retry} scrollRef={scrollRef} />
      ) : (
        <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading your programs" />
      )}
    </Screen>
  );
}
