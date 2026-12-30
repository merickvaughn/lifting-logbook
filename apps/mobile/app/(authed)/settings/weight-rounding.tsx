import { DEFAULT_WEIGHT_INCREMENT, WEIGHT_INCREMENT_OPTIONS } from '@lifting-logbook/types/values';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';

import { useApiClient } from '../../../api';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { FieldLabel, SettingsForm, saveErrorMessage } from '../../../components/SettingsForm';
import { useUserSettings } from '../../../lib/useUserSettings';
import { useTheme } from '../../../theme';

// The control chooses strings; each is an increment from the web's list, read back with Number.
const OPTIONS = WEIGHT_INCREMENT_OPTIONS.map((n) => ({ value: String(n), label: `${n} lb` }));

/**
 * Settings → Weight Rounding on a phone (#3179), the web's `/settings/weight-rounding`: the
 * rounding increment new custom-program lifts start with.
 */
export default function WeightRoundingScreen() {
  const { scheme } = useTheme();
  const settings = useUserSettings();
  return (
    <Screen testID="settings-weight-rounding" align="start">
      <Stack.Screen options={{ title: 'Weight Rounding' }} />
      {settings.status === 'loaded' ? (
        <IncrementForm initial={settings.settings.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT} />
      ) : (
        <LoadState
          status={settings.status}
          loadingLabel="Loading your weight rounding"
          errorMessage="Couldn’t load your weight rounding. Check your connection and try again."
          onRetry={settings.reload}
        />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function IncrementForm({ initial }: { initial: number }) {
  const client = useApiClient();
  const [increment, setIncrement] = useState(String(initial));
  const [state, setState] = useState({ saving: false, saved: false, error: null as string | null });

  async function save() {
    setState({ saving: true, saved: false, error: null });
    try {
      const result = await client.updateUserSettings({ defaultWeightIncrement: Number(increment) });
      setIncrement(String(result.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT));
      setState({ saving: false, saved: true, error: null });
    } catch (e) {
      console.warn('[settings] weight rounding save failed', e);
      setState({ saving: false, saved: false, error: saveErrorMessage(e) });
    }
  }

  return (
    <SettingsForm
      title="Weight Rounding"
      description="The rounding increment for lifts you add to a new custom program, so new rows start at a plate size you have. You can still change it per lift in the program. Preset programs keep their own, and training maxes are always kept exact."
      saving={state.saving}
      saved={state.saved}
      error={state.error}
      onSave={save}
    >
      <FieldLabel>Rounding increment</FieldLabel>
      <SegmentedControl
        label="Rounding increment"
        options={OPTIONS}
        value={increment}
        onChange={(next) => {
          setIncrement(next);
          setState((s) => ({ ...s, saved: false }));
        }}
      />
    </SettingsForm>
  );
}
