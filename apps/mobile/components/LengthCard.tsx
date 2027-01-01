import { lengthSummary } from '@lifting-logbook/view-models';
import { formatDay } from '@lifting-logbook/view-models/scheduleSettings';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, Text } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';

type Props = {
  macrocycleNum: number;
  length: { weeks: number; stepWeeks: number; lastDate: string | null };
};

/**
 * The web dashboard's Length card (#2726) on the Today tab (#3449): how long the macrocycle runs and
 * its last workout, with Change length, which opens the phone's own screen.
 */
export function LengthCard({ macrocycleNum, length }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <Card testID="length-card" style={styles.card}>
      <Text accessibilityRole="header" style={styles.label}>
        Length
      </Text>
      <Text style={styles.body}>{lengthSummary(macrocycleNum, length.weeks, length.stepWeeks, length.lastDate, formatDay)}</Text>
      <Button
        label="Change length…"
        variant="secondary"
        onPress={() =>
          router.push({ pathname: '/macrocycle/[macrocycleNum]/length', params: { macrocycleNum: String(macrocycleNum) } })
        }
      />
    </Card>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    card: { marginTop: 24, gap: 8 },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    body: { fontSize: 16, color: theme.colorText },
  });
}
