'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { complexSetKey, formatWeight } from '@lifting-logbook/core';
import type { CreateLiftRecordRequest, LiftRecordResponse, WeightUnit } from '@lifting-logbook/types';
import { ComplexSummary } from '@/components/complex/ComplexPlanView';
import LiveStatus from '@/components/LiveStatus';
import { useTimerRowState } from '@/components/timer/WorkoutTimerProvider';
import { createLiftRecord, deleteLiftRecord } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { selectOnFocus } from '@/lib/selectOnFocus';
import GroupCard, { COMPLEX_MAXES_NOTE } from './GroupCard';
import type { ComplexSlot, LoggedComplexSet } from './types';
import { clearDraft, readComplexDraft, writeComplexDraft } from './workoutDraftStorage';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

/**
 * A round added but not saved yet: its number, fixed when added, each component's reps, and the
 * id of each component's set once saved. A round a failure stopped part way keeps its saved
 * sets' ids, so saving again sends only the rest.
 */
interface PendingRound {
  round: number;
  reps: string[];
  saved: (string | undefined)[];
}

/**
 * The planned rounds' weights, labelled as the plan and by round, so the line doesn't read as
 * contradicting a different weight typed in the card's field (#1966).
 */
function plannedRounds(weights: readonly string[]): string {
  if (weights.every((w) => w === weights[0])) {
    return `Planned: ${weights.length} ${weights.length === 1 ? 'round' : 'rounds'} at ${weights[0]}`;
  }
  return `Planned: ${weights.map((w, i) => `round ${i + 1} at ${w}`).join(', ')}`;
}

/** Progress against the plan once a round is saved (#2023): "1 of 2 rounds done". */
function roundsDone(done: number, planned: number): string {
  return done <= planned ? `${done} of ${planned} rounds done` : `${done} rounds done`;
}

/** The logged sets by round, in order. */
function byRound(logged: readonly LoggedComplexSet[]): [number, LoggedComplexSet[]][] {
  const rounds = new Map<number, LoggedComplexSet[]>();
  for (const set of logged) rounds.set(set.complexRound, [...(rounds.get(set.complexRound) ?? []), set]);
  return [...rounds].sort(([a], [b]) => a - b).map(([round, sets]) => [round, sets.sort((a, b) => a.setNum - b.setNum)]);
}

/**
 * Logs one complex slot (#1496): one weight for the whole complex, then a round per tap, each
 * listing every lift with its reps from the definition, which can be changed before saving.
 * **Save rounds** writes one set per lift per round, tagged with the complex's name and the round,
 * where `complexSetKey` places it, clear of the lifts' own sets. Removing a logged round deletes
 * its sets. Weights are entered in lbs, as every logged set's are.
 *
 * A non-cycle workout (#1571) passes `saveSet`, which starts the workout with the first set, and
 * `onRemoved`, which keeps its own list of the workout's sets in step with removed rounds, and
 * renders the card inside a `WorkoutTimerProvider`, where **Time the rounds** starts the timer on
 * the page rather than linking to the details page. `timerLiftIndex` is the complex's place in
 * that timer's plan. The workout logger passes `onSaved` and `onRemoved` to keep the rounds saved on
 * this visit for Finish workout's complex-max reset (#1594).
 */
