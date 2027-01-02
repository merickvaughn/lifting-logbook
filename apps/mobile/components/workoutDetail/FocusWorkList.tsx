import { rangeLabel } from '@lifting-logbook/core';
import type { FocusDayPlanResponse, FocusPlanGroupResponse, WeightUnit } from '@lifting-logbook/types';
import type { WorkoutLiftDetail } from '@lifting-logbook/view-models';
import {
  FOCUS_PLACEMENT_HEADING,
  FOCUS_PLACEMENT_LABELS,
  FOCUS_SELECTION_LABEL,
  deloadGroupNote,
  focusLiftText,
  focusRowIds,
  groupOverlapNote,
  interleavedOrder,
  plannedRowGroups,
  plannedRowIds,
  plannedSeconds,
  skipReason,
  toMinutes,
  workoutOrder,
} from '@lifting-logbook/view-models/focusWorkout';
import { useMemo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { openWeb } from '../../lib/openWeb';
import { useTheme, type Theme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';

type Props = {
  plan: FocusDayPlanResponse;
  week: number;
  unit: WeightUnit;
  liftDetails: readonly WorkoutLiftDetail[];
  liftName: (lift: string) => string;
  macrocycleNum: number;
  workoutNum: number;
  /** A planned lift's card, by its place in `liftDetails`. */
  plannedLift: (liftIndex: number) => ReactNode;
};

type FocusRow = { id: string; group: FocusPlanGroupResponse; index: number };

/**
 * The day's focus work on the phone's workout detail screen (#3438), listed as the web's
 * `FocusWorkout` lists it (#1058): the summary against the daily focus guide, then the planned lifts
 * and focus work in the day's placement, before, after or mixed in, with each focus block's notes
 * and each focus lift's sets, hint and notes. The day's choices (which lifts, trims, placement and
 * order) are changed on the web's detail page, which this links to.
 */
export function FocusWorkList({ plan, week, unit, liftDetails, liftName, macrocycleNum, workoutNum, plannedLift }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { budget, groups, dayState } = plan;

  const allPlannedSets = liftDetails.flatMap((d) => d.plannedSets);
  const plannedSec = plannedSeconds(allPlannedSets);
  // The same rule core's planFocusDay uses for `over`, as the web colors it.
  const overSets = plan.sets > budget.sets;
  const overMinutes = plan.seconds / 60 > budget.minutes;
  // A focus lift the day's order leaves out is already on today's list, and runs there.
  const inOrder = new Set(workoutOrder(liftDetails, groups, dayState).map((entry) => entry.id));
  const rowsByGroup = new Map(
    groups.map((group) => {
      const ids = focusRowIds(group.block.id, group.items.map((item) => item.lift));
      return [group.block.id, group.items.map((_, index): FocusRow => ({ id: ids[index] ?? '', group, index }))] as const;
    }),
  );

  const focusLift = (row: FocusRow, withArea: boolean) => {
    const item = row.group.items[row.index];
    if (!item) return null;
    const text = focusLiftText(row.group, item, unit, liftName, inOrder.has(row.id));
    const specs = text.setSpecs ?? Array.from({ length: item.sets }, () => text.perSet);
    const name = liftName(item.lift);
    return (
      <Card key={row.id} testID={`focus-lift-${row.id}`} style={styles.lift}>
        <Text accessibilityRole="header" style={styles.liftName}>
          {name}
        </Text>
        {withArea ? <Text style={styles.muted}>{row.group.block.area}</Text> : null}
        <Text style={styles.muted}>{text.summary}</Text>
        <View style={styles.group}>
          <Text style={styles.groupLabel}>{text.groupLabel}</Text>
          {specs.map((spec, i) => (
            <View key={i} accessible accessibilityLabel={`Set ${i + 1}, ${spec}`} style={styles.setRow}>
              <Text style={styles.setLabel}>Set {i + 1}</Text>
              <Text style={styles.body}>{spec}</Text>
            </View>
          ))}
        </View>
        <Text style={styles.muted}>{text.hint}</Text>
        {text.note ? <Text style={styles.body}>{text.note}</Text> : null}
      </Card>
    );
  };

  const groupHead = (group: FocusPlanGroupResponse, rank: number) => {
    const { block } = group;
    const overlap = groupOverlapNote(group, liftName);
    const deload = deloadGroupNote(group);
    return (
      <View testID={`focus-group-${block.id}`} style={styles.groupHead}>
        <Text accessibilityRole="header" style={styles.subheading}>
          {block.area}
        </Text>
        <Text style={styles.muted}>
          {rangeLabel(block)} · priority {rank}
        </Text>
        <Text style={styles.body}>How lifts are chosen today: {FOCUS_SELECTION_LABEL[group.mode]}</Text>
        {overlap ? <Text style={styles.body}>{overlap}</Text> : null}
        {deload ? <Text style={styles.body}>{deload}</Text> : null}
        {group.skipped.map((skip, i) => (
          <Text key={`s:${i}`} style={styles.muted}>
            <Text style={styles.struck}>{liftName(skip.lift)}</Text> skipped: {skipReason(skip, block.area, liftName)}
          </Text>
        ))}
        {group.trimmed.map((lift, i) => (
          <Text key={`t:${i}`} style={styles.muted}>
            <Text style={styles.struck}>{liftName(lift)}</Text> trimmed for today
          </Text>
        ))}
      </View>
    );
  };

  const moduleHead = (title: string, sub: string, meta: string) => (
    <View style={styles.moduleHead}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      <Text style={styles.muted}>{sub}</Text>
      <Text style={styles.body}>{meta}</Text>
    </View>
  );

  const planned = (
    <View key="planned" testID="planned-module" style={styles.module}>
      {moduleHead('Planned', `Week ${week}`, `${allPlannedSets.length} sets · ${toMinutes(plannedSec)} min`)}
      {liftDetails.map((_, i) => plannedLift(i))}
    </View>
  );

  const focus = (
    <View key="focus" testID="focus-module" style={styles.module}>
      {moduleHead('Focus work', 'Independent of the program · own timer per focus block', `${plan.sets} sets · ${toMinutes(plan.seconds)} min`)}
      {groups.map((group, index) => (
        <View key={group.block.id} style={styles.module}>
          {groupHead(group, index + 1)}
          {(rowsByGroup.get(group.block.id) ?? []).map((row) => focusLift(row, false))}
        </View>
      ))}
    </View>
  );

  const interleaved = () => {
    const plannedIds = plannedRowIds(liftDetails.map((d) => d.lift));
    const focusRows = groups.flatMap((group) => rowsByGroup.get(group.block.id) ?? []);
    const byId = new Map<string, () => ReactNode>([
      ...plannedIds.map((id, i) => [id, () => plannedLift(i)] as const),
      ...focusRows.map((row) => [row.id, () => focusLift(row, true)] as const),
    ]);
    const order = interleavedOrder(
      plannedIds,
      focusRows.map((row) => row.id),
      dayState.order,
      plannedRowGroups(liftDetails),
    );
    return (
      <>
        <View key="order" testID="order-module" style={styles.module}>
          {moduleHead('Today’s order', 'Planned and focus lifts mixed.', `${allPlannedSets.length + plan.sets} sets`)}
          {order.map((id) => byId.get(id)?.() ?? null)}
        </View>
        <View key="controls" style={styles.module}>
          <Text accessibilityRole="header" style={styles.heading}>
            Focus blocks today
          </Text>
          {groups.map((group, index) => (
            <View key={group.block.id}>{groupHead(group, index + 1)}</View>
          ))}
        </View>
      </>
    );
  };

  return (
    <View testID="focus-work" style={styles.container}>
      <Card testID="workout-summary" style={styles.summary}>
        <Text accessibilityRole="header" style={styles.subheading}>
          Workout Summary
        </Text>
        <Text style={styles.body}>Planned: {allPlannedSets.length} sets</Text>
        <Text style={overSets ? styles.warn : styles.body}>
          Focus: {plan.sets} sets / {budget.sets} guide
        </Text>
        <Text style={styles.body}>Estimated time: {toMinutes(plannedSec + plan.seconds)} min</Text>
        <Text style={overMinutes ? styles.warn : styles.body}>
          Focus time: {toMinutes(plan.seconds)} min / {budget.minutes} guide
        </Text>
        {plan.over ? <Text style={styles.warn}>Over your daily focus guide.</Text> : null}
        {/* The web shows this as its placement control, which the phone leaves to the web (#3587). */}
        <Text style={styles.body}>
          {FOCUS_PLACEMENT_HEADING}: {FOCUS_PLACEMENT_LABELS.find(([p]) => p === dayState.placement)?.[1]}
        </Text>
      </Card>
      {dayState.placement === 'interleave' ? interleaved() : dayState.placement === 'before' ? [focus, planned] : [planned, focus]}
      <Text style={styles.muted}>
        Today’s focus choices, which lifts run, trims and where focus work goes, are changed on the web.
      </Text>
      <Button
        label="Change focus work on the web"
        variant="secondary"
        opensBrowser
        onPress={() => openWeb(`/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail`)}
      />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    container: { gap: 16 },
    module: { gap: 12 },
    moduleHead: { gap: 2 },
    groupHead: { gap: 4 },
    heading: { fontSize: 18, fontWeight: '700', color: theme.colorTextHeading },
    subheading: { fontSize: 17, fontWeight: '700', color: theme.colorTextHeading },
    body: { fontSize: 15, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    warn: { fontSize: 15, fontWeight: '600', color: theme.colorWarnText },
    struck: { textDecorationLine: 'line-through' },
    summary: { gap: 4 },
    lift: { gap: 6 },
    liftName: { fontSize: 17, fontWeight: '700', color: theme.colorTextHeading },
    group: { gap: 4, marginTop: 4 },
    groupLabel: { fontSize: 13, fontWeight: '600', color: theme.colorTextMuted, textTransform: 'uppercase' },
    setRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 28 },
    setLabel: { fontSize: 14, fontWeight: '600', color: theme.colorText, minWidth: 64 },
  });
}
