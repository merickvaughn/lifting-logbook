import { ApiClientError } from '@lifting-logbook/api-client';
import type { ChangeMacrocycleLengthResponse, MacrocycleLengthScheduleChange } from '@lifting-logbook/types';
import {
  LENGTH_CHECK_DELAY_MS,
  LENGTH_CHECK_FAILED,
  LENGTH_SAVE_FAILED,
  LENGTH_STALE_CHECK_CODES,
  heldLoggedChoice,
  lengthChangeIntro,
  lengthFieldLabel,
  lengthFieldValue,
  lengthHint,
  lengthSaveBlocker,
  lengthSavedText,
  loggedPastEndTexts,
  parseLength,
  pastEndKey,
  scheduleChoiceTexts,
  shortenLessText,
  type LoggedChoice,
} from '@lifting-logbook/view-models';
import { formatDay } from '@lifting-logbook/view-models/scheduleSettings';
import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../../api';
import { Button } from '../../../../components/Button';
import { LoadState } from '../../../../components/LoadState';
import { Screen } from '../../../../components/Screen';
import { TextField } from '../../../../components/TextField';
import { loadLengthChange, type LengthChange } from '../../../../lib/macrocycleLength';
import { useLatestRequest } from '../../../../lib/useLatestRequest';
import { useTheme, type Theme } from '../../../../theme';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'none' } | { status: 'loaded'; data: LengthChange };

/**
 * The web dashboard's Change length card on the phone (#3449, from #2726): a length for the
 * macrocycle in progress, checked with a dry run once the lifter stops typing, which gives the new
 * last workout and the workouts logged past its end. The lifter chooses how the schedule follows
 * and, for those workouts, Keep or Move. What it says and when Save can be pressed are the web's
 * (`macrocycleLength` in view-models).
 */
export default function MacrocycleLengthScreen() {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const { macrocycleNum: macrocycleParam } = useLocalSearchParams<{ macrocycleNum: string }>();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const requests = useLatestRequest();

  const read = useCallback(() => {
    const id = requests.begin();
    setLoad({ status: 'loading' });
    loadLengthChange(client).then(
      (data) => requests.isLatest(id) && setLoad(data === null ? { status: 'none' } : { status: 'loaded', data }),
      () => requests.isLatest(id) && setLoad({ status: 'error' }),
    );
  }, [client, requests]);

  useEffect(() => {
    read();
    return requests.invalidate;
  }, [read, requests]);

  return (
    <Screen testID="macrocycle-length-screen" align="start">
      <Stack.Screen options={{ title: 'Change length' }} />
      {load.status === 'loading' || load.status === 'error' ? (
        <LoadState
          status={load.status}
          loadingLabel="Loading the macrocycle"
          errorMessage="Couldn’t load the macrocycle. Check your connection and try again."
          onRetry={read}
        />
      ) : load.status === 'none' || String(load.data.macrocycleNum) !== macrocycleParam ? (
        // Only the macrocycle in progress has a length to change, as on the web.
        <View style={styles.section}>
          <Text style={styles.body}>Macrocycle {macrocycleParam} isn’t the one in progress, so its length can’t be changed.</Text>
          <Button label="Back" variant="secondary" onPress={() => router.back()} />
        </View>
      ) : (
        <LengthForm data={load.data} styles={styles} />
      )}
    </Screen>
  );
}

