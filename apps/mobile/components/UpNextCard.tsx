import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { UpNext } from '../lib/dashboard';
import { openWeb } from '../lib/openWeb';
import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';
import { WorkoutStatusBadge } from './WorkoutStatusBadge';

type Props = {
  macrocycleNum: number;
  upNext: UpNext;
  /** The lifter's calendar day, so the card says when the workout is today's (#3057). */
  today: string;
  /** Opens the Workout tab, which opens this workout. */
  onStart: () => void;
};

/**
 * The web dashboard's Up next card (#3057, #3070) at the top of the Today tab, so the next
 * workout's Start is on the first screen. Lift names only, each once; its week in the grid below
 * lists the sets. The phone has no timer yet, so there is no Start timed workout; Details is the
 * web's workout detail page until the app has its own.
 */
export function UpNextCard({ macrocycleNum, upNext, today, onStart }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { cell, underWay } = upNext;
  const day = cell.dayNumber !== undefined ? `Day ${cell.dayNumber} · ` : '';
  const when = `${day}${cell.date === today ? 'Today · ' : ''}${cell.date}`;
  // "up next" keeps these names apart from the same workout's in the grid (#3057).
  const which = `up next, ${day}${cell.date}`;
  const lifts = [...new Set(cell.lifts.map((l) => l.name))];
  return (
    <Card testID="up-next-card">
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.heading}>
          Up next
        </Text>
        <WorkoutStatusBadge status={underWay ? 'partial' : cell.status} />
      </View>
      <Text style={styles.day}>{when}</Text>
      {lifts.length > 0 && <Text style={styles.lifts}>{lifts.join(' · ')}</Text>}
      <Button
        label={underWay ? 'Continue logging' : 'Start Logging'}
        accessibilityLabel={`${underWay ? 'Continue logging' : 'Start Logging'}, ${which}`}
        onPress={onStart}
      />
      <Button
        label="Details"
        variant="secondary"
        opensBrowser
        accessibilityLabel={`Details, ${which}`}
        onPress={() => openWeb(`/macrocycle/${macrocycleNum}/workout/${cell.workoutNum}/detail`)}
      />
    </Card>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    heading: { fontSize: 20, fontWeight: '700', color: theme.colorText },
    day: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    lifts: { fontSize: 16, color: theme.colorText },
  });
}
