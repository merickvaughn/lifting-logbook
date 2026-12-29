import type { MissingTrainingMaxResponse, WeightUnit } from '@lifting-logbook/types';
import { missingMaxNotice } from '@lifting-logbook/view-models/trainingMaxes';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../../theme';
import { Card } from '../Card';
import { MissingMaxRow } from '../MissingMaxRow';
import { SectionHeading } from './SectionHeading';

type Props = {
  program: string;
  missing: MissingTrainingMaxResponse[];
  preferredUnit: WeightUnit;
  /** After a max is set up, so the maxes are read again and its row appears. */
  onSetUp: () => void;
};

/**
 * "Lifts without a training max" (#1246, #1271): lifts with logged sets and no max, so progression
 * skips them. Shown only when there are any. Lifts answered "Don't ask again" are under a collapsed
 * "Hidden from prompts". Each answer says what happened in a status line, as on the web.
 */
export function MissingMaxesCard({ program, missing: initial, preferredUnit, onSetUp }: Props) {
  const { theme } = useTheme();
  const [missing, setMissing] = useState(initial);
  const [notice, setNotice] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  if (missing.length === 0 && notice === null) return null;

  const nameOf = (match: (m: MissingTrainingMaxResponse) => boolean, fallback: string) =>
    missing.find(match)?.name ?? fallback;

  function setUp(lift: string) {
    setNotice(missingMaxNotice(nameOf((m) => m.lift === lift, lift), 'set-up'));
    setMissing((prev) => prev.filter((m) => m.lift !== lift));
    onSetUp();
  }

  function setDismissed(liftId: string, dismissed: boolean) {
    setNotice(missingMaxNotice(nameOf((m) => m.liftId === liftId, liftId), dismissed ? 'dismissed' : 'undismissed'));
    setMissing((prev) => prev.map((m) => (m.liftId === liftId ? { ...m, dismissed } : m)));
  }

  const rows = (list: MissingTrainingMaxResponse[]) =>
    list.map((entry) => (
      <MissingMaxRow
        key={entry.liftId}
        entry={entry}
        program={program}
        preferredUnit={preferredUnit}
        onSetUp={setUp}
        onDismissedChange={setDismissed}
      />
    ));
  const asking = missing.filter((m) => !m.dismissed);
  const hidden = missing.filter((m) => m.dismissed);

  return (
    <Card testID="missing-maxes-card">
      {missing.length > 0 ? (
        <>
          <SectionHeading>Lifts without a training max</SectionHeading>
          <Text style={{ fontSize: 14, color: theme.colorText }}>
            These lifts have logged sets but no training max, so progression skips them.
          </Text>
        </>
      ) : null}
      <View accessibilityLiveRegion="polite">
        {notice ? <Text style={{ fontSize: 14, color: theme.colorText }}>{notice}</Text> : null}
      </View>
      {rows(asking)}
      {hidden.length > 0 ? (
        <View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Hidden from prompts (${hidden.length})`}
            accessibilityState={{ expanded: showHidden }}
            onPress={() => setShowHidden((s) => !s)}
            style={{ minHeight: 48, justifyContent: 'center' }}
          >
            <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorAccentText }}>
              {showHidden ? '▾' : '▸'} Hidden from prompts ({hidden.length})
            </Text>
          </Pressable>
          {showHidden ? rows(hidden) : null}
        </View>
      ) : null}
    </Card>
  );
}