function LengthForm({ data, styles }: { data: LengthChange; styles: Styles }) {
  const client = useApiClient();
  const { program, macrocycleNum, stepWeeks, currentWeeks, scheduled, today } = data;
  const [value, setValue] = useState(lengthFieldValue(currentWeeks, stepWeeks));
  const [schedule, setSchedule] = useState<MacrocycleLengthScheduleChange>('extend');
  // The choice holds only for the workouts it was made about, so a new length asks again.
  const [loggedChoice, setLoggedChoice] = useState<LoggedChoice | null>(null);
  const [preview, setPreview] = useState<{ key: string; data: ChangeMacrocycleLengthResponse } | null>(null);
  const [previewFailed, setPreviewFailed] = useState<{ key: string; message: string } | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const parsed = parseLength(value, stepWeeks);
  const weeks = parsed.weeks;
  const changed = weeks !== null && weeks !== currentWeeks;
  const key = `${weeks}:${schedule}`;
  const current = preview?.key === key ? preview.data : null;
  const failed = previewFailed?.key === key ? previewFailed.message : null;

  // Checks each valid, changed length once the lifter stops typing, as the web does. A check the
  // lifter has typed past is aborted.
  useEffect(() => {
    if (!changed || weeks === null || saved !== null) return;
    let cancelled = false;
    const controller = new AbortController();
    const checked = `${weeks}:${schedule}`;
    const timer = setTimeout(() => {
      client.changeMacrocycleLength(program, macrocycleNum, { lengthWeeks: weeks, schedule, today, dryRun: true }, controller.signal).then(
        (result) => {
          if (cancelled) return;
          setPreview({ key: checked, data: result });
          setPreviewFailed(null);
        },
        (err: unknown) => {
          if (cancelled) return;
          setPreviewFailed({ key: checked, message: writeFailureMessage(err, LENGTH_CHECK_FAILED) });
        },
      );
    }, LENGTH_CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [client, changed, weeks, schedule, program, macrocycleNum, today, previewAttempt, saved]);

  const pastEnd = current?.loggedPastEnd ?? [];
  const shortest = current ? current.shortestHoldingWeeks : null;
  const needsChoice = pastEnd.length > 0;
  const choice = heldLoggedChoice(current, loggedChoice);
  const ready = changed && current !== null && !parsed.invalid && (!needsChoice || choice !== null) && !saving;
  const blocker = lengthSaveBlocker({
    invalid: parsed.invalid,
    changed,
    checked: current !== null,
    checkFailed: failed !== null,
    needsChoice,
    choice,
  });

  async function save() {
    if (!ready || weeks === null) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await client.changeMacrocycleLength(program, macrocycleNum, {
        lengthWeeks: weeks,
        schedule,
        today,
        ...(choice && { loggedPastEnd: choice }),
        // What the lifter saw, so a workout logged since is a refusal rather than a silent move.
        expectedLoggedPastEnd: pastEnd,
      });
      setSaved(lengthSavedText(macrocycleNum, result.lengthWeeks, stepWeeks));
    } catch (err) {
      setSaveError(writeFailureMessage(err, LENGTH_SAVE_FAILED));
      // The check is out of date when what is logged past the end changed: check again.
      if (err instanceof ApiClientError && err.code !== undefined && LENGTH_STALE_CHECK_CODES.has(err.code)) {
        setPreview(null);
        setPreviewAttempt((n) => n + 1);
      }
    } finally {
      setSaving(false);
    }
  }

  if (saved !== null) {
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>
          Change the length of Macrocycle {macrocycleNum}
        </Text>
        <Text accessibilityLiveRegion="polite" style={styles.body}>
          {saved}
        </Text>
        <Button label="Done" onPress={() => router.back()} />
      </View>
    );
  }

  const scheduleTexts = scheduleChoiceTexts(weeks !== null && weeks > currentWeeks);
  const hint = lengthHint(weeks, { changed, check: current, checkFailed: failed !== null, choice }, formatDay);
  const loggedTexts = current && weeks !== null && needsChoice ? loggedPastEndTexts(pastEnd, weeks, current.canMove) : null;

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        Change the length of Macrocycle {macrocycleNum}
      </Text>
      <Text style={styles.body}>{lengthChangeIntro(currentWeeks, stepWeeks, scheduled)}</Text>
      <TextField
        label={lengthFieldLabel(stepWeeks)}
        value={value}
        onChangeText={setValue}
        keyboardType="number-pad"
        error={parsed.invalid ? parsed.refusal : null}
      />
      {!parsed.invalid && hint ? (
        <Text testID="length-hint" accessibilityLiveRegion="polite" style={styles.muted}>
          {hint}
        </Text>
      ) : null}
      {failed && changed ? (
        <View style={styles.inline}>
          <Text accessibilityRole="alert" style={styles.error}>
            {failed}
          </Text>
          <Button label="Try again" variant="secondary" onPress={() => setPreviewAttempt((n) => n + 1)} />
        </View>
      ) : null}

      {changed && scheduled ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={scheduleTexts.legend} style={styles.group}>
          <Text style={styles.label}>{scheduleTexts.legend}</Text>
          <Choice
            label={scheduleTexts.extend.label}
            hint={scheduleTexts.extend.hint}
            checked={schedule === 'extend'}
            onPress={() => setSchedule('extend')}
            styles={styles}
          />
          <Choice
            label={scheduleTexts.redistribute.label}
            hint={scheduleTexts.redistribute.hint}
            checked={schedule === 'redistribute'}
            onPress={() => setSchedule('redistribute')}
            styles={styles}
          />
        </View>
      ) : null}

      {loggedTexts && current ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={loggedTexts.legend} style={styles.group}>
          <Text style={styles.label}>{loggedTexts.legend}</Text>
          <Choice
            label={loggedTexts.keep.label}
            hint={loggedTexts.keep.hint}
            checked={choice === 'keep'}
            onPress={() => setLoggedChoice({ forPastEnd: pastEndKey(pastEnd), value: 'keep' })}
            styles={styles}
          />
          <Choice
            label={loggedTexts.move.label}
            hint={loggedTexts.move.hint}
            checked={choice === 'move'}
            disabled={!current.canMove}
            onPress={() => setLoggedChoice({ forPastEnd: pastEndKey(pastEnd), value: 'move' })}
            styles={styles}
          />
          {shortest !== null ? (
            <Button
              label={shortenLessText(shortest, stepWeeks)}
              variant="secondary"
              onPress={() => setValue(String(shortest / stepWeeks))}
            />
          ) : null}
        </View>
      ) : null}

      {saveError ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {saveError}
        </Text>
      ) : null}
      {blocker && !saving ? <Text style={styles.muted}>{blocker}</Text> : null}
      <Button label={saving ? 'Saving…' : 'Save length'} disabled={!ready} onPress={() => void save()} />
      <Button label="Cancel" variant="secondary" disabled={saving} onPress={() => router.back()} />
    </View>
  );
}

/** One radio-style choice with its hint, as the web's fieldsets give each choice its hint. */
function Choice({
  label,
  hint,
  checked,
  disabled = false,
  onPress,
  styles,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.option, checked ? styles.optionChecked : null, disabled ? styles.optionDisabled : null]}
    >
      <Text style={styles.optionText}>
        {checked ? '● ' : '○ '}
        {label}
      </Text>
      <Text style={styles.muted}>{hint}</Text>
    </Pressable>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    section: { gap: 12, alignSelf: 'stretch' },
    heading: { fontSize: 20, fontWeight: '700', color: theme.colorText },
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorText },
    error: { fontSize: 14, color: theme.colorErrorText },
    inline: { gap: 6 },
    group: { gap: 6 },
    option: {
      minHeight: 48,
      justifyContent: 'center',
      gap: 2,
      borderWidth: 1,
      borderColor: theme.colorBorderStrong,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    optionChecked: { borderColor: theme.colorAccentMark, backgroundColor: theme.colorAccentSoft },
    optionDisabled: { opacity: 0.6 },
    optionText: { fontSize: 16, color: theme.colorText },
  });
}
