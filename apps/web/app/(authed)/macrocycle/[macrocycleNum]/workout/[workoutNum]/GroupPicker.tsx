'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { complexLift, liftOccurrenceKey, lookupLift } from '@lifting-logbook/core';
import { COMPLEX_LIMITS, SAVED_GROUP_LIMITS, type BarbellComplexResponse, type SavedGroupResponse } from '@lifting-logbook/types';
import {
  createBarbellComplex,
  createProgramDayGroup,
  fetchBarbellComplexes,
  fetchSavedGroups,
  upsertLiftOverride,
} from '@/lib/client-api';
import { sendWithIdempotencyKey } from '@/lib/idempotencyKeys';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import LiftSelect, { type CustomLiftOption } from '@/app/(authed)/settings/groups/LiftSelect';
import { useOnOpenRead } from './DayEditPickers';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

interface WorkoutRef {
  program: string;
  macrocycleNum: number;
  macrocycleId: string | undefined;
  workoutNum: number;
}

/** A lift of the day as + Group offers it. */
export interface PickableLift {
  /** Its occurrence key, which names it in a pairing. */
  key: string;
  /** As stored, which writes send. */
  lift: string;
  occurrence?: number;
  name: string;
  /** The group it is already in, such as "Superset A": it can't join another. */
  groupedIn?: string;
}

/** A group's lift, picked: one of the day's, or one the day doesn't have, added for the day only. */
export type PickedMember = { lift: string; occurrence?: number; key: string };

/** A pairing made, for the logger to keep on the device for this workout only. */
export interface MadePairing {
  members: PickedMember[];
  /** What to announce, such as "Grouped Bench Press and Barbell Row." */
  message: string;
}

