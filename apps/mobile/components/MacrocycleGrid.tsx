import type { WeightUnit } from '@lifting-logbook/types';
import {
  computeMacrocycleProgress,
  findCurrentWeek,
  findOpenWeek,
  groupWeeksIntoBlocks,
  hasWeekVolume,
  plannedSetWeight,
  type WeekRow,
  type WorkoutCell,
  withUnderWay,
} from '@lifting-logbook/view-models/dashboard';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { dayPrefix, startShown, workoutDetailHref } from '../lib/dashboard';
import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { noMaxLine } from './NoMaxCard';
import { VolumeSummary } from './VolumeSummary';
import { WorkoutStatusBadge } from './WorkoutStatusBadge';

type Props = {
  macrocycleNum: number;
  weeks: WeekRow[];
  unit: WeightUnit;
  /** Weeks per block; 1 lists the weeks flat. */
  mesocycleWeeks: number;
  /** The Up next card's workout, whose card opens the Workout tab rather than the web. */
  upNextWorkoutNum?: number;
  /** Whether that workout is under way: logged and not ended, as the Up next card says. */
  upNextUnderWay?: boolean;
  onStart: () => void;
};

/**
 * The web dashboard's macrocycle grid on the Today tab (#3195): the macrocycle's progress, then its
 * weeks under their mesocycles, each opening to its workouts' days, statuses and planned sets. The
 * open week is the current one, or the first with a missed workout (#2926). The phone logs only the
 * Workout tab's workout, so only the Up next card's workout offers Start until the tab can open any
 * workout (#3199). Every card's Details opens the workout's detail screen (#3420). An open week
 * ends with its working sets, Planned and Done, per muscle group and per pattern, as on the web
 * (#3198).
 */
