import { localToday } from '@lifting-logbook/core';
import { SUPPLEMENT_TEXT_MAX } from '@lifting-logbook/types/values';
import {
  NEW_DAY_NAME,
  dayLabel,
  dayRowsOf,
  daySaveFailure,
  daySettingsBody,
  daySettingsProblem,
  type DayRow,
  type Stack as SupplementStack,
} from '@lifting-logbook/view-models/supplements';
import { refusalMessage } from '@lifting-logbook/view-models/writeFailure';
import { randomUUID } from 'expo-crypto';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { CompactButton } from '../../../components/CompactButton';
import { ErrorText } from '../../../components/ErrorText';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { TextField } from '../../../components/TextField';
import { logSupplementError } from '../../../lib/logSupplementError';
import { supplementsChanged } from '../../../lib/supplementsChanged';
import { useSingleFlight } from '../../../lib/useSingleFlight';
import { useStayWhileWriting } from '../../../lib/useStayWhileWriting';
import { useSupplements } from '../../../lib/useSupplements';
import { useTheme } from '../../../theme';

/** What the list says once the day types are saved, as the web's announcement says it. */
export const DAYS_SAVED = 'Saved day types.';

/**
 * Supplements → Edit days (#3307), the web's Day types dialog as a screen: add, rename and remove
 * day types, set their session times and the caffeine cutoff, saved together by one
 * `PUT /supplements/settings`. Nothing is sent until Save, so Remove only edits the form; a failed
 * save keeps every field as the lifter left it. A save goes back to the list, which says so.
 */
export default function EditDaysScreen() {
  const { scheme } = useTheme();
  const state = useSupplements({ listen: false });
  return (
    <Screen testID="supplement-days-screen" align={state.status === 'loaded' ? 'start' : 'center'}>
      <Stack.Screen options={{ title: 'Day types', gestureEnabled: false }} />
      {state.status === 'loaded' ?
        <DaysForm stack={state.stack} />
      : <LoadState
          status={state.status}
          loadingLabel="Loading your supplements"
          errorMessage="Couldn’t load your supplements. Try again in a moment."
          onRetry={state.reload}
        />
      }
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function DaysForm({ stack }: { stack: SupplementStack }) {
  const { theme } = useTheme();
  const client = useApiClient();
  const { busy, run: runOnce } = useSingleFlight();
  const { run, leave } = useStayWhileWriting(runOnce, busy, 'The day types are still saving. Leaving now would hide whether they saved.');
  const [rows, setRows] = useState<DayRow[]>(() => dayRowsOf(stack));
  const [cutoff, setCutoff] = useState(stack.caffeineCutoff);
  const [error, setError] = useState<string | undefined>();
  // The row just added, whose name takes focus.
  const [addedId, setAddedId] = useState<string | undefined>();
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  const patch = (id: string, change: Partial<DayRow>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...change } : r)));
  // A new day type's id is never one used before: the API keeps doses on a day type by id, so a
  // reused id would carry a removed day's doses onto the new one (as the web dialog explains).
  const add = () => {
    const id = randomUUID();
    setAddedId(id);
    setRows((rs) => [...rs, { id, name: NEW_DAY_NAME, sessionTime: '' }]);
  };
  const remove = (id: string) => setRows((rs) => rs.filter((r) => r.id !== id));

  const save = () => {
    // Checked outside `run`, so a tap that only shows a check doesn't hold up the next one.
    const problem = daySettingsProblem(rows, cutoff);
    if (problem) return setError(problem);
    setError(undefined);
    const body = daySettingsBody(rows, cutoff);
    void run(async () => {
      try {
        await client.updateSupplementSettings(body, localToday());
      } catch (err) {
        logSupplementError('editDays', err, { dayTypes: body.dayTypes.length });
        setError(daySaveFailure(err));
        // A lost answer can hide a save that went through, so the list reads the stack again; a
        // refusal saved nothing. Saving again is safe either way: a save replaces the settings whole.
        if (refusalMessage(err) === undefined) supplementsChanged();
        return;
      }
      supplementsChanged(DAYS_SAVED);
      leave();
    });
  };

  return (
    <View style={{ gap: 16 }}>
      <Text style={muted}>Daily items apply to all of them unless limited. Workout items are picked per day type.</Text>
      {rows.map((r, i) => {
        // Every row has a Name and a Session time, so each says which day type it belongs to.
        const day = dayLabel(r, i);
        return (
          <Card key={r.id} testID={`day-type-${i}`}>
            <TextField
              label="Name"
              accessibilityLabel={`Name of day type ${i + 1}`}
              maxLength={SUPPLEMENT_TEXT_MAX.name}
              value={r.name}
              autoFocus={r.id === addedId}
              selectTextOnFocus={r.name === NEW_DAY_NAME}
              onChangeText={(name) => patch(r.id, { name })}
            />
            <TextField
              label="Session time"
              accessibilityLabel={`Session time for ${day}, 24-hour, like 07:30`}
              placeholder="e.g. 07:30"
              keyboardType="numbers-and-punctuation"
              maxLength={5}
              value={r.sessionTime}
              onChangeText={(sessionTime) => patch(r.id, { sessionTime })}
            />
            <View style={{ alignItems: 'flex-start' }}>
              <CompactButton label="Remove" accessibilityLabel={`Remove ${day}`} disabled={busy} onPress={() => remove(r.id)} />
            </View>
          </Card>
        );
      })}
      <View style={{ alignItems: 'flex-start' }}>
        <CompactButton label="+ Add day type" disabled={busy} onPress={add} />
      </View>
      <Text style={muted}>
        Examples: Match day, Long run, Two-a-day, Travel day. Leave the time empty for days without a session. Each day type gets its own
        pre-, intra- and post-workout lists.
      </Text>
      <TextField
        label="Caffeine cutoff"
        accessibilityLabel="Caffeine cutoff, 24-hour, like 14:00"
        placeholder="e.g. 14:00"
        keyboardType="numbers-and-punctuation"
        maxLength={5}
        value={cutoff}
        onChangeText={setCutoff}
      />
      <Text style={muted}>Flags stimulants in sessions after this time.</Text>
      <ErrorText text={error} />
      <Button label={busy ? 'Saving…' : 'Save'} disabled={busy} onPress={save} />
      <Button label="Cancel" variant="secondary" disabled={busy} onPress={() => router.back()} />
    </View>
  );
}
