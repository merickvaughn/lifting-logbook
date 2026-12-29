import type { StrengthGoalResponse, WeightUnit } from '@lifting-logbook/types';
import { goalText } from '@lifting-logbook/view-models/strengthGoals';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { SectionHeading } from '../trainingMaxes/SectionHeading';

type Props = {
  program: string;
  /** The goals no lift card reaches. */
  goals: StrengthGoalResponse[];
  unit: WeightUnit;
  nameOf: (lift: string) => string;
  /** Told the lift a goal was stored under, once it's removed. */
  onRemoved: (goalLift: string) => void;
  /** While a card saves or removes, Remove waits: removing here can change what that card reaches. */
  locked: boolean;
  /** Told whether a removal here is running, so the cards can wait the same way. */
  onBusyChange: (busy: boolean) => void;
};

/**
 * The goals no card above reaches, each with Remove, as the web's Other Goals (#1179, #3165): its
 * lift has no training max, or the card reads a goal stored under another spelling of the lift.
 */
export function OtherGoalsCard({ program, goals, unit, nameOf, onRemoved, locked, onBusyChange }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [listed, setListed] = useState<Record<string, { removing: boolean; error: string | null }>>({});
  const busy = Object.values(listed).some((s) => s.removing);
  useEffect(() => onBusyChange(busy), [busy, onBusyChange]);

  async function remove(goalLift: string) {
    setListed((prev) => ({ ...prev, [goalLift]: { removing: true, error: null } }));
    try {
      await client.deleteStrengthGoal(program, goalLift);
      onRemoved(goalLift);
      setListed((prev) => ({ ...prev, [goalLift]: { removing: false, error: null } }));
    } catch {
      setListed((prev) => ({ ...prev, [goalLift]: { removing: false, error: 'Remove failed' } }));
    }
  }

  return (
    <Card testID="other-goals-card">
      <SectionHeading>Other Goals</SectionHeading>
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>
        These goals have no card above, so their progress isn’t shown. Either the lift has no training max yet, or its
        card shows a goal stored under another spelling of the lift.
      </Text>
      {goals.map((g) => {
        const name = nameOf(g.lift);
        const state = listed[g.lift];
        return (
          <View key={g.lift} style={{ gap: 8 }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: theme.colorText }}>{name}</Text>
            <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>Goal: {goalText(g, unit)}</Text>
            <Button
              label={state?.removing ? 'Removing…' : 'Remove'}
              variant="secondary"
              accessibilityLabel={`Remove goal for ${name}`}
              onPress={() => remove(g.lift)}
              disabled={(state?.removing ?? false) || locked}
            />
            {state?.error ? (
              <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
                {state.error}
              </Text>
            ) : null}
          </View>
        );
      })}
    </Card>
  );
}
