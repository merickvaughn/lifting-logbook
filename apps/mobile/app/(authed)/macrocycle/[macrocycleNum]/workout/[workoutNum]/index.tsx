import { formatWeight } from '@lifting-logbook/core';
import { formatPlannedWeight, hasLoggedSets, isTimeable, slotName, type PlannedSet, type WorkoutLiftDetail } from '@lifting-logbook/view-models';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../../../../api';
import { Button } from '../../../../../../components/Button';
import { Card } from '../../../../../../components/Card';
import { LoadState } from '../../../../../../components/LoadState';
import { noMaxLine } from '../../../../../../components/NoMaxCard';
import { Screen } from '../../../../../../components/Screen';
import { SkipForm } from '../../../../../../components/SkipForm';
import { WorkoutStatusBadge } from '../../../../../../components/WorkoutStatusBadge';
import { liftDetailHref, workoutDetailHref } from '../../../../../../lib/dashboard';
import { useLatestRequest } from '../../../../../../lib/useLatestRequest';
import { useTheme, type Theme } from '../../../../../../theme';
import { loadWorkoutPlan, type WorkoutPlanView } from '../../../../../../workoutPlan';

type Params = { macrocycleNum: string; workoutNum: string };

type Load = { status: 'loading' } | { status: 'error' } | { status: 'missing' } | { status: 'loaded'; plan: WorkoutPlanView };

/**
 * The web's workout detail page on the phone (#3420): the workout's day, week, phase and status,
 * Manage Lifts and, for the Workout tab's workout, Start or Continue Logging; a summary; then each
 * planned lift with its warm-up and working sets, a logged set marked Logged. Planned as the web
 * plans it (`loadWorkoutPlan`). Under the lifts, a workout with nothing logged can be skipped with a
 * reason, or its skip undone (#3575). Focus work, rescheduling and the duplicate-lift advisory stay
 * on the web for now.
 */
export default function WorkoutDetailScreen() {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const { macrocycleNum: macrocycleParam, workoutNum: workoutParam } = useLocalSearchParams<Params>();
  const workoutNum = Number(workoutParam);
  // A number no workout can have isn't read, as the web answers it with Not Found before any read.
  const valid = Number.isInteger(workoutNum) && workoutNum >= 1;
  const [load, setLoad] = useState<Load>(valid ? { status: 'loading' } : { status: 'missing' });
  const requests = useLatestRequest();

  const read = useCallback(
    (quiet = false) => {
      if (!valid) return;
      const id = requests.begin();
      if (!quiet) setLoad({ status: 'loading' });
      loadWorkoutPlan(client, workoutNum).then(
        (plan) => requests.isLatest(id) && setLoad(plan === null ? { status: 'missing' } : { status: 'loaded', plan }),
        () => requests.isLatest(id) && setLoad((l) => (quiet && l.status === 'loaded' ? l : { status: 'error' })),
      );
    },
    [client, requests, valid, workoutNum],
  );

  // The plan is the current macrocycle's, so a link to an older one follows it, as the web
  // redirects (#1198): the screen's links then carry the macrocycle it shows.
  const shownMacrocycle = load.status === 'loaded' ? load.plan.macrocycleNum : undefined;
  useEffect(() => {
    if (shownMacrocycle === undefined || String(shownMacrocycle) === macrocycleParam) return;
    router.replace(workoutDetailHref(shownMacrocycle, workoutNum));
  }, [shownMacrocycle, macrocycleParam, workoutNum]);

  // Read on opening, and again on coming back from Manage Lifts, which may have changed the lifts.
  useFocusEffect(
    useCallback(() => {
      read(true);
      return requests.invalidate;
    }, [read, requests]),
  );

  const title = `Workout ${workoutParam}`;
  return (
    <Screen testID="workout-detail-screen" align="start">
      <Stack.Screen options={{ title }} />
      {load.status === 'loading' || load.status === 'error' ? (
        <LoadState
          status={load.status}
          loadingLabel="Loading the workout"
          errorMessage="Couldn’t load this workout. Check your connection and try again."
          onRetry={() => read()}
        />
      ) : load.status === 'missing' ? (
        <View style={styles.section}>
          <Text style={styles.body}>Your program has no workout {workoutParam}.</Text>
          <Button label="Back" variant="secondary" onPress={() => router.back()} />
        </View>
      ) : (
        <WorkoutDetail plan={load.plan} styles={styles} onChanged={() => read(true)} />
      )}
    </Screen>
  );
}

