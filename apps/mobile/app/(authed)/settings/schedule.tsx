import { localToday } from '@lifting-logbook/core';
import type { UserWorkoutSchedule } from '@lifting-logbook/types';
import {
  MAX_ROTATING_WEEKS,
  SCHEDULE_DAY_LABELS,
  formatDay,
  redateMessage,
  scheduleDraft,
  scheduleError,
  schedulePayload,
  toggleScheduleDay,
  type ScheduleDraft,
  type ScheduleMode,
} from '@lifting-logbook/view-models/scheduleSettings';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Chip } from '../../../components/Chip';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { FieldLabel, SettingsForm, saveErrorMessage } from '../../../components/SettingsForm';
import { CheckRow } from '../../../components/supplements/CheckRow';
import { useUserSettings } from '../../../lib/useUserSettings';
import { useTheme } from '../../../theme';

const MODES: { value: ScheduleMode; label: string }[] = [
  { value: 'none', label: 'No schedule' },
  { value: 'fixed', label: 'Fixed days' },
  { value: 'rotating', label: 'Rotating weeks' },
];

/**
 * Settings → Schedule on a phone (#3375), the web's `/settings/schedule`: no schedule, fixed days
 * or rotating weeks, with the web's rules (`@lifting-logbook/view-models/scheduleSettings`), and
 * re-dating the workouts left in the current macrocycle.
 */
export default function ScheduleScreen() {
  const { scheme } = useTheme();
  const settings = useUserSettings();
  return (
    <Screen testID="settings-schedule" align="start">
      <Stack.Screen options={{ title: 'Schedule' }} />
      {settings.status === 'loaded' ? (
        <ScheduleForm initial={settings.settings.workoutSchedule} activeProgram={settings.settings.activeProgram} />
      ) : (
        <LoadState
          status={settings.status}
          loadingLabel="Loading your schedule"
          errorMessage="Couldn’t load your schedule. Check your connection and try again."
          onRetry={settings.reload}
        />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function ScheduleForm({ initial, activeProgram }: { initial: UserWorkoutSchedule | null; activeProgram: string | null }) {
  const client = useApiClient();
  const { theme } = useTheme();
  const [draft, setDraft] = useState<ScheduleDraft>(() => scheduleDraft(initial));
  const [redate, setRedate] = useState(true);
  const [state, setState] = useState({ saving: false, saved: false, error: null as string | null, note: null as string | null });

  // Every control is locked while saving: the save answers with the stored schedule, which would
  // overwrite an edit made meanwhile and still say "Saved."
  function change(next: ScheduleDraft) {
    setDraft(next);
    setState((s) => ({ ...s, saved: false, error: null, note: null }));
  }

  // Switching modes clears the other mode's days, as the web does, so a save never carries
  // choices the lifter no longer sees.
  function switchMode(mode: ScheduleMode) {
    change({
      mode,
      fixedDays: mode === 'fixed' ? draft.fixedDays : [],
      rotatingWeeks: mode === 'rotating' ? draft.rotatingWeeks : [[]],
    });
  }

  async function save() {
    const payload = schedulePayload(draft);
    const invalid = scheduleError(payload);
    if (invalid) {
      setState({ saving: false, saved: false, error: invalid, note: null });
      return;
    }
    setState({ saving: true, saved: false, error: null, note: null });
    try {
      const result = await client.updateUserSettings({ workoutSchedule: payload });
      setDraft(scheduleDraft(result.workoutSchedule));
    } catch (e) {
      console.warn('[settings] schedule save failed', e);
      setState({ saving: false, saved: false, error: saveErrorMessage(e), note: null });
      return;
    }
    // A schedule otherwise dates a macrocycle only when it starts (#1032).
    if (activeProgram && redate) {
      try {
        // The lifter's own day, which the re-dated workouts start on or after.
        const result = await client.redateCurrentMacrocycle(activeProgram, localToday());
        setState({ saving: false, saved: true, error: null, note: redateMessage(result, formatDay) });
      } catch (e) {
        console.warn('[settings] macrocycle re-date failed', e);
        setState({
          saving: false,
          saved: true,
          error: 'Your schedule is saved, but re-dating your current macrocycle failed. Save again to retry.',
          note: null,
        });
      }
      return;
    }
    setState({ saving: false, saved: true, error: null, note: null });
  }

  const days = (chosen: number[], onToggle: (day: number) => void, group: string) => (
    <View accessibilityLabel={group} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {SCHEDULE_DAY_LABELS.map((label, day) => (
        <Chip
          key={label}
          label={label}
          accessibilityLabel={`${group}, ${label}`}
          on={chosen.includes(day)}
          onPress={() => onToggle(day)}
          disabled={state.saving}
        />
      ))}
    </View>
  );

  return (
    <SettingsForm
      title="Workout Schedule"
      description="Choose which days of the week you usually train. Lifting Logbook uses this to distribute upcoming workouts across the calendar."
      saveLabel="Save schedule"
      savedText={state.note ? `Saved. ${state.note}` : 'Saved.'}
      saving={state.saving}
      saved={state.saved}
      error={state.error}
      onSave={save}
    >
      <FieldLabel>Mode</FieldLabel>
      <SegmentedControl label="Mode" options={MODES} value={draft.mode} onChange={switchMode} disabled={state.saving} />
      {draft.mode === 'none' ? (
        <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>A workout’s date is set when you log it.</Text>
      ) : null}

      {draft.mode === 'fixed' ? (
        <>
          <FieldLabel>Training days</FieldLabel>
          {days(draft.fixedDays, (day) => change({ ...draft, fixedDays: toggleScheduleDay(draft.fixedDays, day) }), 'Training days')}
        </>
      ) : null}

      {draft.mode === 'rotating' ? (
        <>
          {draft.rotatingWeeks.map((week, i) => (
            <View key={i} style={{ gap: 8 }}>
              <FieldLabel>{`Week ${i + 1}`}</FieldLabel>
              {days(
                week,
                (day) =>
                  change({
                    ...draft,
                    rotatingWeeks: draft.rotatingWeeks.map((w, j) => (j === i ? toggleScheduleDay(w, day) : w)),
                  }),
                `Week ${i + 1}`,
              )}
              {draft.rotatingWeeks.length > 1 ? (
                <Button
                  label="Remove week"
                  accessibilityLabel={`Remove week ${i + 1}`}
                  variant="secondary"
                  onPress={() => change({ ...draft, rotatingWeeks: draft.rotatingWeeks.filter((_, j) => j !== i) })}
                  disabled={state.saving}
                />
              ) : null}
            </View>
          ))}
          {draft.rotatingWeeks.length < MAX_ROTATING_WEEKS ? (
            <Button
              label="Add week"
              variant="secondary"
              onPress={() => change({ ...draft, rotatingWeeks: [...draft.rotatingWeeks, []] })}
              disabled={state.saving}
            />
          ) : null}
        </>
      ) : null}

      {activeProgram ? (
        <CheckRow
          label="Also re-date the workouts left in my current macrocycle"
          checked={redate}
          onPress={() => setRedate((r) => !r)}
          disabled={state.saving}
        >
          <Text style={{ fontSize: 16, color: theme.colorText }}>
            Also re-date the workouts left in my current macrocycle. Logged, skipped and rescheduled workouts keep their
            dates.
          </Text>
        </CheckRow>
      ) : null}
    </SettingsForm>
  );
}
