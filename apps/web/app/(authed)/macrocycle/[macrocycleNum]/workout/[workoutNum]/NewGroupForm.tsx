'use client';

import { useId, useState } from 'react';
import { complexLift, lookupLift } from '@lifting-logbook/core';
import type { BarbellComplexResponse } from '@lifting-logbook/types';
import { COMPLEX_LIMITS, SAVED_GROUP_LIMITS } from '@lifting-logbook/types/values';
import { groupMembers, pickLift, type DayLiftChoice, type GroupChoice } from '@lifting-logbook/view-models';
import LiftSelect, { type CustomLiftOption } from '@/app/(authed)/settings/groups/LiftSelect';
import { createBarbellComplex, createProgramDayGroup, upsertLiftOverride } from '@/lib/client-api';
import { sendWithIdempotencyKey } from '@/lib/idempotencyKeys';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import {
  alreadyGrouped,
  listNames,
  type GroupMade,
  type MadePairing,
  type UnplannedWorkout,
  type WorkoutRef,
} from './groupMade';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

/**
 * **New group** (#1744): the lifts, then a complex, or a superset or circuit for this workout or
 * every Day *N*. A lift the day doesn't have is added for today first, once: a retry after a failed
 * write doesn't add it again. A complex created before a failed add isn't created again either.
 * Lifts added for today can be paired for this workout only, since a program-day group names the
 * day's planned lifts.
 */
