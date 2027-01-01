import { PHASE_STATUS_LABELS, WEEK_TYPE_LABELS, glossaryTerm, type ProgramPhase } from '@lifting-logbook/view-models';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '../../../../components/Button';
import { CompactButton } from '../../../../components/CompactButton';
import { LoadState } from '../../../../components/LoadState';
import { Screen } from '../../../../components/Screen';
import { loadPlan, useMacrocycleView } from '../../../../lib/macrocycleViews';
import { useTheme, type Theme } from '../../../../theme';

const STATUS_ICON: Record<ProgramPhase['status'], string> = {
  completed: '✓',
  'in-progress': '◆',
  upcoming: '→',
};

/**
 * The web's Macrocycle Plan page on the phone (#3422): the macrocycle's start, estimated end and
 * weeks, then each mesocycle (or week, for a repeating program) with its type and whether it's
 * done, running or to come. The phases are view-models' `programPlan`, as on the web.
 */
export default function MacrocyclePlanScreen() {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { macrocycleNum } = useLocalSearchParams<{ macrocycleNum: string }>();
  const { load, retry } = useMacrocycleView('plan', loadPlan);
  const plan = load.status === 'loaded' ? load.view : null;

  // Another macrocycle's number opens the one in progress, as the web's page redirects.
  useEffect(() => {
    if (plan && String(plan.macrocycleNum) !== macrocycleNum) {
      router.replace({ pathname: '/macrocycle/[macrocycleNum]/plan', params: { macrocycleNum: String(plan.macrocycleNum) } });
    }
  }, [plan, macrocycleNum]);

  const term = plan?.phaseStyle === 'mesocycle' ? 'mesocycle' : 'microcycle';
  return (
    <Screen testID="macrocycle-plan-screen" align="start">
      <Stack.Screen options={{ title: 'Macrocycle Plan' }} />
      {load.status !== 'loaded' ? (
        <LoadState
          status={load.status}
          loadingLabel="Loading the plan"
          errorMessage="Couldn’t load the plan. Check your connection and try again."
          onRetry={retry}
        />
      ) : plan === null ? (
        <View style={styles.page}>
          <Text style={styles.body}>No macrocycle is in progress, so there’s no plan to show.</Text>
          <Button label="Back to Today" variant="secondary" onPress={() => router.navigate('/')} />
        </View>
      ) : (
        <View style={styles.page}>
          <View style={styles.rows}>
            <DataRow label="Start date" value={plan.startDate} styles={styles} />
            <DataRow label="Est. completion" value={plan.estCompletion} styles={styles} />
            <DataRow label="Total weeks" value={String(plan.durationWeeks)} styles={styles} />
          </View>
          <View style={styles.sectionRow}>
            <Text accessibilityRole="header" style={styles.section}>
              {plan.phaseStyle === 'mesocycle' ? 'Mesocycles' : 'Weeks'}
            </Text>
            <CompactButton
              label="?"
              accessibilityLabel={`What does “${glossaryTerm(term).term}” mean?`}
              onPress={() => router.push({ pathname: '/glossary', params: { term } })}
            />
          </View>
          {plan.phases.map((phase) => (
            <PhaseCard key={`${phase.name}-${phase.startWeek}`} phase={phase} styles={styles} theme={theme} />
          ))}
        </View>
      )}
    </Screen>
  );
}

function DataRow({ label, value, styles }: { label: string; value: string; styles: ReturnType<typeof makeStyles> }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={styles.dataRow}>
      <Text style={styles.dataLabel}>{label}</Text>
      <Text style={styles.dataValue}>{value}</Text>
    </View>
  );
}

function PhaseCard({ phase, styles, theme }: { phase: ProgramPhase; styles: ReturnType<typeof makeStyles>; theme: Theme }) {
  const weeks = phase.startWeek === phase.endWeek ? `Week ${phase.startWeek}` : `Weeks ${phase.startWeek}–${phase.endWeek}`;
  const type = WEEK_TYPE_LABELS[phase.type];
  const status = PHASE_STATUS_LABELS[phase.status];
  const edge = { training: theme.colorPhaseTraining, deload: theme.colorWarnBorder, test: theme.colorPhaseTest }[phase.type];
  const tint = { completed: theme.colorCompletedBg, 'in-progress': theme.colorUpcomingBg, upcoming: theme.colorSurface }[phase.status];
  const badge = {
    training: { backgroundColor: theme.colorPhaseTrainingBg, color: theme.colorPhaseTraining },
    deload: { backgroundColor: theme.colorWarnBg, color: theme.colorWarnText },
    test: { backgroundColor: theme.colorPhaseTestBg, color: theme.colorPhaseTest },
  }[phase.type];
  return (
    // Read as one line; the status is words, not only a mark and a shade (#1868).
    <View
      accessible
      accessibilityLabel={`${phase.name}, ${weeks}, ${type}, ${status}`}
      testID={`phase-${phase.startWeek}`}
      style={[styles.phase, { borderLeftColor: edge, backgroundColor: tint }]}
    >
      <View style={styles.phaseMain}>
        <Text style={styles.phaseName}>{phase.name}</Text>
        <Text style={styles.muted}>{weeks}</Text>
      </View>
      <View style={styles.phaseMeta}>
        <Text style={[styles.badge, badge]}>{type}</Text>
        <Text style={styles.status}>
          {STATUS_ICON[phase.status]} {status}
        </Text>
      </View>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 12 },
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    rows: { gap: 4 },
    dataRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6, borderBottomWidth: 1, borderColor: theme.colorBorder },
    dataLabel: { fontSize: 16, color: theme.colorTextMuted },
    dataValue: { fontSize: 16, color: theme.colorText, fontWeight: '600' },
    sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
    section: { fontSize: 18, fontWeight: '700', color: theme.colorTextHeading },
    phase: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      padding: 12,
      borderWidth: 1,
      borderLeftWidth: 4,
      borderRadius: 8,
      borderColor: theme.colorBorder,
    },
    phaseMain: { gap: 2, flexShrink: 1 },
    phaseName: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    phaseMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    badge: { fontSize: 13, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
    status: { fontSize: 14, fontWeight: '700', color: theme.colorText },
  });
}
