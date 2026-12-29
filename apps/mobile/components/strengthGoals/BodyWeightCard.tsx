import { convertWeight, formatWeight, localToday, roundToDisplay } from '@lifting-logbook/core';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { bodyWeightToSave } from '@lifting-logbook/view-models/strengthGoals';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { TextField } from '../TextField';
import { SectionHeading } from '../trainingMaxes/SectionHeading';

type Props = {
  /** The lifter's unit: a new weight is recorded in it, and the latest is shown in it. */
  unit: WeightUnit;
  /** The latest body weight, or `null` when none is recorded. */
  bodyWeight: BodyWeightResponse | null;
  /** Told the weight just recorded, so the goals' progress uses it. */
  onRecorded: (bodyWeight: BodyWeightResponse) => void;
};

/**
 * The latest body weight, with **Record new weight** opening a field in the card, as on the web
 * (#3165). The weight is saved for the phone's date, as the weigh-in form does.
 */
export function BodyWeightCard({ unit, bodyWeight, onRecorded }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open() {
    setEditing(true);
    setError(null);
    setInput(bodyWeight !== null ? String(roundToDisplay(convertWeight(bodyWeight.weight, bodyWeight.unit, unit))) : '');
  }

  async function save() {
    const checked = bodyWeightToSave(input);
    if ('error' in checked) {
      setError(checked.error);
      return;
    }
    const { weight } = checked;
    setSaving(true);
    setError(null);
    try {
      const date = localToday();
      await client.recordBodyWeight({ date, weight, unit });
      onRecorded({ date, weight, unit });
      setEditing(false);
    } catch {
      setError('Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card testID="body-weight-card">
      <SectionHeading>Body Weight</SectionHeading>
      {editing ? (
        <>
          <TextField
            label={`Body weight (${unit})`}
            value={input}
            // A comma-decimal keypad types "81,5"; the check reads a point.
            onChangeText={(text) => {
              setInput(text.replace(',', '.'));
              setError(null);
            }}
            keyboardType="decimal-pad"
            error={error}
            autoFocus
            // The field opens on the latest weight; typing replaces it rather than adding to it
            // (#3165 usability test: 180 became 1800).
            selectTextOnFocus
          />
          {bodyWeight?.date === localToday() ? (
            <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>
              You recorded a weight today. Saving replaces it.
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Button
                label={saving ? 'Saving…' : 'Save'}
                accessibilityLabel={saving ? 'Saving body weight' : 'Save body weight'}
                onPress={save}
                disabled={saving}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Cancel" variant="secondary" onPress={() => setEditing(false)} disabled={saving} />
            </View>
          </View>
        </>
      ) : (
        <>
          <Text style={{ fontSize: 20, fontWeight: '700', color: theme.colorText }}>
            {bodyWeight !== null
              ? `${formatWeight(bodyWeight.weight, bodyWeight.unit, unit)} on ${bodyWeight.date}`
              : 'No weight recorded'}
          </Text>
          <Button label="Record new weight" variant="secondary" onPress={open} />
        </>
      )}
    </Card>
  );
}
