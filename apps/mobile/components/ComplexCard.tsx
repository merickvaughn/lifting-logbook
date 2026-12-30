import type { ApiClient } from '@lifting-logbook/api-client';
import { complexSetKey, formatWeight } from '@lifting-logbook/core';
import type { WeightUnit } from '@lifting-logbook/types';
import { describeInterval, type ComplexSlot, type LoggedComplexSet } from '@lifting-logbook/view-models/logger';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { macrocycleChanged, refusal } from '../lib/useSetLogger';
import { useTheme, type Theme } from '../theme';
import type { CurrentWorkoutView } from '../workout';
import { Button } from './Button';
import { TextField } from './TextField';

/** A round added but not saved yet: its number, each lift's reps, and each lift's set id once saved. */
interface PendingRound {
  round: number;
  reps: string[];
  saved: (string | undefined)[];
}

/** The logged sets by round, in order. */
function byRound(logged: readonly LoggedComplexSet[]): [number, LoggedComplexSet[]][] {
  const rounds = new Map<number, LoggedComplexSet[]>();
  for (const set of logged) rounds.set(set.complexRound, [...(rounds.get(set.complexRound) ?? []), set]);
  return [...rounds].sort(([a], [b]) => a - b).map(([round, sets]) => [round, [...sets].sort((a, b) => a.setNum - b.setNum)]);
}

/** The planned rounds' weights, labelled as the plan, as the web's card says them (#1966). */
function plannedRounds(weights: readonly string[]): string {
  if (weights.every((w) => w === weights[0])) {
    return `Planned: ${weights.length} ${weights.length === 1 ? 'round' : 'rounds'} at ${weights[0]}`;
  }
  return `Planned: ${weights.map((w, i) => `round ${i + 1} at ${w}`).join(', ')}`;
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
 * `onWritten` reads the workout again after a write, and `onChanged` after a refusal because the
 * macrocycle changed elsewhere.
 */
export function ComplexCard({
  slot,
  workout,
  client,
  onWritten,
  onChanged,
}: {
  slot: ComplexSlot;
  workout: Workout;
  client: ApiClient;
  onWritten: () => void;
  onChanged: () => void;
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

  // A read again shows the rounds as stored, here or elsewhere; not while this card is writing.
  // A ref, not `busy`: a write ending mustn't put back the rounds as the read before it had them.
  const writing = useRef(false);
  writing.current = busy;
  useEffect(() => {
    if (!writing.current) setLogged(slot.logged);
  }, [slot.logged]);

  const rounds = byRound(logged);
  const nextRound = Math.max(0, ...rounds.map(([round]) => round), ...pending.map((p) => p.round)) + 1;
  // Each round takes a set number per lift; a complex has room for as many as the numbers allow.
  const canAddRound = complexSetKey(ordinal, nextRound, components.length - 1, components.length) !== undefined;
  // A round saved part way is at one weight, so the weight holds until the round is done.
  const weightLocked = pending.some((p) => p.saved.some((id) => id !== undefined));
  const nameOf = (lift: string) => components.find((c) => c.lift === lift)?.name ?? lift;
  const shown = (w: number) => formatWeight(w, 'lbs', unit);

  /** A write refused because the macrocycle changed reads again; any other says why. */
  function failedWith(e: unknown, fallback: string): boolean {
    if (macrocycleChanged(e)) {
      setError('This workout changed since you opened it, so it’s shown again. Check it and try again.');
      onChanged();
      return true;
    }
    setError(refusal(e) ?? fallback);
    return false;
  }

  function addRound() {
    setError(null);
    setStatus(`Added round ${nextRound}. Check each lift’s reps, then save.`);
    setPending((list) => [...list, { round: nextRound, reps: components.map((c) => String(c.reps)), saved: components.map(() => undefined) }]);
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
    let wrote = false;
    // Round by round, so a failure leaves the rounds not yet saved to save again. A lift already
    // saved in a round isn't sent again.
    for (const p of pending) {
      for (const [j, component] of components.entries()) {
        const key = complexSetKey(ordinal, p.round, j, components.length);
        if (!key || p.saved[j] !== undefined) continue;
        const reps = Number(p.reps[j]);
        try {
          const record = await client.createLiftRecord(
            workout.program,
            {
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
            },
            workout.macrocycleId,
          );
          const set: LoggedComplexSet = { id: record.id, setNum: key.setNum, weight: load, reps, lift: component.lift, complexRound: p.round };
          setLogged((list) => [...list.filter((s) => s.id !== set.id), set]);
          setPending((list) => list.map((x) => (x.round === p.round ? { ...x, saved: x.saved.map((s, i) => (i === j ? record.id : s)) } : x)));
          wrote = true;
        } catch (e) {
          setPending((list) => list.filter((x) => !done.includes(x.round)));
          setBusy(false);
          if (!failedWith(e, `Couldn’t save round ${p.round}. Check your connection and try again.`) && wrote) onWritten();
          return;
        }
      }
      done.push(p.round);
    }
    setPending((list) => list.filter((x) => !done.includes(x.round)));
    setStatus(done.length === 1 ? `Saved round ${done[0]}.` : `Saved ${done.length} rounds.`);
    setBusy(false);
    if (wrote) onWritten();
  }

  async function removeRound(round: number, sets: readonly LoggedComplexSet[]) {
    setBusy(true);
    setError(null);
    setStatus('');
    let wrote = false;
    for (const set of sets) {
      try {
        await client.deleteLiftRecord(workout.program, set.id, workout.macrocycleId);
        wrote = true;
        setLogged((list) => list.filter((s) => s.id !== set.id));
        // A round saved part way sends this set again if it's saved again.
        setPending((list) => list.map((p) => ({ ...p, saved: p.saved.map((id) => (id === set.id ? undefined : id)) })));
      } catch (e) {
        setBusy(false);
        if (!failedWith(e, `Couldn’t remove round ${round}. Check your connection and try again.`) && wrote) onWritten();
        return;
      }
    }
    setStatus(`Removed round ${round}.`);
    setBusy(false);
    if (wrote) onWritten();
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
          plannedRounds(workWeights.map(shown)),
          rounds.length > 0 &&
            (rounds.length <= workWeights.length ? `${rounds.length} of ${workWeights.length} rounds done` : `${roundsText(rounds.length)} done`),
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
          <View accessibilityLabel={`${name} lifts`}>
            {components.map((c, i) => (
              <Text key={i} style={styles.body}>
                {c.name} × {c.reps}
              </Text>
            ))}
          </View>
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
            editable={!weightLocked && !busy}
            inputMode="decimal"
            keyboardType="decimal-pad"
            onChangeText={setWeight}
          />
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
            <View key={p.round} style={styles.round} accessibilityLabel={`${name} round ${p.round}`}>
              {/* A round added is a draft until Save (#2023). */}
              <Text style={styles.label}>
                Round {p.round}, {p.saved.some((id) => id !== undefined) ? 'partly saved' : 'not saved yet'}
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
          {error !== null ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {status}
          </Text>
          <Button label={`Add a round of ${name}`} variant="secondary" disabled={busy || !canAddRound} onPress={addRound} />
          {pending.length > 0 ? (
            <Button label={busy ? 'Saving…' : `Save ${name} ${pending.length === 1 ? 'round' : 'rounds'}`} disabled={busy} onPress={() => void save()} />
          ) : null}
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