/** "Bench Press and Barbell Row", "Dips, Curl and Face Pull". */
function listNames(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * + Group (#1744), which replaces + Complex: the lifter's saved complexes, saved supersets and
 * circuits, and **New group**, which asks for the lifts and **One bar, one weight for every lift?**
 * Yes makes a complex, saved to Settings → Groups and added for today as + Complex added one. No
 * makes a superset or circuit of the lifts, for this workout only (kept on the device, `onPair`) or
 * for every Day *N* of the program (a program-day group). A lift the day doesn't have is added for
 * the day only, as + Lift adds one. `startWith` opens **New group** with that lift chosen, which is
 * how a lift's **Superset with…** opens it.
 */
export default function GroupPicker({
  workout,
  lifts,
  customLifts,
  offset,
  dayNumber,
  startWith,
  onPair,
  onChanged,
  onClose,
}: {
  workout: WorkoutRef;
  lifts: readonly PickableLift[];
  customLifts: readonly CustomLiftOption[];
  /** The workout's day in the program week, which a program-day group is for; `null`/absent for none. */
  offset: number | null | undefined;
  /** The Day N that day is called, as the program editor numbers it; absent for none. */
  dayNumber: number | undefined;
  /** The occurrence key of a lift to open **New group** with. */
  startWith?: string;
  onPair: (pairing: MadePairing) => void;
  /** A change was written: reload the page with it. `focusKey` is a lift of the group made. */
  onChanged: (made?: { focusKey: string; message: string }) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<{ chosen: string[]; extras: string[] } | null>(
    startWith === undefined ? null : { chosen: [startWith], extras: [] },
  );
  const title = form ? 'New group' : 'Add a group';
  return (
    <section className={styles.dayPicker} aria-label={title}>
      <header className={styles.dayPickerHeader}>
        <h3 className={styles.dayPickerTitle}>{title}</h3>
        <button className={rowStyles.cancelBtn} type="button" onClick={onClose}>
          Cancel
        </button>
      </header>
      {form ?
        <NewGroupForm
          workout={workout}
          lifts={lifts}
          customLifts={customLifts}
          offset={offset}
          dayNumber={dayNumber}
          initial={form}
          onPair={onPair}
          onChanged={onChanged}
        />
      : <SavedGroups
          workout={workout}
          lifts={lifts}
          customLifts={customLifts}
          onChanged={onChanged}
          onNew={(initial) => setForm(initial)}
        />
      }
    </section>
  );
}

/** The lifter's saved complexes and saved supersets and circuits, and **New group**. */
function SavedGroups({
  workout,
  lifts,
  customLifts,
  onChanged,
  onNew,
}: {
  workout: WorkoutRef;
  lifts: readonly PickableLift[];
  customLifts: readonly CustomLiftOption[];
  onChanged: () => void;
  onNew: (initial: { chosen: string[]; extras: string[] }) => void;
}) {
  // The lifter's complexes and saved groups belong to no program. The program is passed only to
  // log a failed read.
  const complexes = useOnOpenRead(() => fetchBarbellComplexes(), 'fetchBarbellComplexes', workout.program);
  const saved = useOnOpenRead(() => fetchSavedGroups(), 'fetchSavedGroups', workout.program);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  useEffect(() => newButton.current?.focus(), []);

  async function addComplex(complex: BarbellComplexResponse) {
    const lift = complexLift(complex.id);
    setPending(complex.id);
    setError(null);
    try {
      const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
      const body = { action: 'add' as const, lift };
      // Adding the same complex again after a failed save retries that save (#1662). The
      // macrocycle's id stands for it where the page has one, so the retry matches after a renumber.
      await sendWithIdempotencyKey([program, macrocycleId ?? macrocycleNum, workoutNum, body], (key) =>
        upsertLiftOverride(program, macrocycleNum, workoutNum, body, macrocycleId, key),
      );
      onChanged();
    } catch (err) {
      logClientError('upsertLiftOverride', err, {
        action: 'add',
        program: workout.program,
        macrocycleNum: workout.macrocycleNum,
        workoutNum: workout.workoutNum,
        lift,
      });
      if (!followMovedMacrocycle(err)) setError(writeFailureMessage(err, `Failed to add ${complex.name}. Try again.`));
      setPending(null);
    }
  }

  /** A saved superset or circuit: its lifts the day has are chosen, and the rest added for the day. */
  function pickSaved(group: SavedGroupResponse) {
    const chosen: string[] = [];
    const extras: string[] = [];
    for (const { lift } of group.lifts) {
      const onDay = lifts.find((l) => l.groupedIn === undefined && sameLift(l.lift, lift, customLifts));
      if (onDay) chosen.push(onDay.key);
      else extras.push(lift);
    }
    onNew({ chosen, extras });
  }

  return (
    <>
      <button
        ref={newButton}
        className={rowStyles.modAdd}
        type="button"
        disabled={pending !== null}
        onClick={() => onNew({ chosen: [], extras: [] })}
      >
        New group
      </button>
      {error && (
        <p className={rowStyles.setError} role="alert">
          {error}
        </p>
      )}
      <h4 className={styles.dayPickerTitle}>Saved complexes</h4>
      {complexes === undefined && <p role="status">Loading complexes…</p>}
      {complexes === null && <p className={rowStyles.setError}>Your complexes didn&apos;t load. Try again.</p>}
      {complexes?.length === 0 && <p>You have no complexes yet. Add one in Settings → Groups.</p>}
      {complexes && complexes.length > 0 && (
        <ul className={styles.dayPickerList} aria-label="Saved complexes">
          {complexes.map((c) => (
            <li key={c.id}>
              <button
                className={styles.dayPickerItem}
                type="button"
                disabled={pending !== null}
                onClick={() => void addComplex(c)}
              >
                {c.name}
                {pending === c.id && ' …'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <h4 className={styles.dayPickerTitle}>Saved supersets and circuits</h4>
      {saved === undefined && <p role="status">Loading supersets and circuits…</p>}
      {saved === null && <p className={rowStyles.setError}>Your supersets and circuits didn&apos;t load. Try again.</p>}
      {saved?.length === 0 && <p>You have no supersets or circuits saved. Save one in Settings → Groups.</p>}
      {saved && saved.length > 0 && (
        <ul className={styles.dayPickerList} aria-label="Saved supersets and circuits">
          {saved.map((g) => (
            <li key={g.id}>
              <button
                className={styles.dayPickerItem}
                type="button"
                disabled={pending !== null}
                onClick={() => pickSaved(g)}
              >
                {g.name}: {g.lifts.map((l) => l.name).join(', ')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Whether two stored lifts are one lift: a catalog lift by any of its names, a custom lift by name or id. */
function sameLift(a: string, b: string, customLifts: readonly CustomLiftOption[]): boolean {
  if (a === b) return true;
  const x = lookupLift(a, customLifts);
  const y = lookupLift(b, customLifts);
  if (x.custom || y.custom) return x.custom !== undefined && x.custom.id === y.custom?.id;
  return x.builtIn !== undefined && x.builtIn.id === y.builtIn?.id;
}

/** **New group**: the lifts, then a complex, or a superset or circuit for this workout or every Day N. */
function NewGroupForm({
  workout,
  lifts,
  customLifts,
  offset,
  dayNumber,
  initial,
  onPair,
  onChanged,
}: {
  workout: WorkoutRef;
  lifts: readonly PickableLift[];
  customLifts: readonly CustomLiftOption[];
  offset: number | null | undefined;
  dayNumber: number | undefined;
  initial: { chosen: string[]; extras: string[] };
  onPair: (pairing: MadePairing) => void;
  onChanged: (made?: { focusKey: string; message: string }) => void;
}) {
  const [chosen, setChosen] = useState<string[]>(initial.chosen);
  const [extras, setExtras] = useState<string[]>(initial.extras);
  const [another, setAnother] = useState('');
  const [oneBar, setOneBar] = useState(false);
  const [scope, setScope] = useState<'workout' | 'every'>('workout');
  const [name, setName] = useState('');
  const [reps, setReps] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const firstField = useRef<HTMLFieldSetElement>(null);
  useEffect(() => firstField.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus(), []);

  const nameOf = (lift: string) =>
    lookupLift(lift, customLifts).custom?.name ?? lifts.find((l) => l.lift === lift)?.name ?? lift;
  // In the day's order, then the lifts added, in the order added.
  const members: (PickedMember & { name: string })[] = [
    ...lifts.filter((l) => chosen.includes(l.key)).map(({ key, lift, occurrence, name: shown }) => ({
      key,
      lift,
      ...(occurrence ? { occurrence } : {}),
      name: shown,
    })),
    // Added for the day, a lift the day doesn't have is its first occurrence.
    ...extras.map((lift) => ({ key: liftOccurrenceKey(lift, undefined), lift, name: nameOf(lift) })),
  ];
  const names = members.map((m) => m.name);
  const limits = oneBar ? COMPLEX_LIMITS.MAX_COMPONENTS : SAVED_GROUP_LIMITS.MAX_LIFTS;

  function toggle(key: string) {
    setChosen((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]));
    setError(null);
  }

  /** Adds the lift picked in the select: chosen if the day has it, else added for the day. */
  function addAnother() {
    if (another === '') return;
    const onDay = lifts.find((l) => l.groupedIn === undefined && sameLift(l.lift, another, customLifts));
    if (onDay) setChosen((list) => (list.includes(onDay.key) ? list : [...list, onDay.key]));
    else if (!extras.some((e) => sameLift(e, another, customLifts))) setExtras((list) => [...list, another]);
    setAnother('');
    setError(null);
  }

  /** Adds each lift the day doesn't have, for the day only, as + Lift does. */
  async function addExtras() {
    const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
    for (const lift of extras) {
      const body = { action: 'add' as const, lift };
      await sendWithIdempotencyKey([program, macrocycleId ?? macrocycleNum, workoutNum, body], (key) =>
        upsertLiftOverride(program, macrocycleNum, workoutNum, body, macrocycleId, key),
      );
    }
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
    const { program, macrocycleNum, workoutNum } = workout;
    setBusy(true);
    setError(null);
    try {
      if (oneBar) {
        const complexName = (name.trim() || listNames(names)).slice(0, COMPLEX_LIMITS.MAX_NAME_LENGTH);
        const components = members.map((m) => ({ lift: m.lift, reps: Number(reps[m.key] ?? '5') }));
        if (components.some((c) => !Number.isInteger(c.reps) || c.reps < 1 || c.reps > COMPLEX_LIMITS.MAX_REPS)) {
          setError(`Each lift’s reps must be a whole number from 1 to ${COMPLEX_LIMITS.MAX_REPS}.`);
          setBusy(false);
          return;
        }
        const created = await createBarbellComplex({ name: complexName, components });
        if (!created.ok) {
          setError(created.conflictMessage);
          setBusy(false);
          return;
        }
        const body = { action: 'add' as const, lift: complexLift(created.data.id) };
        await upsertLiftOverride(program, macrocycleNum, workoutNum, body, workout.macrocycleId);
        onChanged();
        return;
      }
      await addExtras();
      const message = `Grouped ${listNames(names)}.`;
      if (scope === 'every' && typeof offset === 'number') {
        const result = await createProgramDayGroup(program, {
          offset,
          lifts: members.map(({ lift, occurrence }) => ({ lift, ...(occurrence ? { occurrence } : {}) })),
        });
        if (!result.ok) {
          setError(result.conflictMessage);
          setBusy(false);
          if (extras.length > 0) onChanged();
          return;
        }
        onChanged({ focusKey: first.key, message });
        return;
      }
      onPair({ members: members.map(({ key, lift, occurrence }) => ({ key, lift, ...(occurrence ? { occurrence } : {}) })), message });
      if (extras.length > 0) onChanged({ focusKey: first.key, message });
    } catch (err) {
      logClientError(oneBar ? 'createBarbellComplex' : scope === 'every' ? 'createProgramDayGroup' : 'upsertLiftOverride', err, {
        program,
        macrocycleNum,
        workoutNum,
        lifts: members.length,
      });
      if (followMovedMacrocycle(err)) return;
      setError(writeFailureMessage(err, 'Couldn’t make the group. Try again.'));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <fieldset ref={firstField} className={rowStyles.setForm}>
        <legend>Lifts, in the order you do them</legend>
        {lifts.map((l) => (
          <label key={l.key} className={styles.complexNote}>
            <input
              type="checkbox"
              checked={chosen.includes(l.key)}
              disabled={busy || l.groupedIn !== undefined}
              onChange={() => toggle(l.key)}
            />{' '}
            {l.name}
            {l.groupedIn && ` (in ${l.groupedIn})`}
          </label>
        ))}
        {extras.map((lift) => (
          <span key={lift} className={styles.complexNote}>
            {nameOf(lift)} (added for today){' '}
            <button
              className={rowStyles.cancelBtn}
              type="button"
              disabled={busy}
              aria-label={`Don’t add ${nameOf(lift)}`}
              onClick={() => setExtras((list) => list.filter((e) => e !== lift))}
            >
              Remove
            </button>
          </span>
        ))}
        <span className={styles.complexNote}>
          <LiftSelect
            label="A lift the day doesn’t have"
            focusKey="another"
            value={another}
            storedName=""
            customLifts={customLifts}
            onChange={setAnother}
          />{' '}
          <button className={rowStyles.editBtn} type="button" disabled={busy || another === ''} onClick={addAnother}>
            Add lift
          </button>
        </span>
      </fieldset>

      <label className={styles.complexNote}>
        <input type="checkbox" checked={oneBar} disabled={busy} onChange={(e) => setOneBar(e.target.checked)} /> One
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
              value={name}
              placeholder={listNames(names)}
              maxLength={COMPLEX_LIMITS.MAX_NAME_LENGTH}
              disabled={busy}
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
                disabled={busy}
                onChange={(e) => setReps((r) => ({ ...r, [m.key]: e.target.value }))}
              />
            </label>
          ))}
          <p className={styles.complexNote}>
            Saved to your complexes in Settings → Groups, and added for today. Doesn’t change your training maxes.
          </p>
        </fieldset>
      : <fieldset className={rowStyles.setForm}>
          <legend>Pair them for</legend>
          <label className={styles.complexNote}>
            <input
              type="radio"
              name="group-scope"
              checked={scope === 'workout'}
              disabled={busy}
              onChange={() => setScope('workout')}
            />{' '}
            This workout only
          </label>
          {typeof offset === 'number' && dayNumber !== undefined && (
            <label className={styles.complexNote}>
              <input
                type="radio"
                name="group-scope"
                checked={scope === 'every'}
                disabled={busy}
                onChange={() => setScope('every')}
              />{' '}
              {`Every Day ${dayNumber} of this program`}
            </label>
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
