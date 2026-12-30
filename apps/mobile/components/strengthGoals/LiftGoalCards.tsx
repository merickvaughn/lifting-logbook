import { formatWeight } from '@lifting-logbook/core';
import type { BodyWeightResponse, StrengthGoalResponse, TrainingMaxResponse, WeightUnit } from '@lifting-logbook/types';
import {
  afterRemoval,
  computeProgress,
  findGoal,
  goalDraftOf,
  goalHints,
  goalToSave,
  cardsOfGoal,
  withSavedGoal,
  type GoalDraft,
} from '@lifting-logbook/view-models/strengthGoals';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { SegmentedControl } from '../SegmentedControl';
import { TextField } from '../TextField';
import { SectionHeading } from '../trainingMaxes/SectionHeading';

type CardState = GoalDraft & { saving: boolean; error: string | null; note: string };

type Props = {
  program: string;
  maxes: TrainingMaxResponse[];
  /** The lifter's unit: a new goal starts in it, and each max is shown in it. */
  unit: WeightUnit;
  bodyWeight: Pick<BodyWeightResponse, 'weight' | 'unit'> | null;
  /** The goals stored now. */
  goals: StrengthGoalResponse[];
  /** Changes the stored goals and returns them, so a handler resuming after a save builds on the latest. */
  updateGoals: (update: (prev: StrengthGoalResponse[]) => StrengthGoalResponse[]) => StrengthGoalResponse[];
  nameOf: (lift: string) => string;
  /** While Other Goals removes a goal, Save and Remove wait: its removal can change what a card reaches. */
  locked: boolean;
  /** Told whether any card is saving or removing, so Other Goals can wait the same way. */
  onBusyChange: (busy: boolean) => void;
};

const GOAL_TYPES = [
  { value: 'relative', label: 'Relative (× BW)' },
  { value: 'absolute', label: 'Absolute' },
] as const;
const UNITS = [
  { value: 'lbs', label: 'lbs' },
  { value: 'kg', label: 'kg' },
] as const;

/**
 * A card per lift with a training max (#3165), as the web's Lift Goals: the goal type, its ratio
 * or target and unit, the hint from the latest body weight, the progress toward a saved goal, and
 * Save and Remove. A goal saves and removes under the lift spelling it is stored by (#1135), and
 * every card reaching that goal changes with it.
 */
