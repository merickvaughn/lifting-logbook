import type { MissingTrainingMaxResponse, WeightUnit } from '@lifting-logbook/types';
import { missingMaxNotice } from '@lifting-logbook/view-models/trainingMaxes';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { MissingMaxRow } from './MissingMaxRow';
import { Screen } from './Screen';

type Props = {
  program: string;
  missing: readonly MissingTrainingMaxResponse[];
  unit: WeightUnit;
  /** Called once, on Not now, Android's Back, or once every row is answered. */
  onDone: () => void;
};

/**
 * After Finish workout on the Workout tab (#3543), the web's MissingMaxDialog (#1246) on the phone:
 * the lifts this workout logged that plan from a training max and have none. Each row is the phone's
 * `MissingMaxRow` (#3163), with **Set up** and **Don't ask again**, and saves on its own; **Not now**
 * (or Back) leaves the rest for Settings → Training Maxes. The last row answered leaves.
 */
export function MissingMaxSheet({ program, missing, unit, onDone }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const [rows, setRows] = useState(missing);
  const [notice, setNotice] = useState('');
  const left = useRef(false);

  const leave = () => {
    if (left.current) return;
    left.current = true;
    onDone();
  };

  useEffect(() => {
    if (rows.length === 0 && !left.current) {
      left.current = true;
      onDone();
    }
  }, [rows.length, onDone]);

  function answered(match: (m: MissingTrainingMaxResponse) => boolean, said: string) {
    // The last answer closes the sheet at once, before a live region could be read out.
    if (rows.length === 1) AccessibilityInfo.announceForAccessibility(said);
    setRows((prev) => prev.filter((m) => !match(m)));
    setNotice(said);
  }

  const nameOf = (match: (m: MissingTrainingMaxResponse) => boolean, fallback: string) => rows.find(match)?.name ?? fallback;

  return (
    <Modal visible animationType="slide" onRequestClose={leave}>
      <View style={[styles.fill, { backgroundColor: theme.colorBg, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <Screen align="start" testID="missing-max-sheet">
          <View accessibilityViewIsModal style={styles.sheet}>
            <Text accessibilityRole="header" style={styles.title}>
              New lifts need a training max
            </Text>
            <Text style={styles.body}>
              Workouts plan these lifts from a training max, and they don’t have one yet. Until they do, they plan at 0 and don’t
              progress.
            </Text>
            <Text accessibilityLiveRegion="polite" style={styles.success}>
              {notice}
            </Text>
            {rows.map((entry) => (
              <MissingMaxRow
                key={entry.liftId}
                entry={entry}
                program={program}
                preferredUnit={unit}
                onSetUp={(lift) => {
                  const match = (m: MissingTrainingMaxResponse) => m.lift === lift;
                  answered(match, missingMaxNotice(nameOf(match, lift), 'set-up'));
                }}
                onDismissedChange={(liftId) => {
                  const match = (m: MissingTrainingMaxResponse) => m.liftId === liftId;
                  answered(match, missingMaxNotice(nameOf(match, liftId), 'dismissed'));
                }}
              />
            ))}
            <Button label="Not now" variant="secondary" onPress={leave} />
          </View>
        </Screen>
      </View>
    </Modal>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    fill: { flex: 1 },
    sheet: { gap: 12 },
    title: { fontSize: 24, fontWeight: 'bold', color: theme.colorTextHeading },
    body: { fontSize: 16, color: theme.colorText },
    success: { fontSize: 16, fontWeight: '600', color: theme.colorSuccessText },
  });
}
