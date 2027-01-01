import { ApiClientError, type ApiClient } from '@lifting-logbook/api-client';
import { complexSetKey, formatWeight } from '@lifting-logbook/core';
import {
  complexRoundsOf,
  describeInterval,
  plannedRoundsText,
  roundsDoneText,
  type ComplexSlot,
  type LoggedComplexSet,
} from '@lifting-logbook/view-models/logger';
import { randomUUID } from 'expo-crypto';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { macrocycleChanged } from '../lib/macrocycleChanged';
import { refusal } from '../lib/useSetLogger';
import { useTheme, type Theme } from '../theme';
import type { CurrentWorkoutView } from '../workout';
import { Button } from './Button';
import { TextField } from './TextField';

/**
 * A round added but not saved yet: its number, each lift's reps, each lift's set id once saved, and
 * each lift's idempotency key with the request it was made for, kept across retries of that
 * request, so a Save whose answer was lost isn't stored twice (#2878).
 */
interface PendingRound {
  round: number;
  reps: string[];
  saved: (string | undefined)[];
  keys: ({ body: string; key: string } | undefined)[];
}

const roundsText = (n: number) => (n === 1 ? '1 round' : `${n} rounds`);

/** The workout a complex's sets are written to. */
type Workout = Pick<CurrentWorkoutView, 'program' | 'macrocycleNum' | 'macrocycleId' | 'workoutNum' | 'date' | 'unit'>;

/**
 * One complex slot on the Workout tab (#3107), as the web's `ComplexCard` logs it (#1496): one
 * weight for the whole complex, in lbs as every logged set's is, then a round per **Add a round**,
 * each listing every lift with its reps from the definition, which can be changed before saving.
 * **Save rounds** writes one set per lift per round, tagged with the complex's name and the round,
 * where `complexSetKey` places it. Removing a logged round deletes its sets, once confirmed.
 * Rounds added and not saved stay while the app is open; the web keeps them on its device (#2180).
 * `readAgain` reads the workout again; the card asks for it after every write, failed ones too,
 * so the rounds it shows are the ones stored. `onRoundSaved` is told once a save writes every round
 * (#3416): a timed run that ran out asks then whether to finish.
 */
