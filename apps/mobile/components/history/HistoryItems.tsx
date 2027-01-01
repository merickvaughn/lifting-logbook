import { formatWeight } from '@lifting-logbook/core';
import type { MacrocycleSummaryResponse, WeightUnit } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import {
  addedLoadNote,
  complexTag,
  loggedTotalLoad,
  ORIGIN_LABEL,
  STATUS_LABEL,
  STATUS_MARK,
  tmSourceLabel,
  type EnrichedRecord,
  type TmTimelineGroup,
} from '@lifting-logbook/view-models/history';
import type { PhaseTagText } from '@lifting-logbook/view-models/phases';
import { memo, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';

/** "PR", filled with the accent: the word says it, so it isn't told by color alone. Also on a lift's detail (#3522). */
export function PrBadge() {
  const { theme } = useTheme();
  return (
    <Text
      accessibilityLabel="Personal record"
      style={{
        alignSelf: 'flex-start',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
        overflow: 'hidden',
        fontSize: 12,
        fontWeight: '700',
        backgroundColor: theme.colorAccent,
        color: theme.colorOnAccent,
      }}
    >
      PR
    </Text>
  );
}

function Muted({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{children}</Text>;
}

type SetItemProps = {
  record: EnrichedRecord;
  /** The lift's name as listed. */
  liftName: string;
  /** The names of its group's other lifts and its stages, as `setStructureTags` writes them. */
  structureTags: readonly string[];
  phaseTag: PhaseTagText | null;
  unit: WeightUnit;
  /** Opens a non-cycle workout's screen (#3240). */
  onOpenNonCycle: (workoutNum: number) => void;
  /** Opens the set's edit form (#3267); none for a set Lift History can't edit. */
  onEdit?: (id: string) => void;
  /** No Edit can be pressed while another set's save or delete runs. */
  editDisabled?: boolean;
  /** The set's open edit form, shown in its card in place of its Edit button. */
  editor?: ReactNode;
  /** The set was just saved: its card says so, since the list's own note may be scrolled away. */
  saved?: boolean;
};

/**
 * One logged set of Lift History, the web table's row as a card: the lift and its PR badge, the
 * weight × reps, the date with the training max and % of it, where the set was done, its complex,
 * group and stage tags, its notes, and the day's phase tag (#1564). A screen reader hears the set
 * as one item, then a non-cycle set's link to its workout, rather than a swipe per line.
 */
export const LiftHistoryItem = memo(function LiftHistoryItem({
  record: r,
  liftName,
  structureTags,
  phaseTag,
  unit,
  onOpenNonCycle,
  onEdit,
  editDisabled = false,
  editor,
  saved = false,
}: SetItemProps) {
  const { theme } = useTheme();
  const tm = r.tmAtTime !== null ? `TM ${formatWeight(r.tmAtTime, r.tmUnit ?? 'lbs', unit)}` : null;
  const percent = r.tmPercent !== null ? `${r.tmPercent}% of TM` : null;
  const complex = complexTag(r);
  const load = formatWeight(loggedTotalLoad(r), 'lbs', unit);
  const addedLoad = r.loggedBodyWeight !== undefined ? addedLoadNote(r.weight, unit) : null;
  const nonCycle = r.program === NON_CYCLE_PROGRAM;
  const context = nonCycle ? null : `Macrocycle ${r.macrocycleNum}, Workout ${r.workoutNum}`;
  const spoken = [
    liftName,
    r.isPR ? 'personal record' : null,
    `${load} for ${r.reps} ${r.reps === 1 ? 'rep' : 'reps'}`,
    addedLoad,
    r.date,
    tm,
    percent,
    context,
    complex,
    ...structureTags,
    r.notes || null,
    phaseTag?.spoken ?? null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <Card testID={`set-${r.id}`} style={{ marginBottom: 12, gap: 6 }}>
      <View accessible accessibilityLabel={spoken} style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: theme.colorTextHeading }}>{liftName}</Text>
          {r.isPR ? <PrBadge /> : null}
        </View>
        <Text style={{ fontSize: 16, color: theme.colorText }}>
          {load} × {r.reps}
        </Text>
        {/* A bodyweight lift's set shows its total; the load added to body weight is its note (#2976). */}
        {addedLoad ? <Muted>{addedLoad}</Muted> : null}
        <Muted>{[r.date, tm, percent].filter(Boolean).join(' · ')}</Muted>
        {context ? <Muted>{context}</Muted> : null}
        {complex ? <Muted>{complex}</Muted> : null}
        {structureTags.map((tag) => (
          <Muted key={tag}>{tag}</Muted>
        ))}
        {r.notes ? <Text style={{ fontSize: 14, color: theme.colorText }}>{r.notes}</Text> : null}
        {phaseTag ? <Text style={{ fontSize: 12, color: theme.colorTextMuted }}>{phaseTag.text}</Text> : null}
      </View>
      {nonCycle ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Non-cycle workout ${r.workoutNum}`}
          onPress={() => onOpenNonCycle(r.workoutNum)}
          style={{ minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' }}
        >
          <Text style={{ fontSize: 14, color: theme.colorAccentText, textDecorationLine: 'underline' }}>
            Non-cycle workout {r.workoutNum}
          </Text>
        </Pressable>
      ) : null}
      {saved ? <Text style={{ fontSize: 14, color: theme.colorText }}>Saved.</Text> : null}
      {editor ??
        (onEdit ? (
          <Button
            label="Edit"
            variant="secondary"
            accessibilityLabel={`Edit ${liftName} set of ${r.date}`}
            disabled={editDisabled}
            onPress={() => onEdit(r.id)}
          />
        ) : null)}
    </Card>
  );
});

/** One lift's training-max entries, newest first: date, weight, source and a PR badge. */
export const TmTimelineItem = memo(function TmTimelineItem({ group, unit }: { group: TmTimelineGroup; unit: WeightUnit }) {
  const { theme } = useTheme();
  return (
    <Card style={{ marginBottom: 12, gap: 0 }}>
      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: theme.colorTextHeading, marginBottom: 4 }}>
        {group.lift}
      </Text>
      {group.entries.map((e, i) => (
        <View
          key={e.id}
          accessible
          accessibilityLabel={[e.date, formatWeight(e.weight, e.unit, unit), tmSourceLabel(e.source), e.isPR ? 'personal record' : null]
            .filter(Boolean)
            .join(', ')}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: 44,
            borderTopWidth: i === 0 ? 0 : 1,
            borderColor: theme.colorBorder,
          }}
        >
          <Text style={{ width: 96, fontSize: 14, color: theme.colorTextMuted }}>{e.date}</Text>
          <Text style={{ flex: 1, fontSize: 16, fontWeight: '600', color: theme.colorText }}>
            {formatWeight(e.weight, e.unit, unit)}
          </Text>
          <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{tmSourceLabel(e.source)}</Text>
          {e.isPR ? <PrBadge /> : null}
        </View>
      ))}
    </Card>
  );
});

/**
 * One macrocycle: its number, whether it's current, its dates, status with its mark, and source,
 * then the Undo of the import that touched it, if any (#3267).
 */
export const MacrocycleItem = memo(function MacrocycleItem({
  macrocycle: m,
  children,
}: {
  macrocycle: MacrocycleSummaryResponse;
  children?: ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <Card style={{ marginBottom: 12, gap: 4 }}>
      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: theme.colorTextHeading }}>
        Macrocycle {m.macrocycleNum}
        {m.current ? ' (current)' : ''}
      </Text>
      <Text style={{ fontSize: 16, color: theme.colorText }}>
        {m.startDate} to {m.endDate ?? '—'}
      </Text>
      <Text style={{ fontSize: 14, color: theme.colorText }}>
        <Text importantForAccessibility="no">{STATUS_MARK[m.status]} </Text>
        {STATUS_LABEL[m.status]}
      </Text>
      <Muted>{ORIGIN_LABEL[m.origin]}</Muted>
      {children}
    </Card>
  );
});