function WorkoutDetail({
  plan,
  styles,
  onChanged,
}: {
  plan: WorkoutPlanView;
  styles: Styles;
  /** Reads the workout again, after a skip or its undo. */
  onChanged: () => void;
}) {
  const { macrocycleNum, workoutNum, week, dayNumber, sessionDate, status, liftDetails, unit } = plan;
  const weekLabel = `Week ${week}${dayNumber !== undefined ? `, Day ${dayNumber}` : ''}`;
  const logged = hasLoggedSets(status);
  const plannedSets = liftDetails.reduce((acc, d) => acc + d.warmUpCount + d.workCount, 0);
  // A complex logs a set per lift per round, so its planned rounds can't be compared with those.
  const plannedWork = liftDetails.some((d) => d.complex) ? 0 : liftDetails.reduce((acc, d) => acc + d.workCount, 0);
  const loggedSets = plan.actualSets < plannedWork ? `${plan.actualSets} of ${plannedWork}` : String(plan.actualSets);
  // Only the Workout tab's workout, which the tab opens, until it opens any workout (#3199).
  const canLog = plan.current && isTimeable(status);

  return (
    <View style={styles.container}>
      <View testID="workout-detail-header" style={styles.header}>
        <Text accessibilityRole="header" style={styles.heading}>
          {sessionDate}
          {plan.rescheduled ? <Text style={styles.muted}> (rescheduled)</Text> : null}
        </Text>
        <Text style={styles.body}>{weekLabel}</Text>
        {plan.phaseTag ? (
          <Text accessibilityLabel={plan.phaseTag.spoken} style={styles.muted}>
            {plan.phaseTag.text}
          </Text>
        ) : null}
        <View style={styles.badge}>
          <WorkoutStatusBadge status={status} />
        </View>
        {status === 'skipped' && plan.skipReason ? (
          <Text style={styles.body}>Reason for skipping: {plan.skipReason}</Text>
        ) : null}
      </View>

      <View style={styles.actions}>
        {canLog ? (
          <Button
            label={status === 'partial' ? 'Continue Logging' : 'Start Logging'}
            onPress={() => router.navigate('/workout')}
          />
        ) : null}
        <Button
          label="Manage Lifts"
          variant="secondary"
          onPress={() =>
            router.push({
              pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts',
              params: { macrocycleNum: String(macrocycleNum), workoutNum: String(workoutNum) },
            })
          }
        />
      </View>

      <Card testID="workout-summary" style={styles.summary}>
        <Text accessibilityRole="header" style={styles.subheading}>
          Workout Summary
        </Text>
        <Text style={styles.body}>Total Lifts: {liftDetails.length}</Text>
        <Text style={styles.body}>
          {logged ? 'Sets Logged' : 'Total Sets'}: {logged ? loggedSets : plannedSets}
        </Text>
      </Card>

      <Text accessibilityRole="header" style={styles.subheading}>
        Planned Lifts
      </Text>
      {liftDetails.map((detail, i) => (
        <LiftCard
          key={`${detail.lift}:${i}`}
          // A workout can list a lift twice, so its place keeps the id unique.
          testID={`lift-${i}-${detail.lift}`}
          detail={detail}
          name={slotName(detail, plan.liftName)}
          unit={unit}
          logged={plan.loggedSetNums[i] ?? []}
          onHistory={detail.complex === undefined ? () => router.push(liftDetailHref(macrocycleNum, workoutNum, detail.lift)) : undefined}
          styles={styles}
        />
      ))}

      {/* A workout with sets logged can't be skipped, as on the web. */}
      {!logged ? (
        <SkipForm
          program={plan.program}
          macrocycleNum={macrocycleNum}
          macrocycleId={plan.macrocycleId}
          workoutNum={workoutNum}
          skipped={status === 'skipped'}
          onChanged={onChanged}
        />
      ) : null}
    </View>
  );
}