export function LiftGoalCards({ program, maxes, unit, bodyWeight, goals, updateGoals, nameOf, locked, onBusyChange }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const lifts = maxes.map((m) => m.lift);
  const goalFor = findGoal(goals);
  const [cards, setCards] = useState<Record<string, CardState>>(() =>
    Object.fromEntries(
      lifts.map((lift) => [lift, { ...goalDraftOf(goalFor(lift), unit), saving: false, error: null, note: '' }]),
    ),
  );

  const busy = Object.values(cards).some((c) => c.saving);
  useEffect(() => onBusyChange(busy), [busy, onBusyChange]);

  function update(lift: string, patch: Partial<CardState>) {
    setCards((prev) => {
      const card = prev[lift];
      return card ? { ...prev, [lift]: { ...card, note: '', ...patch } } : prev;
    });
  }

  function updateAll(of: readonly string[], patchFor: (lift: string) => Partial<CardState>) {
    setCards((prev) => {
      const next = { ...prev };
      for (const lift of of) {
        const card = prev[lift];
        if (card) next[lift] = { ...card, ...patchFor(lift) };
      }
      return next;
    });
  }

  async function save(lift: string) {
    // The keyboard covers Save and the line that reports the result (usability run 2).
    Keyboard.dismiss();
    const card = cards[lift];
    if (!card) return;
    const checked = goalToSave(card);
    if ('error' in checked) {
      update(lift, { error: checked.error });
      return;
    }
    const goalLift = goalFor(lift)?.lift ?? lift;
    const reaching = cardsOfGoal(goalLift, lifts, goals);
    updateAll(reaching, () => ({ saving: true }));
    update(lift, { error: null });
    try {
      await client.upsertStrengthGoal(program, goalLift, checked.body);
      const { goalType, target, unit: goalUnit, ratio } = card;
      const saved = updateGoals((prev) =>
        withSavedGoal(prev, { ...checked.body, lift: goalLift, updatedAt: new Date().toISOString() }),
      );
      // Work out the reaching cards again: a removal that landed during the save can have moved
      // another card onto this goal, and it must show the saved values too, or saving it would
      // write the old ones back.
      const reachingNow = cardsOfGoal(goalLift, lifts, saved);
      updateAll(reachingNow, () => ({ goalType, target, unit: goalUnit, ratio, saving: false }));
      update(lift, { note: 'Goal saved.' });
    } catch {
      update(lift, { error: 'Save failed' });
    } finally {
      updateAll(reaching, () => ({ saving: false }));
    }
  }

  async function remove(lift: string) {
    const goalLift = goalFor(lift)?.lift ?? lift;
    const reaching = cardsOfGoal(goalLift, lifts, goals);
    updateAll(reaching, () => ({ saving: true }));
    update(lift, { error: null });
    try {
      await client.deleteStrengthGoal(program, goalLift);
      // A card can then reach another goal for its lift, which is what a reload would show.
      const remaining = updateGoals((prev) => prev.filter((g) => g.lift !== goalLift));
      updateAll(reaching, afterRemoval(remaining));
      update(lift, { note: 'Goal removed.' });
    } catch {
      update(lift, { error: 'Delete failed' });
    } finally {
      updateAll(reaching, () => ({ saving: false }));
    }
  }

  return (
    <View style={{ gap: 12 }}>
      <SectionHeading>Lift Goals</SectionHeading>
      {maxes.length === 0 ? (
        <>
          <Text style={{ fontSize: 16, color: theme.colorText }}>No training maxes yet for this program.</Text>
          {/* A goal is set per lift with a max, so say where maxes come from (#3165 usability test). */}
          <Text style={{ fontSize: 16, color: theme.colorTextMuted }}>A lift needs a training max before it can have a goal.</Text>
          <Button label="Go to Training Maxes" variant="secondary" onPress={() => router.push('/settings/training-maxes')} />
        </>
      ) : null}
      {maxes.map((m) => {
        const card = cards[m.lift];
        if (!card) return null;
        const name = nameOf(m.lift);
        const hasGoal = goalFor(m.lift) !== undefined;
        const progress =
          bodyWeight !== null && bodyWeight.weight > 0
            ? computeProgress({
                tmWeight: m.weight,
                tmUnit: m.unit,
                bw: bodyWeight.weight,
                bwUnit: bodyWeight.unit,
                goalType: card.goalType,
                target: card.target,
                targetUnit: card.unit,
                ratio: card.ratio,
              })
            : null;
        const { computedTarget, bwPercent } = goalHints(card, bodyWeight);
        const hint =
          computedTarget !== null ? `= ${computedTarget} ${card.unit}` : bwPercent !== null ? `= ${bwPercent}% of body weight` : null;
        return (
          <Card key={m.lift} testID={`goal-card-${m.lift}`}>
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: theme.colorText }}>{name}</Text>
              <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>Current max: {formatWeight(m.weight, m.unit, unit)}</Text>
            </View>
            <SegmentedControl
              label={`Goal type for ${name}`}
              options={GOAL_TYPES}
              value={card.goalType}
              onChange={(goalType) => update(m.lift, { goalType })}
            />
            {card.goalType === 'relative' ? (
              <TextField
                label={`Body weight ratio for ${name}`}
                value={card.ratio}
                // A comma-decimal keypad types "1,75"; the shared checks read a point.
                onChangeText={(text) => update(m.lift, { ratio: text.replace(',', '.') })}
                keyboardType="decimal-pad"
                placeholder="BW ratio (e.g. 1.75)"
              />
            ) : (
              <TextField
                label={`Target weight for ${name}`}
                value={card.target}
                onChangeText={(text) => update(m.lift, { target: text.replace(',', '.') })}
                keyboardType="decimal-pad"
                placeholder="Target weight"
              />
            )}
            <SegmentedControl
              label={`Unit for ${name}`}
              options={UNITS}
              value={card.unit}
              onChange={(goalUnit) => update(m.lift, { unit: goalUnit })}
            />
            {hint !== null ? <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{hint}</Text> : null}
            {progress !== null && hasGoal ? (
              <View style={{ gap: 4 }}>
                <View
                  importantForAccessibility="no-hide-descendants"
                  style={{ height: 8, borderRadius: 4, backgroundColor: theme.colorSurfaceAlt, overflow: 'hidden' }}
                >
                  <View style={{ height: 8, width: `${Math.min(progress * 100, 100)}%`, backgroundColor: theme.colorAccent }} />
                </View>
                <Text style={{ fontSize: 14, color: theme.colorText }}>
                  {Math.round(progress * 100)}% of goal
                  {card.goalType === 'relative' && card.ratio ? ` (${card.ratio}× BW)` : ''}
                </Text>
              </View>
            ) : null}
            <Button
              label={card.saving ? 'Saving…' : 'Save'}
              accessibilityLabel={`Save goal for ${name}`}
              onPress={() => save(m.lift)}
              disabled={card.saving || locked}
            />
            {hasGoal ? (
              <Button
                label="Remove"
                variant="secondary"
                accessibilityLabel={`Remove goal for ${name}`}
                onPress={() => remove(m.lift)}
                disabled={card.saving || locked}
              />
            ) : null}
            {card.error ? (
              <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
                {card.error}
              </Text>
            ) : null}
            <View accessibilityLiveRegion="polite">
              {card.note ? <Text style={{ fontSize: 14, color: theme.colorText }}>{card.note}</Text> : null}
            </View>
          </Card>
        );
      })}
    </View>
  );
}
