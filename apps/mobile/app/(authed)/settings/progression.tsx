import type { DefaultProgressionSetting, LiftProgressionType } from '@lifting-logbook/types';
import { LIFT_PROGRESSION_TYPES } from '@lifting-logbook/types/values';
import {
  PROGRESSION_LABELS,
  parseProgressionDraft,
  progressionDraft,
  type ProgressionDraft,
  type ProgressionNumberField,
} from '@lifting-logbook/view-models';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';

import { useApiClient } from '../../../api';
import { ChoiceSheet } from '../../../components/ChoiceSheet';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { SettingsForm, saveErrorMessage } from '../../../components/SettingsForm';
import { TextField } from '../../../components/TextField';
import { useUserSettings } from '../../../lib/useUserSettings';
import { useTheme } from '../../../theme';

const TYPE_OPTIONS = [
  { value: '', label: 'Each lift’s catalog default' },
  ...LIFT_PROGRESSION_TYPES.map((type) => ({ value: type, label: PROGRESSION_LABELS[type] })),
];

const toDraft = (setting: DefaultProgressionSetting | null) =>
  progressionDraft({
    type: setting?.type ?? null,
    increment: setting?.increment ?? null,
    repsLow: setting?.repsLow ?? null,
    repsHigh: setting?.repsHigh ?? null,
  });

/**
 * Settings → Progression on a phone (#3375), the web's `/settings/progression`: the progression a
 * lift follows when it has none of its own, checked by the web's `parseProgressionDraft`.
 */
export default function ProgressionScreen() {
  const { scheme } = useTheme();
  const settings = useUserSettings();
  return (
    <Screen testID="settings-progression" align="start">
      <Stack.Screen options={{ title: 'Progression' }} />
      {settings.status === 'loaded' ? (
        <ProgressionForm initial={settings.settings.defaultProgression ?? null} />
      ) : (
        <LoadState
          status={settings.status}
          loadingLabel="Loading your progression"
          errorMessage="Couldn’t load your progression. Check your connection and try again."
          onRetry={settings.reload}
        />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function ProgressionForm({ initial }: { initial: DefaultProgressionSetting | null }) {
  const client = useApiClient();
  const [draft, setDraft] = useState<ProgressionDraft>(() => toDraft(initial));
  const [state, setState] = useState({ saving: false, saved: false, error: null as string | null });

  function change(next: ProgressionDraft) {
    setDraft(next);
    setState((s) => ({ ...s, saved: false, error: null }));
  }

  async function save() {
    const parsed = parseProgressionDraft(draft);
    if ('error' in parsed) {
      setState({ saving: false, saved: false, error: parsed.error });
      return;
    }
    const { type, increment, repsLow, repsHigh } = parsed.values;
    setState({ saving: true, saved: false, error: null });
    try {
      const result = await client.updateUserSettings({
        defaultProgression: type === null ? null : { type, increment, repsLow, repsHigh },
      });
      setDraft(toDraft(result.defaultProgression ?? null));
      setState({ saving: false, saved: true, error: null });
    } catch (e) {
      console.warn('[settings] default progression save failed', e);
      setState({ saving: false, saved: false, error: saveErrorMessage(e) });
    }
  }

  // The increment and rep range apply to the chosen type, so they wait for one, as on the web.
  const noType = draft.type === '';
  const field = (key: ProgressionNumberField, label: string, decimal: boolean) => (
    <TextField
      label={label}
      value={draft[key]}
      onChangeText={(text) => change({ ...draft, [key]: text })}
      keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
      editable={!noType && !state.saving}
      accessibilityState={{ disabled: noType }}
      accessibilityHint={noType ? 'Choose a progression type first' : undefined}
    />
  );

  return (
    <SettingsForm
      title="Progression"
      description="Sets how a lift’s training max moves when the lift has no progression of its own, built-in lifts included. Leave it on the catalog default to let each lift use the type the app gives it. A lift’s own setting in Manage Lifts wins over this, and a program row that sets its own progression wins inside that program. The built-in programs keep their own progression rules, which this setting doesn’t change."
      saving={state.saving}
      saved={state.saved}
      error={state.error}
      onSave={save}
    >
      <ChoiceSheet
        label="Default progression"
        options={TYPE_OPTIONS}
        value={draft.type}
        onChange={(type) => change({ ...draft, type: type as LiftProgressionType | '' })}
        disabled={state.saving}
      />
      {field('increment', 'Increment', true)}
      {field('repsLow', 'Rep range bottom', false)}
      {field('repsHigh', 'Rep range top', false)}
    </SettingsForm>
  );
}