export default function NewGroupForm({
  workout,
  lifts,
  customLifts,
  offset,
  dayNumber,
  initial,
  notice,
  onPair,
  onChanged,
  unplanned,
}: {
  unplanned?: UnplannedWorkout | undefined;
  workout: WorkoutRef;
  lifts: readonly DayLiftChoice[];
  customLifts: readonly CustomLiftOption[];
  offset: number | null | undefined;
  dayNumber: number | undefined;
  initial: GroupChoice;
  /** What wasn't chosen of a saved group, and why. */
  notice?: string | undefined;
  onPair: (pairing: MadePairing) => void;
  onChanged: (made?: GroupMade) => void;
}) {
  const [choice, setChoice] = useState<GroupChoice>(initial);
  const [another, setAnother] = useState('');
  const [oneBar, setOneBar] = useState(false);
  const [scope, setScope] = useState<'workout' | 'every'>('workout');
  const [name, setName] = useState('');
  const [reps, setReps] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(notice ?? null);
  // What earlier attempts wrote, so a retry doesn't write it again.
  const [added, setAdded] = useState<readonly string[]>([]);
  const [createdComplex, setCreatedComplex] = useState<BarbellComplexResponse | null>(null);
  const errorId = useId();

  const { extras } = choice;
  const nameOf = (lift: string) =>
    lookupLift(lift, customLifts).custom?.name ?? lifts.find((l) => l.lift === lift)?.name ?? lift;
  const members = groupMembers(choice, lifts).map((m) => ({
    ...m,
    name: lifts.find((l) => l.key === m.key)?.name ?? nameOf(m.lift),
  }));
  const names = members.map((m) => m.name);
  const limits = oneBar ? COMPLEX_LIMITS.MAX_COMPONENTS : SAVED_GROUP_LIMITS.MAX_LIFTS;
  const everyDayOffered = typeof offset === 'number' && dayNumber !== undefined;
  // A program-day group names the day's planned lifts, which a lift added for today isn't.
  const everyDayAllowed = everyDayOffered && extras.length === 0;
  const pairFor = everyDayAllowed ? scope : 'workout';

  function toggle(key: string) {
    setChoice((c) => ({ ...c, chosen: c.chosen.includes(key) ? c.chosen.filter((k) => k !== key) : [...c.chosen, key] }));
    setError(null);
  }

  /** Adds the lift picked in the select: chosen if the day has it, else added for the day. */
  function addAnother() {
    if (another === '') return;
    const result = pickLift(choice, another, lifts, customLifts);
    if (result.ok) {
      setChoice(result.choice);
      setError(null);
    } else setError(alreadyGrouped(result.lift.name, result.groupedIn));
    setAnother('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (members.length < SAVED_GROUP_LIMITS.MIN_LIFTS) {
      setError('Choose at least two lifts.');
      return;
    }
    if (members.length > limits) {
      setError(`A group can have at most ${limits} lifts.`);
      return;
    }
    const first = members[0];
    if (!first) return;
    const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
    const send = (body: { action: 'add'; lift: string }) =>
      sendWithIdempotencyKey([program, macrocycleId ?? macrocycleNum, workoutNum, body], (key) =>
        upsertLiftOverride(program, macrocycleNum, workoutNum, body, macrocycleId, key),
      );
    setBusy(true);
    setError(null);
    let op = 'upsertLiftOverride';
    try {
      if (oneBar) {
        const complexName = (name.trim() || listNames(names)).slice(0, COMPLEX_LIMITS.MAX_NAME_LENGTH);
        const components = members.map((m) => ({ lift: m.lift, reps: Number(reps[m.key] ?? '5') }));
        if (components.some((c) => !Number.isInteger(c.reps) || c.reps < 1 || c.reps > COMPLEX_LIMITS.MAX_REPS)) {
          setError(`Each lift’s reps must be a whole number from 1 to ${COMPLEX_LIMITS.MAX_REPS}.`);
          setBusy(false);
          return;
        }
        let complex = createdComplex;
        if (!complex) {
          op = 'createBarbellComplex';
          const created = await createBarbellComplex({ name: complexName, components });
          if (!created.ok) {
            setError(created.conflictMessage);
            setBusy(false);
            return;
          }
          complex = created.data;
          setCreatedComplex(complex);
        }
        if (unplanned) return unplanned.onAddComplex(complex);
        op = 'upsertLiftOverride';
        await send({ action: 'add', lift: complexLift(complex.id) });
        onChanged({ message: `Added ${complex.name} as a complex.`, focus: { kind: 'complex', name: complex.name } });
        return;
      }
      for (const lift of unplanned ? [] : extras) {
        if (added.includes(lift)) continue;
        op = 'upsertLiftOverride';
        await send({ action: 'add', lift });
        setAdded((list) => [...list, lift]);
      }
      const message = `Grouped ${listNames(names)}.`;
      if (pairFor === 'every' && typeof offset === 'number') {
        op = 'createProgramDayGroup';
        const result = await createProgramDayGroup(program, {
          offset,
          lifts: members.map(({ lift, occurrence }) => ({ lift, ...(occurrence ? { occurrence } : {}) })),
        });
        if (!result.ok) {
          // The form stays open with the message: nothing else was written.
          setError(result.conflictMessage);
          setBusy(false);
          return;
        }
        onChanged({ message, focus: { kind: 'group', key: first.key } });
        return;
      }
      onPair({ members: members.map(({ key, lift, occurrence }) => ({ key, lift, ...(occurrence ? { occurrence } : {}) })), message });
      if (!unplanned && extras.length > 0) onChanged({ message, focus: { kind: 'group', key: first.key } });
    } catch (err) {
      logClientError(op, err, { program, macrocycleNum, workoutNum, lifts: members.length });
      if (followMovedMacrocycle(err)) return;
      setError(writeFailureMessage(err, 'Couldn’t make the group. Try again.'));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <fieldset className={rowStyles.setForm}>
        <legend>Lifts, in the order you do them</legend>
        {lifts.map((l) => (
          <label key={l.key} className={styles.complexNote}>
            <input
              type="checkbox"
              checked={choice.chosen.includes(l.key)}
              disabled={busy || createdComplex !== null || l.groupedIn !== undefined}
              onChange={() => toggle(l.key)}
            />{' '}
            {l.name}
            {l.groupedIn && ` (in ${l.groupedIn})`}
          </label>
        ))}
        {extras.map((lift) => (
          <span key={lift} className={styles.complexNote}>
            {nameOf(lift)}
            {unplanned ? '' : ' (added for today)'}{' '}
            <button
              className={rowStyles.cancelBtn}
              type="button"
              disabled={busy || createdComplex !== null || added.includes(lift)}
              aria-label={`Don’t add ${nameOf(lift)}`}
              onClick={() => setChoice((c) => ({ ...c, extras: c.extras.filter((x) => x !== lift) }))}
            >
              Remove
            </button>
          </span>
        ))}
        <span className={styles.complexNote}>
          <LiftSelect
            label={unplanned ? 'Another lift' : 'A lift the day doesn’t have'}
            focusKey="another"
            value={another}
            storedName=""
            customLifts={customLifts}
            onChange={setAnother}
          />{' '}
          <button className={rowStyles.editBtn} type="button" disabled={busy || createdComplex !== null || another === ''} onClick={addAnother}>
            Add lift
          </button>
        </span>
      </fieldset>

      <label className={styles.complexNote}>
        <input type="checkbox" checked={oneBar} disabled={busy || createdComplex !== null}onChange={(e) => setOneBar(e.target.checked)} /> One
        bar, one weight for every lift?
      </label>

      {oneBar ?
        <fieldset className={rowStyles.setForm}>
          <legend>Complex</legend>
          <label className={styles.complexNote}>
            Name{' '}
            <input
              type="text"
              className={rowStyles.notesInput}
              value={createdComplex?.name ?? name}
              placeholder={listNames(names)}
              maxLength={COMPLEX_LIMITS.MAX_NAME_LENGTH}
              disabled={busy || createdComplex !== null}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {members.map((m) => (
            <label key={m.key} className={styles.complexNote}>
              {m.name} reps{' '}
              <input
                type="number"
                className={rowStyles.setInput}
                inputMode="numeric"
                min={1}
                max={COMPLEX_LIMITS.MAX_REPS}
                step={1}
                value={reps[m.key] ?? '5'}
                disabled={busy || createdComplex !== null}
                onChange={(e) => setReps((r) => ({ ...r, [m.key]: e.target.value }))}
              />
            </label>
          ))}
          <p className={styles.complexNote}>
            Saved to your complexes in Settings → Complexes & Groups, and added {unplanned ? 'to this workout' : 'for today'}. Doesn’t
            change your training maxes.
          </p>
        </fieldset>
      : unplanned ? null
      : <fieldset className={rowStyles.setForm}>
          <legend>Pair them for</legend>
          <label className={styles.complexNote}>
            <input
              type="radio"
              name="group-scope"
              checked={pairFor === 'workout'}
              disabled={busy}
              onChange={() => setScope('workout')}
            />{' '}
            This workout only
          </label>
          {everyDayOffered && (
            <label className={styles.complexNote}>
              <input
                type="radio"
                name="group-scope"
                checked={pairFor === 'every'}
                disabled={busy || !everyDayAllowed}
                onChange={() => setScope('every')}
              />{' '}
              {`Every Day ${dayNumber} of this program`}
            </label>
          )}
          {everyDayOffered && !everyDayAllowed && (
            <p className={styles.complexNote}>Lifts added for today can be paired for this workout only.</p>
          )}
        </fieldset>
      }

      {error && (
        <p id={errorId} className={rowStyles.setError} role="alert">
          {error}
        </p>
      )}
      <button className={rowStyles.logBtn} type="submit" disabled={busy} {...(error && { 'aria-describedby': errorId })}>
        {busy ? '…' : oneBar ? 'Add complex' : 'Group'}
      </button>
    </form>
  );
}