export function MacrocycleGrid({ macrocycleNum, weeks, unit, mesocycleWeeks, upNextWorkoutNum, upNextUnderWay = false, onStart }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  // The workout under way isn't done, as its In progress badge says: the count, the current week and
  // the week that opens all treat it as still to do, so its week is the one being logged.
  const shownWeeks = withUnderWay(weeks, upNextUnderWay ? upNextWorkoutNum : undefined);
  // The current week is the Up next card's, the workout to log next, when it is still to do: a
  // workout skipped over in an earlier week doesn't pull the label back there (#3493).
  const upNextWeek = shownWeeks.find((row) =>
    row.workouts.some((w) => w.workoutNum === upNextWorkoutNum && w.status === 'upcoming'),
  )?.week;
  const currentWeek = upNextWeek ?? findCurrentWeek(shownWeeks);
  const openWeek = upNextWeek ?? findOpenWeek(shownWeeks);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const progress = computeMacrocycleProgress(shownWeeks);
  const blocks = groupWeeksIntoBlocks(weeks, mesocycleWeeks);

  const renderWorkout = (cell: WorkoutCell) => {
    const day = dayPrefix(cell);
    const which = `${day}${cell.date}`;
    const upNext = cell.workoutNum === upNextWorkoutNum;
    // The one under way says so, as the Up next card above it does.
    const { status, startLabel } = startShown(cell, upNext && upNextUnderWay);
    return (
      <View
        key={cell.workoutNum}
        testID={`workout-${cell.workoutNum}`}
        style={[styles.workout, cell.status === 'missed' && styles.missed, cell.status === 'skipped' && styles.skipped]}
      >
        <View style={styles.row}>
          <Text style={styles.day}>{which}</Text>
          <WorkoutStatusBadge status={status} />
        </View>
        {upNext ? <Button label={startLabel} accessibilityLabel={`${startLabel}, ${which}`} onPress={onStart} /> : null}
        <Button
          label="Details"
          variant="secondary"
          accessibilityLabel={`Details, ${which}`}
          onPress={() => router.push(workoutDetailHref(macrocycleNum, cell.workoutNum))}
        />
        {cell.lifts.map((lift, i) => (
          <View key={`${lift.name}:${i}`} style={styles.lift}>
            <Text style={styles.liftName}>{lift.name}</Text>
            {lift.noMax && !lift.bodyweight && lift.sets.length > 0 ? (
              <Text style={styles.muted}>{noMaxLine(unit)}</Text>
            ) : null}
            {lift.sets.map((s) => (
              <Text key={s.setLabel} style={styles.set}>
                {s.setLabel}: {plannedSetWeight(s.weight, lift.bodyweight === true, unit)} × {s.reps}
              </Text>
            ))}
          </View>
        ))}
      </View>
    );
  };

  const renderWeek = (row: WeekRow) => {
    const isExpanded = expanded[row.week] ?? row.week === openWeek;
    const current = row.week === currentWeek;
    return (
      <View key={row.week} style={styles.week}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Week ${row.week}${current ? ', current week' : ''}`}
          accessibilityState={{ expanded: isExpanded }}
          onPress={() => setExpanded((prev) => ({ ...prev, [row.week]: !isExpanded }))}
          style={({ pressed }) => [styles.weekToggle, pressed && { backgroundColor: theme.colorSurfaceAlt }]}
        >
          <Text style={styles.weekLabel}>
            Week {row.week}
            {current ? <Text style={styles.current}>  Current week</Text> : null}
          </Text>
          <Text style={styles.toggleIcon}>{isExpanded ? '▲' : '▼'}</Text>
        </Pressable>
        {isExpanded && (
          <View style={styles.workouts}>
            {row.workouts.some((w) => w.status === 'missed') && (
              <Text style={styles.muted}>
                A missed workout doesn’t change your training maxes: only the sets you log do. You can still open it and log it.
              </Text>
            )}
            {row.workouts.map(renderWorkout)}
            {row.volume && hasWeekVolume(row.volume) && (
              <VolumeSummary
                caption={`Week ${row.week} working sets`}
                volume={{
                  muscles: [
                    { label: 'Planned', volume: row.volume.planned.muscles },
                    { label: 'Done', volume: row.volume.done.muscles },
                  ],
                  patterns: [
                    { label: 'Planned', volume: row.volume.planned.patterns },
                    { label: 'Done', volume: row.volume.done.patterns },
                  ],
                }}
              />
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <View testID="macrocycle-grid" style={styles.container}>
      <Text accessibilityRole="header" style={styles.heading}>
        Macrocycle {macrocycleNum}
      </Text>
      {progress.totalWorkouts > 0 && (
        <View style={styles.progress}>
          <Text style={styles.muted}>
            Macrocycle progress: {progress.completedWorkouts} of {progress.totalWorkouts} workouts
          </Text>
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="Macrocycle progress"
            accessibilityValue={{ min: 0, max: progress.totalWorkouts, now: progress.completedWorkouts }}
            style={styles.track}
          >
            <View style={[styles.fill, { width: `${progress.percent}%` }]} />
          </View>
        </View>
      )}
      {blocks
        ? blocks.map(({ block, firstWeek, lastWeek, rows }) => (
            <View key={block} style={styles.block}>
              <Text accessibilityRole="header" style={styles.blockHeading}>
                Mesocycle {block} · Weeks {firstWeek}–{lastWeek}
              </Text>
              {rows.map(renderWeek)}
            </View>
          ))
        : weeks.map(renderWeek)}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    container: { gap: 12 },
    heading: { fontSize: 22, fontWeight: '700', color: theme.colorText },
    progress: { gap: 6 },
    track: { height: 8, borderRadius: 4, backgroundColor: theme.colorSurfaceAlt, overflow: 'hidden' },
    fill: { height: 8, backgroundColor: theme.colorAccent },
    block: { gap: 8 },
    blockHeading: { fontSize: 18, fontWeight: '700', color: theme.colorText, marginTop: 8 },
    week: { borderColor: theme.colorBorderStrong, borderWidth: 1, borderRadius: 8, overflow: 'hidden' },
    weekToggle: {
      minHeight: 48,
      paddingHorizontal: 16,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: theme.colorSurface,
    },
    weekLabel: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    current: { fontSize: 13, fontWeight: '600', color: theme.colorAccentText },
    toggleIcon: { fontSize: 14, color: theme.colorTextMuted },
    workouts: { padding: 12, gap: 12 },
    workout: {
      gap: 8,
      padding: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colorBorder,
      backgroundColor: theme.colorSurface,
    },
    missed: { backgroundColor: theme.colorMissedBg, borderColor: theme.colorMissedBorder },
    skipped: { backgroundColor: theme.colorSurfaceAlt },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    day: { fontSize: 16, fontWeight: '600', color: theme.colorText, flexShrink: 1 },
    lift: { gap: 2 },
    liftName: { fontSize: 15, fontWeight: '600', color: theme.colorText },
    set: { fontSize: 14, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
  });
}
