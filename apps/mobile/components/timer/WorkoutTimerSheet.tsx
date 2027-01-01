import {
  END_SESSION_LABEL,
  formatDuration,
  groupPlaceLabel,
  isLeadIn,
  isRoundRest,
  phaseSubject,
  phaseSubLabel,
  primaryActionLabel,
  RESET_PHASE_LABEL,
  RESTART_SET_LABEL,
  restartableSetIndex,
  restartSetLabel,
  restNamesNextLift,
  signedTime,
  workoutProgressLabel,
  type TimerPhase,
} from '@lifting-logbook/core';
import { LOG_YOUR_SETS_LABEL, TIMER_LOGS_NOTHING, WORKOUT_FINISHED_LABEL } from '@lifting-logbook/view-models/timer';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useEffect, useMemo, useState } from 'react';

import type { WorkoutTimer } from '../../lib/useWorkoutTimer';
import type { SetLogState } from './WorkoutTimerEntry';
import { useTheme, type Theme } from '../../theme';
import { Button } from '../Button';
import { TimerDial } from './TimerDial';
import { TimerSettingsView } from './TimerSettingsView';

interface Props {
  visible: boolean;
  timer: WorkoutTimer;
  /** The plan's read: under way, failed (with a retry), or done. */
  plan: 'loading' | 'error' | 'ready';
  onRetry: () => void;
  /**
   * Where Start begins: the first set not yet logged, by its index from `setIndexOf`, or null to
   * begin at the top. A lifter who opens the timer mid-workout carries on from there.
   */
  startSet?: number | null;
  /** Every lift's sets are logged: Start then times the workout from the top. */
  allLogged?: boolean;
  /** What a work set sends as its fields on the Workout tab show it, for Ready's "Starts at". */
  entryOfPhase?: (phase: TimerPhase) => string | undefined;
  /** The work set on now, while it is still to log: its Log, and where that stands. */
  logSet?: { label: string; state: SetLogState; onPress: () => void } | null;
  /** The work set on now logs with its stages on the Workout tab, not here. */
  logOnTab?: boolean;
  /** The set just logged from here, said until the next set starts. */
  logged?: string | null;
  onClose: () => void;
  /** Opens the timer's settings on the web, for the sounds, voice and notification the phone lacks. */
  onOpenSettings: () => void;
}

/** Ready's line for the set Start begins at: no " · " when there is nothing after it, as for an activation (#3567). */
function startsAt(first: TimerPhase, entryOfPhase: Props['entryOfPhase']): string {
  const detail = entryOfPhase?.(first) ?? first.set.spec;
  return detail ? `Starts at ${first.set.setLabel} · ${detail}` : `Starts at ${first.set.setLabel}`;
}

/**
 * The workout timer (#3110): the web's timer sheet on the phone, with its dial, its controls and
 * its words, which come from core and view-models so the two say the same. A work set logs from here
 * as from the Workout tab behind it, with the weight and reps that tab shows, and either moves the
 * timer on to the set's rest.
 */
