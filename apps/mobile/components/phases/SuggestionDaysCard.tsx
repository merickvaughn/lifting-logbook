import { ApiClientError } from '@lifting-logbook/api-client';
import { parseSuggestionDays } from '@lifting-logbook/view-models/phases';
import { DEFAULT_PHASE_SUGGESTION_DAYS, PHASE_SUGGESTION_DAYS_LIMITS } from '@lifting-logbook/types/values';
import { useState } from 'react';
import { Text } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { TextField } from '../TextField';

const { MIN, MAX } = PHASE_SUGGESTION_DAYS_LIMITS;

/**
 * How far ahead of a training phase the Focus page suggests its focus block (#2478), as the web's
 * `PhaseSuggestionDaysForm`. An empty field saves nothing of the lifter's own, so the default applies.
 */
export function SuggestionDaysCard({ initialDays }: { initialDays: number }) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [value, setValue] = useState(String(initialDays));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  async function save() {
    setError(null);
    setSavedAt(null);
    const typed = parseSuggestionDays(value);
    if ('error' in typed) {
      setError(typed.error);
      return;
    }
    setSaving(true);
    try {
      const result = await client.updateUserSettings({ phaseSuggestionDays: typed.days });
      setValue(String(result.phaseSuggestionDays));
      setSavedAt(new Date().toLocaleTimeString());
    } catch (err) {
      // The API's own refusal says what to change; anything else (a dropped connection) gets a plain line
      // rather than a transport error, as the app's other settings cards do (#3271 review).
      setError(
        err instanceof ApiClientError && (err.status === 400 || err.status === 422) ?
          err.message
        : 'Couldn’t save the suggestion lead time. Check your connection and try again.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card testID="phase-suggestion-days">
      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: theme.colorTextHeading }}>
        Focus block suggestions
      </Text>
      <Text style={{ fontSize: 16, color: theme.colorText }}>
        Focus work suggests a focus block for a training phase from this many days before it starts, and while it
        runs. Saving a phase above offers the block at once, whatever this says.
      </Text>
      <TextField
        label="Suggest a phase’s focus block on Focus work this many days before it starts"
        value={value}
        onChangeText={(text) => {
          setValue(text);
          setSavedAt(null);
        }}
        keyboardType="number-pad"
        error={error}
      />
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>
        {MIN} to {MAX} days; {MIN} waits for the phase to start. Leave it empty to use {DEFAULT_PHASE_SUGGESTION_DAYS}.
      </Text>
      <Button label={saving ? 'Saving…' : 'Save lead time'} onPress={save} disabled={saving} />
      {savedAt ?
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 16, color: theme.colorText }}>
          Saved at {savedAt}.
        </Text>
      : null}
    </Card>
  );
}
