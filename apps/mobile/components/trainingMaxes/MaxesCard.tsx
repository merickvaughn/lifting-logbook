import { formatWeight } from '@lifting-logbook/core';
import type { TrainingMaxResponse, WeightUnit } from '@lifting-logbook/types';
import {
  applySavedMaxes,
  checkMaxRows,
  initialMaxRows,
  maxesToSave,
  maxRowNames,
  type CustomLiftName,
  type MaxRow,
} from '@lifting-logbook/view-models/trainingMaxes';
import { useState } from 'react';
import { Keyboard, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { openWeb } from '../../lib/openWeb';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { TextField } from '../TextField';
import { SectionHeading } from './SectionHeading';

type Props = {
  program: string;
  maxes: TrainingMaxResponse[];
  customLifts: CustomLiftName[];
  /**
   * Display only: a conversion hint beside a max in another unit. The field and what Save sends
   * stay in the max's stored unit (docs/standards/training-max-precision.md).
   */
  unit: WeightUnit;
  /**
   * The last re-read failed, so `maxes` may be out of date (after an undo, the values from before
   * it). Save stays off until a read succeeds, so it can't write stale values back (#1405).
   */
  stale: boolean;
};

/**
 * The active program's training maxes, each editable, saved together (#3163), as the web's
 * Training Maxes table. A max set up under "Lifts without a training max" adds its row on the next
 * read, and the other rows keep what was typed.
 */
export function MaxesCard({ program, maxes, customLifts, unit, stale }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const lifts = maxes.map((m) => m.lift);
  const [rows, setRows] = useState<Record<string, MaxRow>>(() => initialMaxRows(lifts, maxes));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const newLifts = lifts.filter((lift) => !Object.hasOwn(rows, lift));
  if (newLifts.length > 0) {
    setRows((prev) => ({ ...initialMaxRows(newLifts, maxes), ...prev }));
    return null;
  }
  const names = maxRowNames(lifts, customLifts);

  function change(lift: string, value: string) {
    setSaved(false);
    setRows((prev) => ({ ...prev, [lift]: { ...prev[lift], value, error: null } }));
  }

  async function save() {
    // The keyboard covers Save and the line that reports the result (usability run 2).
    Keyboard.dismiss();
    const checked = checkMaxRows(lifts, rows);
    if (!checked.valid) {
      setRows(checked.rows);
      return;
    }
    const changed = maxesToSave(lifts, rows);
    if (changed.length === 0) return;
    setSaveError(null);
    setSaved(false);
    setSaving(true);
    try {
      const updated = await client.updateTrainingMaxes(program, { maxes: changed });
      setRows((prev) => applySavedMaxes(lifts, prev, updated));
      setSaved(true);
    } catch {
      setSaveError('Save failed. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card testID="maxes-card">
      <SectionHeading>Training Maxes</SectionHeading>
      {lifts.length === 0 ? (
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 16, color: theme.colorText }}>No training maxes yet for this program.</Text>
          {/* The app can't set a first max (#3163 usability test): starting a macrocycle does, on the web. */}
          <Text style={{ fontSize: 16, color: theme.colorTextMuted }}>
            Your maxes are set when you start a macrocycle. You can do that on the web for now.
          </Text>
          <Button
            label="Start a macrocycle on the web"
            variant="secondary"
            opensBrowser
            onPress={() => openWeb('/macrocycle')}
          />
        </View>
      ) : (
        lifts.map((lift) => {
          const row = rows[lift];
          const name = names[lift];
          const hint =
            unit !== row.unit && row.value !== '' && !isNaN(Number(row.value))
              ? `≈ ${formatWeight(Number(row.value), row.unit, unit)}`
              : null;
          return (
            <View key={lift} style={{ gap: 4 }}>
              <TextField
                label={`${name} (${row.unit})`}
                value={row.value}
                // A comma-decimal keypad types "102,5"; the shared checks read a point.
                onChangeText={(text) => change(lift, text.replace(',', '.'))}
                keyboardType="decimal-pad"
                placeholder="—"
                error={row.error}
              />
              <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>
                {row.dateUpdated ? `Last updated ${row.dateUpdated}` : 'Not set yet'}
                {hint ? ` · ${hint}` : ''}
              </Text>
            </View>
          );
        })
      )}
      {saveError ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
          {saveError}
        </Text>
      ) : null}
      <View accessibilityLiveRegion="polite">
        {saved ? <Text style={{ fontSize: 14, color: theme.colorText }}>Training maxes saved.</Text> : null}
      </View>
      {lifts.length > 0 ? <Button label={saving ? 'Saving…' : 'Save'} onPress={save} disabled={saving || stale} /> : null}
    </Card>
  );
}