export function WorkoutTimerSheet({ visible, timer, plan, onRetry, startSet = null, allLogged = false, entryOfPhase, logSet = null, logOnTab = false, logged = null, onClose, onOpenSettings }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { phase, running, paused, overrun, remaining, queue, finished } = timer;
  // The timer's settings show in the sheet, in place of the dial, until Back (#3374). Closed, the
  // sheet opens on the dial again.
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    if (!visible) setSettingsOpen(false);
  }, [visible]);

  // Before a run, the phase Start begins at: the first set not logged. Starting at a set skips its
  // activation and lift change, as core's `startAtSet` does, so the preview does too.
  const startPhase = startSet === null ? undefined : queue.find((p) => p.setIndex === startSet && !isLeadIn(p));
  const firstPhase = finished ? null : (startPhase ?? queue[0] ?? null);
  const timeLabel = running ? signedTime(remaining, overrun) : formatDuration(firstPhase?.dur ?? 0);
  const heading =
    plan !== 'ready' || !timer.hydrated ? 'Loading'
    : !running ? (finished ? 'Done' : 'Ready')
    : `${paused ? 'Paused · ' : ''}${phase?.label ?? ''}`;
  const subLabel =
    phase !== null ? phaseSubLabel(phase)
    : plan !== 'ready' || !timer.hydrated ? ''
    : finished ? WORKOUT_FINISHED_LABEL
    : queue.length > 0 ? (allLogged ? 'Every set is logged' : 'Tap start to begin')
    : 'Nothing scheduled';
  const shown = phase ?? firstPhase;
  const place = shown ? groupPlaceLabel(shown) : undefined;
  const primaryLabel = finished ? 'Start again' : primaryActionLabel(running, phase, overrun);
  const countdown = phase ? timer.settings.behavior.sounds[phase.kind].countdown : 0;
  const counting = running && remaining > 0 && remaining <= countdown;

  if (settingsOpen) {
    return (
      // The same modal, so it doesn't slide again; Android's Back leaves the settings for the dial,
      // as their own Back does.
      <Modal visible={visible} animationType="slide" onRequestClose={() => setSettingsOpen(false)} statusBarTranslucent>
        <SafeAreaView style={styles.sheet}>
          <TimerSettingsView
            settings={timer.settings}
            effectiveLifts={timer.effectiveLifts}
            updateSettings={timer.updateSettings}
            settingsReady={timer.settingsReady}
            notificationPermission={timer.notification.permission}
            askNotificationPermission={timer.notification.askPermission}
            onBack={() => setSettingsOpen(false)}
            onOpenWebSettings={onOpenSettings}
          />
        </SafeAreaView>
      </Modal>
    );
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {/* Under the screen's own status bar, whose icons follow the theme, and clear of it and the
          gesture bar. */}
      <SafeAreaView style={styles.sheet}>
        <ScrollView key="dial" style={styles.sheet} contentContainerStyle={styles.content} testID="workout-timer-sheet">
          <Button label="Back to workout" variant="secondary" onPress={onClose} />
          {plan === 'loading' ? (
            <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading the timer" style={styles.loading} />
          ) : plan === 'error' ? (
            <View style={styles.block}>
              <Text accessibilityRole="alert" style={styles.error}>
                Couldn’t load the timer’s plan. Check your connection and try again.
              </Text>
              <Button label="Retry" onPress={onRetry} />
            </View>
          ) : (
            <>
              {running ? <Text style={styles.muted}>{workoutProgressLabel(phase, timer.setOrdinal)}</Text> : null}
              <View style={styles.dialRow}>
                <TimerDial size={260} stroke={10} progress={running ? timer.progress : 0} kind={phase?.kind ?? null} overrun={overrun}>
                  <Text accessibilityRole="header" style={styles.phaseLabel}>
                    {heading}
                  </Text>
                  <Text
                    testID="timer-time"
                    accessibilityLabel={running ? `${timeLabel} ${overrun ? 'over' : 'left'}` : timeLabel}
                    style={[styles.time, counting && { color: theme.colorAccent }]}
                  >
                    {timeLabel}
                  </Text>
                  <Text style={styles.sub}>{subLabel}</Text>
                </TimerDial>
              </View>

              <View style={styles.block}>
                {finished ? (
                  <>
                    <Text style={styles.muted}>{TIMER_LOGS_NOTHING}.</Text>
                    <Button label={LOG_YOUR_SETS_LABEL} variant="secondary" onPress={onClose} />
                  </>
                ) : (
                  <>
                    {/* A rest before the next lift names it below the time, so no lift line here. */}
                    {shown && !(phase && restNamesNextLift(phase)) ? <Text style={styles.lift}>{phaseSubject(shown)}</Text> : null}
                    {place ? <Text style={styles.muted}>{place}</Text> : null}
                    {/* Before Start, the set it begins at, which a lead-in's phase doesn't name. */}
                    {!running && firstPhase ? <Text style={styles.muted}>{startsAt(firstPhase, entryOfPhase)}</Text> : null}
                    {shown && !(phase && (isRoundRest(phase) || restNamesNextLift(phase))) && shown.tm ? (
                      <Text style={styles.muted}>{shown.tm}</Text>
                    ) : null}
                  </>
                )}
              </View>

              <View style={styles.block}>
                <Button
                  label={primaryLabel}
                  onPress={!running && startSet !== null ? () => timer.startAtSet(startSet) : timer.next}
                  disabled={!timer.hydrated || queue.length === 0}
                />
                {logged ? (
                  <Text accessibilityLiveRegion="polite" style={styles.done}>
                    ✓ {logged}
                  </Text>
                ) : null}
                {logSet ? (
                  <>
                    <Button
                      label={logSet.state.status === 'sending' ? 'Logging…' : logSet.label}
                      variant="secondary"
                      onPress={logSet.onPress}
                      disabled={logSet.state.status === 'sending'}
                    />
                    {logSet.state.status === 'failed' ? (
                      <Text accessibilityRole="alert" style={styles.error}>
                        {logSet.state.message}
                      </Text>
                    ) : (
                      <Text style={styles.muted}>{primaryLabel} moves on without recording the set.</Text>
                    )}
                  </>
                ) : null}
                {logOnTab ? <Text style={styles.muted}>Log this set and its stages on the Workout tab.</Text> : null}
                <Button label={paused ? 'Resume' : 'Pause'} variant="secondary" onPress={timer.togglePause} disabled={!running} />
                {/* While paused, skipping can keep the pause too (#2397). */}
                {paused && phase ? (
                  <Button
                    label={`${primaryActionLabel(true, phase, false)}, stay paused`}
                    variant="secondary"
                    onPress={timer.skipStayPaused}
                  />
                ) : null}
              </View>

              <View style={styles.grid}>
                {[
                  { label: '+30s', onPress: () => timer.nudge(30), disabled: !running, a11y: 'Add 30 seconds' },
                  { label: '−30s', onPress: () => timer.nudge(-30), disabled: !running, a11y: 'Take off 30 seconds' },
                  { label: 'Previous', onPress: timer.previous, disabled: !running },
                  { label: RESET_PHASE_LABEL, onPress: timer.reset, disabled: !running },
                  {
                    label: running ? restartSetLabel(phase) : RESTART_SET_LABEL,
                    onPress: timer.restartSet,
                    disabled: !running || restartableSetIndex(phase) === null,
                  },
                  { label: END_SESSION_LABEL, onPress: timer.end, disabled: !running },
                ].map((control) => (
                  <View key={control.label} style={styles.cell}>
                    <Button
                      label={control.label}
                      variant="secondary"
                      onPress={control.onPress}
                      disabled={control.disabled}
                      {...(control.a11y !== undefined && { accessibilityLabel: control.a11y })}
                    />
                  </View>
                ))}
              </View>

              <Button label="Timer settings" variant="secondary" onPress={() => setSettingsOpen(true)} />
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    sheet: { flex: 1, backgroundColor: theme.colorBg },
    content: { padding: 16, gap: 16, paddingBottom: 32 },
    loading: { marginTop: 48 },
    dialRow: { alignItems: 'center' },
    phaseLabel: { fontSize: 18, fontWeight: '600', color: theme.colorTextHeading, textAlign: 'center' },
    time: { fontSize: 48, fontWeight: '700', color: theme.colorText, fontVariant: ['tabular-nums'] },
    sub: { fontSize: 14, color: theme.colorTextMuted, textAlign: 'center' },
    block: { gap: 8 },
    lift: { fontSize: 20, fontWeight: '600', color: theme.colorTextHeading },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    done: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
    cell: { width: '48%' },
  });
}