export default function ComplexCard({
  slot,
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  date,
  unit,
  saveSet,
  onRemoved,
  onSaved,
  onWritten,
  timerLiftIndex,
  draftKey,
  legacyDraftKey,
  saving = false,
  onSaving,
}: {
  slot: ComplexSlot;
  program: string;
  macrocycleNum: number;
  macrocycleId?: string | undefined;
  workoutNum: number;
  date: string;
  unit: WeightUnit;
  /** Writes one set; by default `createLiftRecord` into this workout. */
  saveSet?: (request: CreateLiftRecordRequest) => Promise<LiftRecordResponse>;
  /** Told of each set a removed round deletes, for a page that keeps the workout's sets. */
  onRemoved?: (id: string) => void;
  /**
   * Told of each set saved, as it saves, for a page that keeps the workout's sets: the workout
   * logger's Finish reads the rounds saved on this visit (#1594). Called from the save itself, so a
   * set whose save ends after the card has unmounted is still reported.
   */
  onSaved?: (set: LoggedComplexSet) => void;
  /**
   * Told once a save or a removal that wrote anything has ended, not per set, for a page that
   * reloads after a write so Back shows it (#1773): one reload per save, however many sets it wrote.
   */
  onWritten?: () => void;
  timerLiftIndex?: number;
  /** Where rounds added but not saved are kept on this device (#2180). Without it, they aren't. */
  draftKey?: string;
  /** The number-keyed `draftKey` from before the page had the macrocycle's id (#1198). */
  legacyDraftKey?: string | undefined;
  /**
   * Whether a save this complex's card started is still running, and told when one starts and ends.
   * The overview unmounts the card but not its save, so a card shown again waits for it.
   */
  saving?: boolean;
  onSaving?: (saving: boolean) => void;
}) {
  const timer = useTimerRowState();
  const { complex, tm, workWeights, ordinal } = slot;
  const { name, components } = complex;
  const [logged, setLogged] = useState(slot.logged);
  const [pending, setPending] = useState<PendingRound[]>([]);
  const [weight, setWeight] = useState(() => {
    const start = slot.logged[0]?.weight ?? workWeights[0];
    return start === undefined ? '' : String(start);
  });
  const [ownBusy, setBusy] = useState(false);
  const busy = ownBusy || saving;
  const [error, setError] = useState<string | null>(null);
  // What the last save, discard or removal did, for screen readers; and a request to move focus
  // off the button it took away.
  const [status, setStatus] = useState('');
  const [refocus, setRefocus] = useState(0);
  const addRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // A saved round's Remove asks first (#1949): the round it would delete, and where focus goes
  // when the asking starts (its Keep, so a second key press can't delete) or ends with Keep (its
  // Remove).
  const [confirming, setConfirming] = useState<number | null>(null);
  const [focusRound, setFocusRound] = useState<{ round: number; on: 'keep' | 'remove' } | null>(null);
  const roundButtons = useRef(new Map<string, HTMLButtonElement>());
  const keepButton = (key: string) => (el: HTMLButtonElement | null) => {
    if (el) roundButtons.current.set(key, el);
    else roundButtons.current.delete(key);
  };
  useEffect(() => {
    if (focusRound === null) return;
    roundButtons.current.get(`${focusRound.on}-${focusRound.round}`)?.focus();
  }, [focusRound]);

  // Read after mounting, since the server can't know it, and after any save still running, which
  // decides what is left. A set logged since, here or on another device, isn't staged again: its
  // round shows as saved, or as partly saved with what was saved. A complex that couldn't be read
  // (`found` false) has no lifts to fit the draft to, so it's left for the next visit.
  const [draftRead, setDraftRead] = useState(false);
  // Whether the stored draft is this card's to clear: one that doesn't fit this complex isn't.
  const hasDraft = useRef(false);
  const { found } = complex;
  const draftOf = JSON.stringify([name, ...components.map((c) => c.lift)]);
  useEffect(() => {
    if (draftKey === undefined || draftRead || saving || !found) return;
    const of: string[] = JSON.parse(draftOf);
    const lifts = of.length - 1;
    const draft = readComplexDraft(draftKey, legacyDraftKey, of);
    hasDraft.current = draft !== null;
    const staged = (draft?.rounds ?? [])
      .map(({ round, reps }) => {
        const sets = reps.map((_, j) => {
          const setNum = complexSetKey(ordinal, round, j, lifts)?.setNum;
          return slot.logged.find((s) => s.complexRound === round && s.setNum === setNum);
        });
        return { round, reps: reps.map((r, j) => String(sets[j]?.reps ?? r)), sets };
      })
      .filter((p) => p.sets.includes(undefined));
    setLogged(slot.logged);
    if (draft && staged.length > 0) {
      setPending(staged.map(({ round, reps, sets }) => ({ round, reps, saved: sets.map((s) => s?.id) })));
      const savedSet = staged.flatMap((p) => p.sets).find((s) => s !== undefined);
      setWeight(savedSet ? String(savedSet.weight) : draft.weight);
    }
    setDraftRead(true);
  }, [draftKey, legacyDraftKey, draftRead, saving, found, draftOf, ordinal, slot.logged]);
  useEffect(() => {
    if (draftKey === undefined || !draftRead) return;
    if (pending.length > 0) {
      hasDraft.current = true;
      writeComplexDraft(draftKey, {
        of: JSON.parse(draftOf),
        weight,
        rounds: pending.map(({ round, reps }) => ({ round, reps })),
      });
    } else if (hasDraft.current) {
      hasDraft.current = false;
      clearDraft(draftKey);
    }
  }, [draftKey, draftRead, draftOf, pending, weight]);

  const rounds = byRound(logged);
  const nextRound = Math.max(0, ...rounds.map(([round]) => round), ...pending.map((p) => p.round)) + 1;
  // Each round takes a set number per lift; a complex has room for as many as the numbers allow.
  const canAddRound = complexSetKey(ordinal, nextRound, components.length - 1, components.length) !== undefined;
  // A round saved part way is at one weight, so the weight holds until the round is done.
  const weightLocked = pending.some((p) => p.saved.some((id) => id !== undefined));

  useEffect(() => {
    if (refocus === 0) return;
    const add = addRef.current;
    if (add && !add.disabled) add.focus();
    else headingRef.current?.focus();
  }, [refocus]);

  // A staged round's first reps field, by round: Add moves there, above the sticky footer (#2023).
  const firstReps = useRef(new Map<number, HTMLInputElement>());
  // An object, so adding the same round number again (after a discard) moves there too.
  const [addedRound, setAddedRound] = useState<{ round: number } | null>(null);
  useEffect(() => {
    if (addedRound === null) return;
    const input = firstReps.current.get(addedRound.round);
    input?.scrollIntoView?.({ block: 'center' });
    input?.focus({ preventScroll: true });
  }, [addedRound]);

  function addRound() {
    setError(null);
    setAddedRound({ round: nextRound });
    setPending((list) => [
      ...list,
      { round: nextRound, reps: components.map((c) => String(c.reps)), saved: components.map(() => undefined) },
    ]);
  }

  function setReps(round: number, component: number, value: string) {
    setPending((list) =>
      list.map((p) => (p.round === round ? { ...p, reps: p.reps.map((r, j) => (j === component ? value : r)) } : p)),
    );
  }

  function markSaved(round: number, component: number, id: string) {
    setPending((list) =>
      list.map((p) => (p.round === round ? { ...p, saved: p.saved.map((s, j) => (j === component ? id : s)) } : p)),
    );
  }

  async function save() {
    const load = Number(weight);
    if (weight.trim() === '' || !Number.isFinite(load) || load < 0) {
      setError('Enter the weight, in lbs.');
      return;
    }
    if (pending.some((p) => p.reps.some((r) => !Number.isInteger(Number(r)) || Number(r) < 1 || r.trim() === ''))) {
      setError('Each lift’s reps must be a whole number from 1.');
      return;
    }
    setBusy(true);
    onSaving?.(true);
    setError(null);
    setStatus('');
    const done: number[] = [];
    let wrote = false;
    // Round by round, so a failure leaves the rounds not yet saved to save again. A component
    // already saved isn't sent again.
    for (const p of pending) {
      for (const [j, component] of components.entries()) {
        const key = complexSetKey(ordinal, p.round, j, components.length);
        if (!key || p.saved[j] !== undefined) continue;
        const reps = Number(p.reps[j]);
        try {
          const request: CreateLiftRecordRequest = {
            program,
            macrocycleNum,
            workoutNum,
            date,
            lift: component.lift,
            occurrence: key.occurrence,
            setNum: key.setNum,
            weight: load,
            reps,
            complex: name,
            complexRound: p.round,
          };
          const record = await (saveSet ? saveSet(request) : createLiftRecord(program, request, macrocycleId));
          const set = { id: record.id, setNum: key.setNum, weight: load, reps, lift: component.lift, complexRound: p.round };
          setLogged((list) => [...list.filter((s) => s.id !== set.id), set]);
          onSaved?.(set);
          markSaved(p.round, j, record.id);
          wrote = true;
        } catch (err) {
          logClientError(saveSet ? 'saveComplexSet' : 'createLiftRecord', err, {
            program,
            macrocycleNum,
            workoutNum,
            complex: name,
            round: p.round,
          });
          if (followMovedMacrocycle(err)) return;
          setPending((list) => list.filter((x) => !done.includes(x.round)));
          setError(writeFailureMessage(err, `Failed to save round ${p.round}. Try again.`));
          setBusy(false);
          onSaving?.(false);
          if (wrote) onWritten?.();
          return;
        }
      }
      done.push(p.round);
    }
    if (wrote) onWritten?.();
    setPending((list) => list.filter((x) => !done.includes(x.round)));
    setStatus(done.length === 1 ? `Saved round ${done[0]}.` : `Saved ${done.length} rounds.`);
    setBusy(false);
    onSaving?.(false);
    setRefocus((n) => n + 1);
  }

  function discardRound(round: number) {
    setPending((list) => list.filter((x) => x.round !== round));
    setStatus(`Discarded round ${round}.`);
    setRefocus((n) => n + 1);
  }

  function keepRound(round: number) {
    setConfirming(null);
    setStatus(`Kept round ${round}.`);
    setFocusRound({ round, on: 'remove' });
  }

  /** Escape on either of a removal's buttons keeps the round, as Keep does. */
  function escapeKeeps(e: { key: string }, round: number) {
    if (e.key === 'Escape') keepRound(round);
  }

  async function removeRound(round: number, sets: readonly LoggedComplexSet[]) {
    setConfirming(null);
    setBusy(true);
    setError(null);
    setStatus('');
    let wrote = false;
    for (const set of sets) {
      try {
        await deleteLiftRecord(program, set.id, macrocycleId);
        wrote = true;
        setLogged((list) => list.filter((s) => s.id !== set.id));
        onRemoved?.(set.id);
        // A round saved part way sends this set again if it's saved again.
        setPending((list) => list.map((p) => ({ ...p, saved: p.saved.map((id) => (id === set.id ? undefined : id)) })));
      } catch (err) {
        logClientError('deleteLiftRecord', err, { program, id: set.id, complex: name, round });
        if (followMovedMacrocycle(err)) return;
        setError(writeFailureMessage(err, `Failed to remove round ${round}. Try again.`));
        setBusy(false);
        if (wrote) onWritten?.();
        return;
      }
    }
    if (wrote) onWritten?.();
    setStatus(`Removed round ${round}.`);
    setBusy(false);
    setRefocus((n) => n + 1);
  }

  const nameOf = (lift: string) => components.find((c) => c.lift === lift)?.name ?? lift;

  /** Starts the page's timer at this complex's first round, or at the start of its plan. */
  function startTimer() {
    if (!timer) return;
    const first = timerLiftIndex === undefined ? null : timer.setIndexOf(timerLiftIndex, 'Round 1');
    if (first === null) timer.startSession();
    else timer.startAtSet(first);
  }

  return (
    // A complex is the kind of group done at one weight (#1744), on the card every group is logged on.
    <GroupCard
      id={`complex-${ordinal}-heading`}
      heading={name}
      kind="Complex"
      maxesNote={COMPLEX_MAXES_NOTE}
      headingRef={headingRef}
    >
      <ComplexSummary complex={complex} tm={tm} unit={unit} />
      {/* A timed complex is done in rounds at one weight, which the details page times (#1556). */}
      {complex.interval === undefined ?
        workWeights.length > 0 && (
          <p className={styles.complexNote}>
            {plannedRounds(workWeights.map((w) => formatWeight(w, 'lbs', unit)))}
            {rounds.length > 0 && <>. {roundsDone(rounds.length, workWeights.length)}</>}
            {pending.length > 0 && <>. {pending.length === 1 ? '1 round' : `${pending.length} rounds`} not saved yet</>}
            {/* Acknowledges a typed weight off the plan, so the plan doesn't read as overruling it (#1966). */}
            {weight.trim() !== '' && Number(weight) >= 0 && !workWeights.includes(Number(weight)) && (
              <>. You’re using {formatWeight(Number(weight), 'lbs', unit)}</>
            )}
          </p>
        )
      : (workWeights[0] !== undefined || slot.timerAvailable) && (
          <p className={styles.complexNote}>
            {workWeights[0] !== undefined && <>Rounds at {formatWeight(workWeights[0], 'lbs', unit)}. </>}
            {slot.timerAvailable &&
              (timer ?
                <button type="button" className={rowStyles.editBtn} onClick={startTimer}>
                  ▶ Time the rounds
                </button>
              : <Link href={`/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail`}>Time the rounds</Link>)}
          </p>
        )
      }
      {complex.missing.length > 0 && (
        // Says whether the missing max stops logging (#1877): it doesn't, it only leaves no weight suggested.
        <p className={styles.complexNote}>
          No training max for {complex.missing.map((m) => m.name).join(', ')}, so no weight is suggested. You can
          still log it: enter the weight you lift.
        </p>
      )}

      {complex.found && complex.missing.length === 0 && workWeights.length === 0 && logged.length === 0 && (
        // No missing max, and still nothing planned (#1912). Non-cycle workouts share this card, so no "program".
        <p className={styles.complexNote}>
          No working weight is planned for {name}, so none is suggested. You can still log it: enter the weight you
          lift.
        </p>
      )}

      {complex.found && (
        <>
          <label className={styles.complexNote}>
            Weight (lbs){' '}
            <input
              className={rowStyles.setInput}
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              aria-label={`Weight (lbs) for ${name}`}
              value={weight}
              disabled={weightLocked}
              onFocus={selectOnFocus}
              onChange={(e) => setWeight(e.target.value)}
            />
          </label>

          {rounds.length > 0 && (
            <ol className={rowStyles.setList} aria-label={`${name} logged rounds`}>
              {rounds.map(([round, sets]) => (
                <li key={round} className={`${rowStyles.setRow} ${rowStyles.setRowLogged}`}>
                  <span className={rowStyles.setSummary}>
                    Round {round}: {sets.map((s) => `${nameOf(s.lift)} × ${s.reps}`).join(', ')} at{' '}
                    {formatWeight(sets[0]?.weight ?? 0, 'lbs', unit)}
                  </span>{' '}
                  {confirming === round ? (
                    <span className={rowStyles.confirmPair}>
                      <button
                        type="button"
                        className={rowStyles.cancelBtn}
                        disabled={busy}
                        aria-label={`Confirm remove ${name} round ${round}`}
                        onClick={() => void removeRound(round, sets)}
                        onKeyDown={(e) => escapeKeeps(e, round)}
                      >
                        Confirm remove
                      </button>
                      <button
                        ref={keepButton(`keep-${round}`)}
                        type="button"
                        className={rowStyles.cancelBtn}
                        disabled={busy}
                        aria-label={`Keep ${name} round ${round}`}
                        onClick={() => keepRound(round)}
                        onKeyDown={(e) => escapeKeeps(e, round)}
                      >
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button
                      ref={keepButton(`remove-${round}`)}
                      type="button"
                      className={rowStyles.cancelBtn}
                      disabled={busy}
                      aria-label={`Remove ${name} round ${round}`}
                      onClick={() => {
                        setConfirming(round);
                        setStatus(`Remove round ${round}? Confirm remove, or Keep.`);
                        setFocusRound({ round, on: 'keep' });
                      }}
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}

          {pending.map((p) => (
            <fieldset key={p.round} className={rowStyles.setForm}>
              {/* A staged round is a draft until Save (#2023). */}
              <legend>
                Round {p.round}, {p.saved.some((id) => id !== undefined) ? 'partly saved' : 'not saved yet'}
              </legend>
              {components.map((c, j) => (
                <label key={j} className={styles.complexNote}>
                  {c.name}{' '}
                  <input
                    ref={(el) => {
                      if (j !== 0) return;
                      if (el) firstReps.current.set(p.round, el);
                      else firstReps.current.delete(p.round);
                    }}
                    className={rowStyles.setInput}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    aria-label={`${name} round ${p.round} ${c.name} reps`}
                    value={p.reps[j] ?? ''}
                    disabled={p.saved[j] !== undefined}
                    onFocus={selectOnFocus}
                    onChange={(e) => setReps(p.round, j, e.target.value)}
                  />
                </label>
              ))}
              <button
                type="button"
                className={rowStyles.cancelBtn}
                disabled={busy}
                aria-label={`Discard ${name} round ${p.round}`}
                onClick={() => discardRound(p.round)}
              >
                Discard
              </button>
            </fieldset>
          ))}

          <button
            type="button"
            ref={addRef}
            className={rowStyles.editBtn}
            disabled={busy || !canAddRound}
            onClick={addRound}
          >
            Add a round of {name}
          </button>{' '}
          {pending.length > 0 && (
            <button type="button" className={rowStyles.logBtn} disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : `Save ${name} rounds`}
            </button>
          )}
          {error && (
            <p className={rowStyles.setError} role="alert">
              {error}
            </p>
          )}
          <LiveStatus className={styles.srOnly}>{status}</LiveStatus>
        </>
      )}
    </GroupCard>
  );
}