export function ComplexCard({
  slot,
  workout,
  client,
  readAgain,
  onRoundSaved,
}: {
  slot: ComplexSlot;
  workout: Workout;
  client: ApiClient;
  readAgain: () => void;
  onRoundSaved?: () => void;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { complex, tm, workWeights, ordinal } = slot;
  const { name, components } = complex;
  const { unit } = workout;
  const [logged, setLogged] = useState(slot.logged);
  const [pending, setPending] = useState<PendingRound[]>([]);
  const [weight, setWeight] = useState(() => {
    const start = slot.logged[0]?.weight ?? workWeights[0];
    return start === undefined ? '' : String(start);
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  // A read again shows the rounds as stored, here or elsewhere; not while this card is writing,
  // which reads again once it ends. A ref, not `busy`: a write ending mustn't put back the rounds
  // as the read before it had them.
  const writing = useRef(false);
  writing.current = busy;
  useEffect(() => {
    if (!writing.current) setLogged(slot.logged);
  }, [slot.logged]);

  const rounds = complexRoundsOf(logged);
  const nextRound = Math.max(0, ...rounds.map(([round]) => round), ...pending.map((p) => p.round)) + 1;
  // Each round takes a set number per lift; a complex has room for as many as the numbers allow.
  const canAddRound = complexSetKey(ordinal, nextRound, components.length - 1, components.length) !== undefined;
  // A round saved part way is at one weight, so the weight holds until the round is done.
  const lockedRound = pending.find((p) => p.saved.some((id) => id !== undefined))?.round;
  const nameOf = (lift: string) => components.find((c) => c.lift === lift)?.name ?? lift;
  const shown = (w: number) => formatWeight(w, 'lbs', unit);

  /** A failed write says why, and reads again: a macrocycle changed elsewhere, or anything else. */
  function failedWith(e: unknown, fallback: string) {
    setError(
      macrocycleChanged(e)
        ? 'This workout changed since you opened it, so it’s shown again. Check it and try again.'
        : (refusal(e) ?? fallback),
    );
    readAgain();
  }

  function addRound() {
    setError(null);
    setStatus(`Round ${nextRound} isn’t saved yet. Check each lift’s reps, then save it.`);
    setPending((list) => [
      ...list,
      { round: nextRound, reps: components.map((c) => String(c.reps)), saved: components.map(() => undefined), keys: components.map(() => undefined) },
    ]);
  }

  function setReps(round: number, component: number, value: string) {
    setPending((list) => list.map((p) => (p.round === round ? { ...p, reps: p.reps.map((r, j) => (j === component ? value : r)) } : p)));
  }

  async function save() {
    const load = Number(weight.replace(',', '.'));
    if (weight.trim() === '' || !Number.isFinite(load) || load < 0) {
      setError('Enter the weight, in lbs.');
      return;
    }
    if (pending.some((p) => p.reps.some((r) => r.trim() === '' || !Number.isInteger(Number(r)) || Number(r) < 1))) {
      setError('Each lift’s reps must be a whole number from 1.');
      return;
    }
    setBusy(true);
    setError(null);
    setStatus('');
    const done: number[] = [];
    // Round by round, so a failure leaves the rounds not yet saved to save again. A lift already
    // saved in a round isn't sent again.
    for (const p of pending) {
      for (const [j, component] of components.entries()) {
        const key = complexSetKey(ordinal, p.round, j, components.length);
        if (!key || p.saved[j] !== undefined) continue;
        const reps = Number(p.reps[j]);
        const body = {
          program: workout.program,
          macrocycleNum: workout.macrocycleNum,
          workoutNum: workout.workoutNum,
          date: workout.date,
          lift: component.lift,
          occurrence: key.occurrence,
          setNum: key.setNum,
          weight: load,
          reps,
          complex: name,
          complexRound: p.round,
        };
        const json = JSON.stringify(body);
        const held = p.keys[j];
        const idempotencyKey = held?.body === json ? held.key : randomUUID();
        p.keys[j] = { body: json, key: idempotencyKey };
        try {
          const record = await client.createLiftRecord(workout.program, body, workout.macrocycleId, idempotencyKey);
          const set: LoggedComplexSet = { id: record.id, setNum: key.setNum, weight: load, reps, lift: component.lift, complexRound: p.round };
          p.saved[j] = record.id;
          setLogged((list) => [...list.filter((s) => s.id !== set.id), set]);
          setPending((list) => list.map((x) => (x.round === p.round ? { ...x, saved: [...p.saved], keys: [...p.keys] } : x)));
        } catch (e) {
          setPending((list) => list.filter((x) => !done.includes(x.round)).map((x) => (x.round === p.round ? { ...x, keys: [...p.keys] } : x)));
          setBusy(false);
          // The controller's own 409, with no code: this set is already stored, with other values,
          // saved elsewhere. The read shows the round as stored, which the lifter checks against
          // the one here before discarding it.
          if (e instanceof ApiClientError && e.status === 409 && e.body?.code === undefined) {
            setError(`Round ${p.round} of ${name} was already saved, maybe on another device. Check the logged rounds, then discard this one.`);
            readAgain();
            return;
          }
          failedWith(e, `Couldn’t save round ${p.round}. Check your connection and try again.`);
          return;
        }
      }
      done.push(p.round);
    }
    setPending((list) => list.filter((x) => !done.includes(x.round)));
    setStatus(done.length === 1 ? `Saved round ${done[0]}.` : `Saved ${done.length} rounds.`);
    setBusy(false);
    readAgain();
    onRoundSaved?.();
  }

  async function removeRound(round: number, sets: readonly LoggedComplexSet[]) {
    setBusy(true);
    setError(null);
    setStatus('');
    for (const set of sets) {
      try {
        await client.deleteLiftRecord(workout.program, set.id, workout.macrocycleId);
        setLogged((list) => list.filter((s) => s.id !== set.id));
        // A round saved part way sends this set again if it's saved again.
        setPending((list) => list.map((p) => ({ ...p, saved: p.saved.map((id) => (id === set.id ? undefined : id)) })));
      } catch (e) {
        setBusy(false);
        failedWith(e, `Couldn’t remove round ${round}. Check your connection and try again.`);
        return;
      }
    }
    setStatus(`Removed round ${round}.`);
    setBusy(false);
    readAgain();
  }

  function confirmRemove(round: number, sets: readonly LoggedComplexSet[]) {
    Alert.alert('Remove round?', `Remove round ${round} of ${name}? Its sets are deleted.`, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void removeRound(round, sets) },
    ]);
  }

  const typed = Number(weight.replace(',', '.'));
  const offPlan = weight.trim() !== '' && Number.isFinite(typed) && typed >= 0 && !workWeights.includes(typed);
  const planNote =
    complex.interval === undefined
      ? workWeights.length > 0 &&
        [
          plannedRoundsText(workWeights.map(shown)),
          rounds.length > 0 && roundsDoneText(rounds.length, workWeights.length),
          pending.length > 0 && `${roundsText(pending.length)} not saved yet`,
          // A typed weight off the plan, so the plan doesn't read as overruling it (#1966).
          offPlan && `You’re using ${shown(typed)}`,
        ]
          .filter(Boolean)
          .join('. ')
      : workWeights[0] !== undefined && `Rounds at ${shown(workWeights[0])}.`;

  return (
    <View style={styles.card} testID={`complex-card-${ordinal}`}>
      <Text accessibilityRole="header" style={styles.name}>
        {name}
      </Text>
      <Text style={styles.label}>Complex</Text>
      {!complex.found ? (
        <Text style={styles.body}>This complex was deleted or couldn’t be read, so nothing is planned for it.</Text>
      ) : (
        <>
          {components.map((c, i) => (
            <Text key={i} style={styles.body}>
              {c.name} × {c.reps}
            </Text>
          ))}
          {complex.limitingLift !== undefined ? (
            <Text style={styles.muted}>
              Weights come from {complex.limitingLift}’s training max ({shown(tm)}), the lowest of its lifts.
            </Text>
          ) : null}
          {complex.ownMax ? <Text style={styles.muted}>Training max: {shown(tm)}, the complex’s own.</Text> : null}
          {complex.interval !== undefined ? <Text style={styles.muted}>Intervals: {describeInterval(complex.interval)}.</Text> : null}
          {planNote ? <Text style={styles.body}>{planNote}</Text> : null}
          {complex.missing.length > 0 ? (
            <Text style={styles.body}>
              No training max for {complex.missing.map((m) => m.name).join(', ')}, so no weight is suggested. You can still log it: enter
              the weight you lift.
            </Text>
          ) : null}
          {complex.missing.length === 0 && workWeights.length === 0 && logged.length === 0 ? (
            <Text style={styles.body}>
              No working weight is planned for {name}, so none is suggested. You can still log it: enter the weight you lift.
            </Text>
          ) : null}
          <TextField
            label="Weight (lbs)"
            accessibilityLabel={`Weight (lbs) for ${name}`}
            value={weight}
            editable={lockedRound === undefined && !busy}
            inputMode="decimal"
            keyboardType="decimal-pad"
            onChangeText={setWeight}
          />
          {lockedRound !== undefined ? (
            <Text style={styles.muted}>The weight is fixed until round {lockedRound} is saved: part of it already is.</Text>
          ) : null}
          {rounds.map(([round, sets]) => (
            <View key={round} style={styles.round}>
              <Text style={styles.logged}>
                ✓ Round {round}: {sets.map((s) => `${nameOf(s.lift)} × ${s.reps}`).join(', ')} at {shown(sets[0]?.weight ?? 0)}
              </Text>
              <Button
                label="Remove round"
                accessibilityLabel={`Remove ${name} round ${round}`}
                variant="secondary"
                disabled={busy}
                onPress={() => confirmRemove(round, sets)}
              />
            </View>
          ))}
          {pending.map((p) => (
            <View key={p.round} style={styles.round}>
              {/* A round added is a draft until Save (#2023). */}
              <Text accessibilityRole="header" style={styles.label}>
                {name} round {p.round}, {p.saved.some((id) => id !== undefined) ? 'partly saved' : 'not saved yet'}
              </Text>
              {components.map((c, j) => (
                <TextField
                  key={j}
                  label={`${c.name} reps`}
                  accessibilityLabel={`${name} round ${p.round} ${c.name} reps`}
                  value={p.reps[j] ?? ''}
                  editable={p.saved[j] === undefined && !busy}
                  inputMode="numeric"
                  keyboardType="number-pad"
                  onChangeText={(value) => setReps(p.round, j, value)}
                />
              ))}
              <Button
                label="Discard round"
                accessibilityLabel={`Discard ${name} round ${p.round}`}
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  setPending((list) => list.filter((x) => x.round !== p.round));
                  setStatus(`Discarded round ${p.round}.`);
                }}
              />
            </View>
          ))}
          {/* Save goes right under the rounds it saves, above Add a round, so a round added isn't
              left unsaved below the fold (usability test on #3332). */}
          {pending.length > 0 ? (
            <Button label={busy ? 'Saving…' : `Save ${name} ${pending.length === 1 ? 'round' : 'rounds'}`} disabled={busy} onPress={() => void save()} />
          ) : null}
          {error !== null ? (
            // Assertive, so TalkBack reads the reason out: Android doesn't announce the alert role.
            <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>
              {error}
            </Text>
          ) : null}
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {status}
          </Text>
          <Button label={`Add a round of ${name}`} variant="secondary" disabled={busy || !canAddRound} onPress={addRound} />
          {!canAddRound ? <Text style={styles.muted}>{name} has as many rounds as a workout can store.</Text> : null}
        </>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    card: {
      backgroundColor: theme.colorSurface,
      borderColor: theme.colorBorder,
      borderWidth: 1,
      borderRadius: 8,
      padding: 16,
      marginTop: 16,
      gap: 8,
    },
    name: { fontSize: 20, fontWeight: '600', color: theme.colorTextHeading },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    logged: { fontSize: 16, fontWeight: '600', color: theme.colorSuccessText },
    round: { gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.colorBorder },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
