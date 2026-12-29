import { ESTIMATE_FLOOR_INCREMENT, formatWeight } from '@lifting-logbook/core';
import type { WeightUnit } from '@lifting-logbook/types';
import { REP_MAX_ROUNDING_OPTIONS, repMaxResult } from '@lifting-logbook/view-models/trainingMaxes';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../theme';
import { Card } from './Card';
import { SegmentedControl } from './SegmentedControl';
import { TextField } from './TextField';
import { SectionHeading } from './trainingMaxes/SectionHeading';

type Rounding = `${(typeof REP_MAX_ROUNDING_OPTIONS)[number]}`;

/**
 * The web's rep-max calculator as a card (#3163): from one set's weight and reps, the estimated
 * one-rep max and each rep count's weight, rounded down. It only calculates; nothing is saved.
 * Weights are in the lifter's unit, with no conversion.
 */
export function RepMaxCard({ unit }: { unit: WeightUnit }) {
  const { theme } = useTheme();
  const [weight, setWeight] = useState('');
  const [reps, setReps] = useState('');
  const [rounding, setRounding] = useState<Rounding>(String(ESTIMATE_FLOOR_INCREMENT) as Rounding);
  const increment = Number(rounding);
  const display = (value: number) => formatWeight(value, unit, unit);
  const { weightError, repsError, oneRepMax, rows } = repMaxResult(weight.trim(), reps.trim(), increment, unit);

  return (
    <Card testID="rep-max-card">
      <SectionHeading>Rep max calculator</SectionHeading>
      <TextField label={`Weight (${unit})`} value={weight} onChangeText={(text) => setWeight(text.replace(',', '.'))} keyboardType="decimal-pad" error={weightError} />
      <TextField label="Reps" value={reps} onChangeText={setReps} keyboardType="number-pad" error={repsError} />
      {/* Shown for sighted readers; the control announces the same label itself. */}
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}
      >
        Round down to
      </Text>
      <SegmentedControl
        label="Round down to"
        options={REP_MAX_ROUNDING_OPTIONS.map((o) => ({ value: String(o) as Rounding, label: display(o) }))}
        value={rounding}
        onChange={setRounding}
      />
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>
        Estimates round down to the nearest {display(increment)}, never up, so no weight here is more than your set
        supports. Match your smallest plate jump.
      </Text>
      <View accessibilityLiveRegion="polite">
        {oneRepMax > 0 ? (
          <Text style={{ fontSize: 16, color: theme.colorText }}>
            Estimated one-rep max <Text style={{ fontWeight: '700' }}>{display(oneRepMax)}</Text>
          </Text>
        ) : null}
      </View>
      {oneRepMax > 0 ? (
        <View accessibilityLabel="Estimated weight for each rep count">
          {rows.map(({ reps: count, weight: estimate }) => (
            <View
              key={count}
              accessible
              accessibilityLabel={`${count} ${count === 1 ? 'rep' : 'reps'}: ${estimate > 0 ? display(estimate) : 'none'}`}
              style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderColor: theme.colorBorder }}
            >
              <Text style={{ fontSize: 16, color: theme.colorText }}>{count} × </Text>
              <Text style={{ fontSize: 16, color: theme.colorText }}>{estimate > 0 ? display(estimate) : '—'}</Text>
            </View>
          ))}
        </View>
      ) : !weightError && !repsError ? (
        <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>Enter a weight and reps from one set.</Text>
      ) : null}
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>Estimates use the Brzycki formula. Nothing here is saved.</Text>
    </Card>
  );
}