function LiftCard({
  testID,
  detail,
  name,
  unit,
  logged,
  onHistory,
  styles,
}: {
  testID: string;
  detail: WorkoutLiftDetail;
  name: string;
  unit: WorkoutPlanView['unit'];
  /** The lift's logged working sets, by set number (#2731). */
  logged: readonly number[];
  /** Opens the lift's history; none for a complex, which has no history of its own. */
  onHistory: (() => void) | undefined;
  styles: Styles;
}) {
  const { plannedSets, complex } = detail;
  const warmUps = plannedSets.filter((s) => s.type === 'warmup');
  const work = plannedSets.filter((s) => s.type === 'work');
  const activation = plannedSets.length > 0 ? detail.activationMovement : undefined;
  const setRow = (s: PlannedSet) => {
    // Working set N logs as set N; a complex's rounds aren't matched to those.
    const isLogged = complex === undefined && s.type === 'work' && logged.includes(work.indexOf(s) + 1);
    const spec = `${formatPlannedWeight(s, detail, unit)} × ${s.reps}`;
    return (
      <View
        key={s.setLabel}
        accessible
        accessibilityLabel={`${s.setLabel}, ${spec}${isLogged ? ', logged' : ''}`}
        style={styles.setRow}
      >
        <Text style={styles.setLabel}>{s.setLabel}</Text>
        <Text style={styles.body}>{spec}</Text>
        {isLogged ? <Text style={styles.loggedTag}>Logged</Text> : null}
      </View>
    );
  };
  const summary = `${detail.warmUpCount > 0 ? `${detail.warmUpCount} warm-up • ` : ''}${detail.workCount} working`;

  return (
    <Card testID={testID} style={styles.lift}>
      <Text accessibilityRole="header" style={styles.liftName}>
        {name}
      </Text>
      {detail.tm > 0 ? <Text style={styles.muted}>Training max: {formatWeight(detail.tm, 'lbs', unit)}</Text> : null}
      {/* Planned at 0 for want of a max (#3493); a bodyweight lift reads as body weight instead. */}
      {detail.tm === 0 && complex === undefined && !detail.bodyweight && plannedSets.length > 0 ? (
        <Text style={styles.muted}>{noMaxLine(unit)}</Text>
      ) : null}
      <Text style={styles.muted}>{summary}</Text>
      {activation !== undefined ? (
        <View style={styles.group}>
          <Text style={styles.groupLabel}>Activation</Text>
          <Text style={styles.body}>{activation}</Text>
        </View>
      ) : null}
      {warmUps.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupLabel}>Warm-up</Text>
          {warmUps.map(setRow)}
        </View>
      ) : null}
      {work.length > 0 ? (
        <View style={styles.group}>
          <Text style={styles.groupLabel}>Working Sets</Text>
          {work.map(setRow)}
        </View>
      ) : null}
      {complex === undefined && plannedSets.length === 0 ? (
        <Text style={styles.muted}>No sets — set a training max to see planned weights.</Text>
      ) : null}
      {complex !== undefined && complex.missing.length > 0 ? (
        <Text style={styles.muted}>No sets — set a training max for {complex.missing.map((m) => m.name).join(', ')}.</Text>
      ) : null}
      {onHistory ? (
        <Button label="History" variant="secondary" accessibilityLabel={`History, ${name}`} onPress={onHistory} />
      ) : null}
    </Card>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    container: { gap: 16 },
    section: { gap: 12 },
    header: { gap: 4 },
    heading: { fontSize: 22, fontWeight: '700', color: theme.colorTextHeading },
    subheading: { fontSize: 18, fontWeight: '700', color: theme.colorTextHeading },
    body: { fontSize: 15, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    badge: { flexDirection: 'row' },
    actions: { gap: 8 },
    summary: { gap: 4 },
    lift: { gap: 6 },
    liftName: { fontSize: 17, fontWeight: '700', color: theme.colorTextHeading },
    group: { gap: 4, marginTop: 4 },
    groupLabel: { fontSize: 13, fontWeight: '600', color: theme.colorTextMuted, textTransform: 'uppercase' },
    setRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 28 },
    setLabel: { fontSize: 14, fontWeight: '600', color: theme.colorText, minWidth: 64 },
    loggedTag: {
      fontSize: 12,
      fontWeight: '600',
      color: theme.colorSuccessText,
      backgroundColor: theme.colorSuccessBg,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 4,
      overflow: 'hidden',
    },
  });
}
