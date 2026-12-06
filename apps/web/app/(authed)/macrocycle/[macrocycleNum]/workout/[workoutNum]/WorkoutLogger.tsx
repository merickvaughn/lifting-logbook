'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import {
  DEFAULT_WEIGHT_INCREMENT,
  type LiftModificationResponse,
  type MissingTrainingMaxResponse,
  type WeightUnit,
} from '@lifting-logbook/types';
import {
  convertWeight,
  formatWeight,
  liftIdFor,
  liftOccurrenceKey,
  MAX_SET_NUM,
  movesLiftMax,
  offeredAddedLoad,
  proposeComplexMaxReset,
  proposeMaxReset,
  withOccurrence,
  withPlannedWeight,
} from '@lifting-logbook/core';
import {
  createLiftModification,
  createLiftRecord,
  fetchLiftModifications,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  recordBodyWeight,
  rescheduleWorkout,
  updateLiftRecord,
  upsertLiftOverride,
} from '@/lib/client-api';
import { modificationSuffix } from '@/lib/liftModifications';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { BODY_WEIGHT_UNKNOWN, liftSets, planLift } from '@lifting-logbook/view-models';
import ComplexCard from './ComplexCard';
import { CatalogPicker, ComplexPicker } from './DayEditPickers';
import MaxResetDialog, { type MaxResetRow } from './MaxResetDialog';
import MissingMaxDialog from './MissingMaxDialog';
import styles from './WorkoutLogger.module.css';
import type { ComplexSlot, LiftData, LoggedComplexSet, LoggedSet, WorkingSetData, WorkoutLoggerProps } from './types';
import {
  buildDayEditsKey,
  buildDraftKey,
  buildModificationsDraftKey,
  clearDraft,
  readDayEdits,
  readDraft,
  readModificationsDraft,
  writeDayEdits,
  writeDraft,
  writeModificationsDraft,
  type AddedSet,
  type WorkoutDayEdits,
} from './workoutDraftStorage';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * How long Finish workout waits for the missing-max read before leaving without it (#1246).
 * Shorter than the client's own timeout: the lifter is waiting on a disabled button.
 */
export const MISSING_MAX_READ_TIMEOUT_MS = 5_000;

/** `promise`, or a rejection once `ms` pass without it settling. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// A lift occurrence's identity in this workout. A program can plan one lift twice in
// a day, so the lift's name alone would give both occurrences one key, and logging a
// set on one would mark the other's logged too (#1027).
function liftKey(lift: Pick<LiftData, 'lift' | 'occurrence'>): string {
  return liftOccurrenceKey(lift.lift, lift.occurrence);
}

function setKey(lift: Pick<LiftData, 'lift' | 'occurrence'>, setNum: number): string {
  return `${liftKey(lift)}-${setNum}`;
}

// Plan loads and logged lift records are always stored in lbs; `unit` is the
// user's display preference. These format helpers convert for display only — the
// numeric value logged to the API is never converted (see
// docs/standards/training-max-precision.md).

function formatWarmUpWeight(
  totalLoad: number,
  bodyWeight: number | null,
  isBodyweightComponent: boolean,
  unit: WeightUnit,
): string {
  if (!isBodyweightComponent || bodyWeight === null) {
    return formatWeight(totalLoad, 'lbs', unit);
  }
  if (totalLoad <= bodyWeight) {
    return 'BW';
  }
  return `+${formatWeight(totalLoad - bodyWeight, 'lbs', unit)}`;
}

function formatWorkingWeight(
  totalLoad: number,
  bodyWeight: number | null,
  isBodyweightComponent: boolean,
  unit: WeightUnit,
): { display: string; value: number } {
  if (!isBodyweightComponent || bodyWeight === null) {
    return { display: formatWeight(totalLoad, 'lbs', unit), value: totalLoad };
  }
  // Rounded, so a kg-entered body weight's float noise doesn't surface raw in the pre-filled (lbs)
  // weight input. `value` stays in lbs — never the converted display number, or logging would
  // corrupt the stored weight. Finish workout reads a planned set the same way (#1608).
  const added = offeredAddedLoad(totalLoad, bodyWeight);
  return { display: `+${formatWeight(added, 'lbs', unit)}`, value: added };
}

/**
 * A logged bodyweight set as added weight, as its planned set was offered (#1628). The logger
 * stores the added load and the body weight it took off (`loggedBodyWeight`, #1613); an import
 * stores the total load, so the weigh-in on the workout's own date comes off it here. A date with
 * no weigh-in shows the total and says so, rather than borrow another date's.
 */
function formatLoggedWeight(
  record: LoggedSet,
  bodyWeight: number | null,
  isBodyweightComponent: boolean,
  unit: WeightUnit,
): string {
  if (!isBodyweightComponent) return formatWeight(record.weight, 'lbs', unit);
  if (record.loggedBodyWeight !== undefined) return `+${formatWeight(record.weight, 'lbs', unit)}`;
  if (bodyWeight === null) return `${formatWeight(record.weight, 'lbs', unit)} total, ${BODY_WEIGHT_UNKNOWN}`;
  return `+${formatWeight(offeredAddedLoad(record.weight, bodyWeight), 'lbs', unit)}`;
}

/**
 * A logged set as an answered max reset saves it (#1608): its id with the weight and reps it was
 * read at, so correcting the set after the answer has it read again.
 */
function answeredSet(record: LoggedSet): string {
  return `${record.id}|${record.weight}|${record.reps}`;
}

function modificationIds(record: LoggedSet | undefined): string[] {
  return (record?.modifications ?? []).map((m) => m.id);
}

/** `ids` with `id` toggled. Turning on one with its own max turns off any other: a set can have one. */
function toggleModification(
  ids: readonly string[],
  id: string,
  modifications: readonly Pick<LiftModificationResponse, 'id' | 'maxMode'>[],
): string[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id);
  const ownMax = (x: string) => modifications.find((m) => m.id === x)?.maxMode === 'own';
  return [...ids.filter((x) => !(ownMax(id) && ownMax(x))), id];
}

/** `byLift` with each of `lifts` set to `list(lift)`. */
function withLists(
  byLift: ReadonlyMap<string, LiftModificationResponse[] | null>,
  lifts: readonly string[],
  list: (lift: string) => LiftModificationResponse[] | null,
): ReadonlyMap<string, LiftModificationResponse[] | null> {
  const next = new Map(byLift);
  for (const lift of lifts) next.set(lift, list(lift));
  return next;
}

/**
 * The message for a write that sent modifications and got a 400, when the refreshed list shows one
 * of them was removed elsewhere (#1152); `null` for any other failure.
 *
 * `known` are the ids the stored set already carries, on an edit. The API accepts those even when
 * archived, and an archived one is never in the list, so they can't be what was removed.
 */
async function staleModificationMessage(
  err: unknown,
  sent: readonly string[],
  refresh: () => Promise<LiftModificationResponse[] | null>,
  known: readonly string[] = [],
): Promise<string | null> {
  const added = sent.filter((id) => !known.includes(id));
  // A coded 400 (`macrocycle-id-required`, `one-own-modification`) has its own message, and is
  // never about a modification removed elsewhere.
  if (added.length === 0 || !(err instanceof ApiClientError) || err.status !== 400 || err.code !== undefined) {
    return null;
  }
  const live = await refresh();
  if (!live || added.every((id) => live.some((m) => m.id === id))) return null;
  return 'A modification on this set was removed. Check the toggles and log again.';
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function BodyWeightGate({
  onSubmit,
  unit,
}: {
  onSubmit: (weight: number) => Promise<void>;
  unit: WeightUnit;
}) {
  const [input, setInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Realistic body-weight bounds are defined in lbs; convert them so the input's
  // min/max stay sensible when the preferred unit is kg.
  const minWeight = Math.round(convertWeight(50, 'lbs', unit));
  const maxWeight = Math.round(convertWeight(500, 'lbs', unit));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const weight = Number(input);
    if (!weight || weight <= 0) {
      setError('Enter a valid body weight.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit(weight);
    } catch (err) {
      logClientError('recordBodyWeight', err);
      setError('Failed to save body weight. Try again.');
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.gate}>
      <h2 className={styles.gateHeading}>Body Weight</h2>
      <p className={styles.gateHint}>
        This workout includes bodyweight lifts. Enter your weight to
        calculate added load.
      </p>
      <form className={styles.gateForm} onSubmit={handleSubmit}>
        <label className={styles.gateLabel} htmlFor="bw-input">
          Body weight ({unit})
        </label>
        <input
          id="bw-input"
          className={styles.gateInput}
          type="number"
          min={minWeight}
          max={maxWeight}
          step="0.5"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          autoFocus
        />
        {error && <p className={styles.gateError}>{error}</p>}
        <button
          className={styles.gateSubmit}
          type="submit"
          disabled={submitting}
        >
          {submitting ? 'Saving…' : 'Continue'}
        </button>
      </form>
    </div>
  );
}

/**
 * A row of toggle buttons, one per modification, each `aria-pressed`. The description of each one
 * that is on shows under the row (#1152).
 */
function ModificationToggles({
  label,
  modifications,
  active,
  disabled,
  onToggle,
  children,
}: {
  label: string;
  modifications: readonly Pick<LiftModificationResponse, 'id' | 'name' | 'description'>[];
  active: readonly string[];
  disabled?: boolean;
  onToggle: (id: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className={styles.modRow} role="group" aria-label={label}>
      {modifications.map((m) => (
        <button
          key={m.id}
          className={styles.modToggle}
          type="button"
          aria-pressed={active.includes(m.id)}
          disabled={disabled}
          onClick={() => onToggle(m.id)}
        >
          {m.name}
        </button>
      ))}
      {children}
      {modifications
        .filter((m) => m.description && active.includes(m.id))
        .map((m) => (
          <p key={m.id} className={styles.modDescription}>
            {m.description}
          </p>
        ))}
    </div>
  );
}

/** The inline **Add**: a name, created as a modification of `lift` that moves no max (#1152). */
function AddModification({
  program,
  lift,
  onAdded,
}: {
  program: string;
  lift: string;
  onAdded: (modification: LiftModificationResponse) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button className={styles.modAdd} type="button" aria-label="Add modification" onClick={() => setOpen(true)}>
        + Add
      </button>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a name.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const result = await createLiftModification({ lift, name: trimmed });
      setSubmitting(false);
      if (!result.ok) {
        setError(result.conflictMessage);
        return;
      }
      setName('');
      setOpen(false);
      onAdded(result.data);
    } catch (err) {
      logClientError('createLiftModification', err, { program, lift });
      setError(writeFailureMessage(err, 'Failed to add the modification. Try again.'));
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.modForm} onSubmit={handleSubmit}>
      <input
        className={styles.modInput}
        type="text"
        aria-label="Modification name"
        placeholder="e.g. Paused"
        maxLength={100}
        value={name}
        onChange={(e) => setName(e.target.value)}
        disabled={submitting}
        autoFocus
      />
      <button className={styles.modAdd} type="submit" aria-label="Save modification" disabled={submitting}>
        {submitting ? '…' : 'Save'}
      </button>
      <button className={styles.modAdd} type="button" onClick={() => setOpen(false)} disabled={submitting}>
        Cancel
      </button>
      {error && <p className={styles.setError}>{error}</p>}
    </form>
  );
}

function WarmUpRow({
  label,
  totalLoad,
  reps,
  bodyWeight,
  isBodyweightComponent,
  unit,
}: {
  label: string;
  totalLoad: number;
  reps: number;
  bodyWeight: number | null;
  isBodyweightComponent: boolean;
  unit: WeightUnit;
}) {
  const weightStr = formatWarmUpWeight(totalLoad, bodyWeight, isBodyweightComponent, unit);
  return (
    <li className={styles.warmUpRow}>
      <span className={styles.warmUpLabel}>{label}</span>
      <span className={styles.warmUpWeight}>
        {weightStr} × {reps}
      </span>
    </li>
  );
}

function WorkingSetRow({
  lift,
  occurrence,
  set,
  bodyWeight,
  isBodyweightComponent,
  isReadOnly,
  loggedRecord,
  isEditing,
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  date,
  unit,
  modifications,
  activeModifications,
  onRefreshModifications,
  onLogged,
  onEditStart,
  onEditSave,
  held,
  onDrop,
}: {
  lift: string;
  /** Which occurrence of `lift` in the workout (`LiftData.occurrence`); absent means 0. */
  occurrence: number | undefined;
  set: WorkingSetData;
  /** A set added past the plan, or one of a lift added for the day: it logs with `holdsMax` (#1579). */
  held: boolean;
  /** Drops the set from today's list (#1579). Offered on a set not yet logged. */
  onDrop: () => void;
  /** The lift's modifications, or `null`/absent when the fetch failed or hasn't returned (#1152). */
  modifications: readonly LiftModificationResponse[] | null | undefined;
  /** The ids toggled on, sent with a new set. */
  activeModifications: readonly string[];
  /** Fetches the lift's modifications again; `null` if that fails. */
  onRefreshModifications: () => Promise<LiftModificationResponse[] | null>;
  bodyWeight: number | null;
  isBodyweightComponent: boolean;
  isReadOnly: boolean;
  loggedRecord?: LoggedSet;
  isEditing: boolean;
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with each write (#1198). */
  macrocycleId: string | undefined;
  workoutNum: number;
  date: string;
  unit: WeightUnit;
  onLogged: (record: LoggedSet) => void;
  onEditStart: () => void;
  onEditSave: (record: LoggedSet) => void;
}) {
  const { value: defaultWeight } = formatWorkingWeight(
    set.totalLoad,
    bodyWeight,
    isBodyweightComponent,
    unit,
  );
  // Pre-fill from the logged record when entering edit mode; fall back to plan defaults for new logs.
  // The pre-filled value is always the native lbs number — the input and everything submitted stay
  // in lbs (lift records have no per-record unit); `unit` only drives the read-only ≈ hint below.
  //
  // Drafts only ever apply to the fresh "Log" form — never a read-only workout, and never an
  // edit-in-progress (editingSet resets to null on reload, so a drafted edit has no restoration
  // path). Gating on isReadOnly matters even though isReadOnly implies loggedRecord in practice
  // (page.tsx only sets it once every set is logged): WorkingSetRow doesn't itself enforce that
  // invariant, and hooks run unconditionally before the isReadOnly early-return below, so without
  // this guard an isReadOnly + unlogged row (exercised directly by the isReadOnly test in
  // WorkoutLogger.test.tsx) would still read a stray draft into unused state.
  const shouldDraft = !loggedRecord && !isReadOnly;
  const draftStorageKey = buildDraftKey(program, macrocycleNum, workoutNum, lift, set.setNum, occurrence, macrocycleId);
  // The number-keyed draft from before the page had an id, moved on first read (#1198).
  const legacyDraftKey = macrocycleId
    ? buildDraftKey(program, macrocycleNum, workoutNum, lift, set.setNum, occurrence)
    : undefined;

  // Read once, on mount.
  const [draft] = useState(() => (shouldDraft ? readDraft(draftStorageKey, legacyDraftKey) : null));
  // A toggle with its own max re-plans the set (#1153). A weight still at its plan follows the
  // new plan; one the lifter typed stays theirs. The draft says which it is, since the plan it was
  // saved under may not be the plan now; a draft from before the flag counts as typed when it
  // differs from the plan.
  const [weightTyped, setWeightTyped] = useState(
    () => !!draft && (draft.weightTyped ?? draft.weight !== String(defaultWeight)),
  );
  const [weightInput, setWeightInput] = useState(() => {
    if (draft && weightTyped) return draft.weight;
    return loggedRecord
      ? String(formatWorkingWeight(loggedRecord.weight, null, false, unit).value)
      : String(defaultWeight);
  });
  // Reps work the same way, since a `double` lift's re-plan changes them (#1211).
  const [repsTyped, setRepsTyped] = useState(() => !!draft && (draft.repsTyped ?? draft.reps !== String(set.reps)));
  const [repsInput, setRepsInput] = useState(() =>
    draft && repsTyped ? draft.reps : String(loggedRecord?.reps ?? set.reps),
  );
  const [notesInput, setNotesInput] = useState(() => draft?.notes ?? loggedRecord?.notes ?? '');
  // Adjusted during render, React's pattern for state derived from a changed prop, so the input
  // never shows the old plan for a frame.
  const [plannedWeight, setPlannedWeight] = useState(defaultWeight);
  if (plannedWeight !== defaultWeight) {
    setPlannedWeight(defaultWeight);
    if (!weightTyped && !loggedRecord) setWeightInput(String(defaultWeight));
  }
  const [plannedReps, setPlannedReps] = useState(set.reps);
  if (plannedReps !== set.reps) {
    setPlannedReps(set.reps);
    if (!repsTyped && !loggedRecord) setRepsInput(String(set.reps));
  }
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The modifications chosen while editing a logged set, reset from the set on each Edit.
  const [editModifications, setEditModifications] = useState<string[]>(() => modificationIds(loggedRecord));

  const isLogged = !!loggedRecord && !isEditing;

  function handleEditStart() {
    setEditModifications(modificationIds(loggedRecord));
    onEditStart();
  }

  function handleWeightInputChange(value: string) {
    setWeightInput(value);
    setWeightTyped(true);
    if (shouldDraft)
      writeDraft(draftStorageKey, { weight: value, reps: repsInput, notes: notesInput, weightTyped: true, repsTyped });
  }
  function handleRepsInputChange(value: string) {
    setRepsInput(value);
    setRepsTyped(true);
    if (shouldDraft)
      writeDraft(draftStorageKey, { weight: weightInput, reps: value, notes: notesInput, weightTyped, repsTyped: true });
  }
  function handleNotesInputChange(value: string) {
    setNotesInput(value);
    if (shouldDraft)
      writeDraft(draftStorageKey, { weight: weightInput, reps: repsInput, notes: value, weightTyped, repsTyped });
  }

  async function handleLog(e: React.FormEvent) {
    e.preventDefault();
    const weight = Number(weightInput);
    const reps = Number(repsInput);
    if (isNaN(weight) || weight < 0 || isNaN(reps) || reps <= 0) {
      setError('Enter valid weight and reps.');
      return;
    }
    setError(null);
    setSubmitting(true);
    // Left out when empty, so a set with no modifications sends what it always did.
    const sent = [...activeModifications];
    try {
      const record = await createLiftRecord(program, {
        program,
        macrocycleNum,
        workoutNum,
        date,
        lift,
        ...withOccurrence(occurrence),
        setNum: set.setNum,
        weight,
        reps,
        notes: notesInput || undefined,
        ...(sent.length > 0 && { modifications: sent }),
        // A planned set says what it was offered at, so Finish workout reads it against that
        // rather than a plan rebuilt later from another max or body weight (#1609).
        ...(held ? { holdsMax: true } : { plannedWeight: defaultWeight }),
        // A bodyweight lift's set logs the added load, as `formatWorkingWeight` offers it, with the
        // body weight subtracted, so the end-of-macrocycle pass adds that back (#1613).
        ...(isBodyweightComponent && bodyWeight !== null && { loggedBodyWeight: bodyWeight }),
      }, macrocycleId);
      clearDraft(draftStorageKey);
      onLogged(record);
    } catch (err) {
      logClientError('createLiftRecord', err, {
        program,
        macrocycleNum,
        workoutNum,
        lift,
        setNum: set.setNum,
      });
      // A renumbered macrocycle reloads at its new number; the draft goes with it (#1198).
      if (followMovedMacrocycle(err)) return;
      // The draft stays, so the lifter logs the same set again once the toggles are fresh.
      const stale = await staleModificationMessage(err, sent, onRefreshModifications);
      setError(stale ?? writeFailureMessage(err, 'Failed to log set. Try again.'));
      setSubmitting(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!loggedRecord) return;
    const weight = Number(weightInput);
    const reps = Number(repsInput);
    if (isNaN(weight) || weight < 0 || isNaN(reps) || reps <= 0) {
      setError('Enter valid weight and reps.');
      return;
    }
    setError(null);
    setSubmitting(true);
    // Sent only when changed, so an edit that leaves them alone sends what it always did. An
    // empty list clears them.
    const before = modificationIds(loggedRecord);
    // Limited to the toggles showing, so one removed elsewhere since Edit was clicked (and gone
    // from the refreshed list) isn't sent again with no button left to turn it off. With no list
    // there are no edit toggles, and the set's own ids stand.
    const chosen = modifications
      ? editModifications.filter((id) => editChoices.some((m) => m.id === id))
      : editModifications;
    const changed = chosen.length !== before.length || chosen.some((id) => !before.includes(id));
    const sent = changed ? chosen : [];
    try {
      const record = await updateLiftRecord(program, loggedRecord.id, {
        weight,
        reps,
        notes: notesInput || undefined,
        ...(changed && { modifications: sent }),
      }, macrocycleId);
      onEditSave(record);
    } catch (err) {
      logClientError('updateLiftRecord', err, { program, id: loggedRecord.id });
      if (followMovedMacrocycle(err)) return;
      const stale = await staleModificationMessage(err, sent, onRefreshModifications, before);
      setError(stale ?? writeFailureMessage(err, 'Failed to save changes. Try again.'));
      setSubmitting(false);
    }
  }

  // Editing shows the lift's toggles, plus any the set names that are no longer listed (archived),
  // so the lifter can take them off. None when the lift's list didn't load. A ref doesn't carry
  // its mode, so an archived one reads as `none` here; if it had its own max and the lifter turns
  // on another, the API's `one-own-modification` message says why the save failed.
  const editChoices = modifications
    ? [
        ...modifications,
        ...(loggedRecord?.modifications ?? [])
          .filter((r) => !modifications.some((m) => m.id === r.id))
          .map((r) => ({ id: r.id, name: r.name, description: '', maxMode: 'none' as const })),
      ]
    : [];

  if (isReadOnly || isLogged) {
    const displayWeight = loggedRecord
      ? formatLoggedWeight(loggedRecord, bodyWeight, isBodyweightComponent, unit)
      : formatWorkingWeight(set.totalLoad, bodyWeight, isBodyweightComponent, unit).display;
    return (
      <li className={`${styles.setRow} ${styles.setRowLogged}`}>
        <span className={styles.setNum}>Set {set.setNum}</span>
        <span className={styles.setCheck}>✓</span>
        <span className={styles.setSummary}>
          {`${displayWeight} × ${loggedRecord ? loggedRecord.reps : set.reps}`}
          {modificationSuffix(loggedRecord)}
          {set.amrap ? ' (AMRAP)' : ''}
        </span>
        {loggedRecord?.notes && (
          <span className={styles.setNotes}>{loggedRecord.notes}</span>
        )}
        {!isReadOnly && (
          <button
            className={styles.editBtn}
            type="button"
            onClick={handleEditStart}
            aria-label={`Edit set ${set.setNum}`}
          >
            Edit
          </button>
        )}
      </li>
    );
  }

  const isEdit = isEditing && !!loggedRecord;
  // A bodyweight set stored as total load is edited as the total, which the row shows as added
  // weight (#1628), so the form says which it is.
  const editsTotal = isEdit && isBodyweightComponent && loggedRecord.loggedBodyWeight === undefined;
  return (
    <li className={styles.setRow}>
      <form
        className={styles.setForm}
        onSubmit={isEdit ? handleSave : handleLog}
      >
        <span className={styles.setNum}>Set {set.setNum}</span>
        {set.amrap && <span className={styles.amrapBadge}>AMRAP</span>}
        <label className={styles.srOnly} htmlFor={`weight-${lift}-${set.setNum}`}>
          {editsTotal ? 'Total weight (lbs)' : 'Weight (lbs)'}
        </label>
        <input
          id={`weight-${lift}-${set.setNum}`}
          className={styles.setInput}
          type="number"
          min="0"
          step="2.5"
          value={weightInput}
          onChange={(e) => handleWeightInputChange(e.target.value)}
          disabled={submitting}
          aria-label={editsTotal ? 'Total weight in lbs, body weight included' : 'Weight in lbs'}
        />
        <span className={styles.inputSep}>{editsTotal ? 'lbs total ×' : 'lbs ×'}</span>
        <label className={styles.srOnly} htmlFor={`reps-${lift}-${set.setNum}`}>
          Reps
        </label>
        <input
          id={`reps-${lift}-${set.setNum}`}
          className={styles.setInput}
          type="number"
          min="0"
          step="1"
          value={repsInput}
          onChange={(e) => handleRepsInputChange(e.target.value)}
          disabled={submitting}
          aria-label="Reps"
        />
        <label className={styles.srOnly} htmlFor={`notes-${lift}-${set.setNum}`}>
          Notes (optional)
        </label>
        <input
          id={`notes-${lift}-${set.setNum}`}
          className={styles.notesInput}
          type="text"
          placeholder="Notes (optional)"
          value={notesInput}
          onChange={(e) => handleNotesInputChange(e.target.value)}
          disabled={submitting}
        />
        {isEdit && editChoices.length > 0 && (
          <ModificationToggles
            label={`Set ${set.setNum} modifications`}
            modifications={editChoices}
            active={editModifications}
            disabled={submitting}
            onToggle={(id) => setEditModifications((ids) => toggleModification(ids, id, editChoices))}
          />
        )}
        {error && <p className={styles.setError}>{error}</p>}
        <button
          className={styles.logBtn}
          type="submit"
          disabled={submitting}
        >
          {submitting ? '…' : isEdit ? 'Save' : 'Log'}
        </button>
        {isEdit && (
          <button
            className={styles.cancelBtn}
            type="button"
            onClick={() => onEditSave(loggedRecord!)}
            disabled={submitting}
          >
            Cancel
          </button>
        )}
        {!isEdit && (
          <button
            className={styles.cancelBtn}
            type="button"
            onClick={onDrop}
            disabled={submitting}
            aria-label={`Drop set ${set.setNum}`}
          >
            Drop
          </button>
        )}
        {/* Entry stays in lbs; show the preferred-unit equivalent as a read-only hint. */}
        {unit !== 'lbs' && weightInput !== '' && !isNaN(Number(weightInput)) && (
          <span className={styles.conversionHint}>
            ≈ {formatWeight(Number(weightInput), 'lbs', unit)}
          </span>
        )}
      </form>
    </li>
  );
}

function LiftView({
  lift,
  bodyWeight,
  isReadOnly,
  loggedSets,
  editingSet,
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  date,
  unit,
  modifications,
  activeModifications,
  ownMaxNote,
  onToggleModification,
  onModificationAdded,
  onRefreshModifications,
  onLogged,
  onEditStart,
  onEditSave,
  edits,
}: {
  lift: LiftData;
  /**
   * The day's changes to this lift (#1579): which of its sets are held, which are dropped, and the
   * controls that change them. Absent on a read-only workout.
   */
  edits?: {
    isHeld: (setNum: number) => boolean;
    isDropped: (setNum: number) => boolean;
    onDrop: (setNum: number) => void;
    onUndoDrop: (setNum: number) => void;
    /** Absent once the lift has as many sets as a set number allows. */
    onAddSet?: () => void;
    /** Absent on focus work, which no override reaches. */
    onSwap?: () => void;
    onRemove?: () => void;
    removing: boolean;
    /** A change to the day's lifts is still being written or loaded: Swap and Remove wait for it. */
    busy: boolean;
    error: string | null;
  };
  /** Which max an `own` toggle planned the lift from, when one is on (#1153). */
  ownMaxNote: string | null;
  bodyWeight: number | null;
  isReadOnly: boolean;
  loggedSets: Map<string, LoggedSet>;
  editingSet: string | null;
  program: string;
  macrocycleNum: number;
  macrocycleId: string | undefined;
  workoutNum: number;
  date: string;
  unit: WeightUnit;
  /** The lift's modifications; `null` when the fetch failed and absent while it runs, both hiding the toggles. */
  modifications: readonly LiftModificationResponse[] | null | undefined;
  activeModifications: readonly string[];
  onToggleModification: (id: string) => void;
  onModificationAdded: (modification: LiftModificationResponse) => void;
  onRefreshModifications: () => Promise<LiftModificationResponse[] | null>;
  onLogged: (key: string, record: LoggedSet) => void;
  onEditStart: (key: string) => void;
  onEditSave: (key: string, record: LoggedSet) => void;
}) {
  return (
    <div className={styles.liftView}>
      <h2 className={styles.liftName}>{lift.lift}</h2>
      {edits && (edits.onSwap || edits.onRemove) && (
        <div className={styles.liftActions} role="group" aria-label={`Change ${lift.lift} today`}>
          {edits.onSwap && (
            <button className={styles.editBtn} type="button" onClick={edits.onSwap} disabled={edits.busy}>
              Swap
            </button>
          )}
          {edits.onRemove && (
            <button className={styles.editBtn} type="button" onClick={edits.onRemove} disabled={edits.busy}>
              {edits.removing ? '…' : 'Remove'}
            </button>
          )}
        </div>
      )}
      {edits?.error && (
        <p className={styles.setError} role="alert">
          {edits.error}
        </p>
      )}
      {lift.focus && (
        <p className={styles.focusTag}>
          Focus work · {lift.focus.area} · {lift.focus.summary}
        </p>
      )}

      {/* The toggles apply to this occurrence's sets not yet logged (#1152). */}
      {!isReadOnly && modifications && (
        <ModificationToggles
          label={`${lift.lift} modifications`}
          modifications={modifications}
          active={activeModifications}
          onToggle={onToggleModification}
        >
          {/* Keyed, so a half-typed name or an error doesn't carry over to the next lift. */}
          <AddModification key={liftKey(lift)} program={program} lift={lift.lift} onAdded={onModificationAdded} />
        </ModificationToggles>
      )}
      {!isReadOnly && modifications === null && (
        <p className={styles.modDescription} role="status">
          Modifications didn&apos;t load, so sets log without them.
        </p>
      )}
      {/* Always rendered, so a screen reader announces the text when a toggle changes it. */}
      {!isReadOnly && (
        <p className={ownMaxNote ? styles.modDescription : styles.srOnly} role="status">
          {ownMaxNote}
        </p>
      )}

      {lift.warmUpSets.length > 0 && (
        <section className={styles.warmUpSection} aria-label="Warm-up sets">
          {lift.warmUpImplement && (
            <p className={styles.warmUpImplement}>
              Warm-up on: <strong>{lift.warmUpImplement}</strong>
            </p>
          )}
          <ul className={styles.warmUpList}>
            {lift.warmUpSets.map((s, i) => (
              <WarmUpRow
                key={i}
                label={`Warm-up ${i + 1}`}
                totalLoad={s.totalLoad}
                reps={s.reps}
                bodyWeight={bodyWeight}
                isBodyweightComponent={lift.isBodyweightComponent}
                unit={unit}
              />
            ))}
          </ul>
        </section>
      )}

      <section className={styles.workingSection} aria-label="Working sets">
        <ul className={styles.setList}>
          {lift.workingSets.map((ws) => {
            const key = setKey(lift, ws.setNum);
            if (edits?.isDropped(ws.setNum)) {
              return (
                <li key={key} className={`${styles.setRow} ${styles.setRowDropped}`}>
                  <span className={styles.setNum}>Set {ws.setNum}</span>
                  <span className={styles.setSummary}>Dropped today</span>
                  <button
                    className={styles.editBtn}
                    type="button"
                    onClick={() => edits.onUndoDrop(ws.setNum)}
                    aria-label={`Undo dropping set ${ws.setNum}`}
                  >
                    Undo
                  </button>
                </li>
              );
            }
            return (
              <WorkingSetRow
                key={key}
                lift={lift.lift}
                occurrence={lift.occurrence}
                set={ws}
                held={edits?.isHeld(ws.setNum) ?? false}
                onDrop={() => edits?.onDrop(ws.setNum)}
                bodyWeight={bodyWeight}
                isBodyweightComponent={lift.isBodyweightComponent}
                isReadOnly={isReadOnly}
                loggedRecord={loggedSets.get(key)}
                isEditing={editingSet === key}
                program={program}
                macrocycleNum={macrocycleNum}
                macrocycleId={macrocycleId}
                workoutNum={workoutNum}
                date={date}
                unit={unit}
                modifications={modifications}
                activeModifications={activeModifications}
                onRefreshModifications={onRefreshModifications}
                onLogged={(record) => onLogged(key, record)}
                onEditStart={() => onEditStart(key)}
                onEditSave={(record) => onEditSave(key, record)}
              />
            );
          })}
        </ul>
        {edits?.onAddSet && (
          <button className={styles.modAdd} type="button" onClick={edits.onAddSet}>
            + Set
          </button>
        )}
      </section>
    </div>
  );
}

function OverviewRow({
  lift,
  bodyWeight,
  loggedSets,
  unit,
  onGoTo,
}: {
  lift: LiftData;
  bodyWeight: number | null;
  loggedSets: Map<string, LoggedSet>;
  unit: WeightUnit;
  onGoTo: () => void;
}) {
  const logged = lift.workingSets.filter((ws) =>
    loggedSets.has(setKey(lift, ws.setNum)),
  ).length;
  const total = lift.workingSets.length;
  const firstWarmUp = lift.warmUpSets[0];
  return (
    <li className={styles.overviewRow}>
      <div className={styles.overviewRowHeader}>
        <strong className={styles.overviewLiftName}>{lift.lift}</strong>
        {lift.focus && <span className={styles.focusTag}>Focus · {lift.focus.area}</span>}
        <span className={styles.overviewProgress}>
          {logged}/{total} sets
        </span>
        <button className={styles.goToBtn} type="button" onClick={onGoTo}>
          {logged === total ? 'Review' : logged > 0 ? 'Resume' : 'Go to'}
        </button>
      </div>
      {firstWarmUp && (
        <p className={styles.overviewWarmUp}>
          Warm-up:{' '}
          {formatWarmUpWeight(
            firstWarmUp.totalLoad,
            bodyWeight,
            lift.isBodyweightComponent,
            unit,
          )}{' '}
          × {firstWarmUp.reps}
          {lift.warmUpSets.length > 1 ? ` (+${lift.warmUpSets.length - 1} more)` : ''}
        </p>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function WorkoutLogger({
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  date,
  lifts,
  hasBodyweightComponent,
  isReadOnly: everySetLogged,
  initialBodyWeight,
  unit,
  ownMaxes,
  complexes = [],
}: WorkoutLoggerProps) {
  const router = useRouter();

  // Editable date — initialized from the server-provided scheduled date, user can override.
  const [effectiveDate, setEffectiveDate] = useState(date);
  useEffect(() => { setEffectiveDate(date); }, [date]);
  // A failed date change on a logged workout: it's put back, and this says why.
  const [dateError, setDateError] = useState<string | null>(null);

  // Initialize loggedSets from any pre-existing records passed via server props
  const [loggedSets, setLoggedSets] = useState<Map<string, LoggedSet>>(
    () => {
      const m = new Map<string, LoggedSet>();
      for (const lift of lifts) {
        for (const ws of lift.workingSets) {
          if (ws.existing) {
            m.set(setKey(lift, ws.setNum), ws.existing);
          }
        }
      }
      return m;
    },
  );
  // A day override refreshes the page in place (#1579), and a lift swapped in brings its slot's
  // logged sets under its own name. A set logged here since the page loaded is the newer copy.
  useEffect(() => {
    setLoggedSets((prev) => {
      let next: Map<string, LoggedSet> | null = null;
      for (const lift of lifts) {
        for (const ws of lift.workingSets) {
          const key = setKey(lift, ws.setNum);
          if (ws.existing && !prev.has(key)) (next ??= new Map(prev)).set(key, ws.existing);
        }
      }
      return next ?? prev;
    });
  }, [lifts]);

  // The day's changes to the set list (#1579): sets added past the plan and sets dropped from it.
  // Read after mount, since the server render can't see this device's storage, and written on
  // each change.
  const dayEditsKey = buildDayEditsKey(program, macrocycleNum, workoutNum, macrocycleId);
  const [dayEdits, setDayEdits] = useState<WorkoutDayEdits>({ added: {}, dropped: [] });
  useEffect(() => {
    setDayEdits(readDayEdits(dayEditsKey));
  }, [dayEditsKey]);

  /** The sets added today after `lift`'s own, leaving out any whose number it now plans or logged. */
  function addedSets(lift: LiftData): AddedSet[] {
    return (dayEdits.added[liftKey(lift)] ?? []).filter(
      (a) => !lift.workingSets.some((ws) => ws.setNum === a.setNum),
    );
  }

  // The page calls a workout read-only once every set it knows of is logged, and it can't see the
  // day's changes (#1579). A workout loggable when it opened stays loggable for the visit, since a
  // change's refresh can leave every known set logged midway. So does one with an added set still
  // to log.
  const [openedLoggable] = useState(!everySetLogged);
  const isReadOnly =
    everySetLogged &&
    !openedLoggable &&
    !lifts.some((l) => addedSets(l).some((a) => !loggedSets.has(setKey(l, a.setNum))));
  const [editingSet, setEditingSet] = useState<string | null>(null);
  const [currentLiftIdx, setCurrentLiftIdx] = useState(0);
  const [viewMode, setViewMode] = useState<'per-lift' | 'overview'>('per-lift');
  // Finish workout's missing-max read is in flight, then its answer (#1246).
  const [finishing, setFinishing] = useState(false);
  const [missingMaxes, setMissingMaxes] = useState<MissingTrainingMaxResponse[] | null>(null);
  // Finish workout's training-max reset offer, before the missing-max one (#1580).
  const [maxResets, setMaxResets] = useState<MaxResetRow[] | null>(null);
  // Each complex slot's logged sets, by its ordinal, once a set is saved or removed on its card, so
  // the reset reads the rounds saved on this visit and a card the overview remounted shows them (#1594).
  const [complexLogged, setComplexLogged] = useState<ReadonlyMap<number, LoggedComplexSet[]>>(new Map());
  function updateComplexLogged(slot: ComplexSlot, update: (sets: LoggedComplexSet[]) => LoggedComplexSet[]) {
    setComplexLogged((prev) => new Map(prev).set(slot.ordinal, update(prev.get(slot.ordinal) ?? slot.logged)));
  }
  // A late answer to that read, after the lifter has gone elsewhere, must not navigate them.
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);
  // initialBodyWeight is non-null (and in lbs) when the server found a same-day body weight entry.
  const [bodyWeight, setBodyWeight] = useState<number | null>(initialBodyWeight);
  // Asked whenever the workout has a bodyweight lift and no body weight, including one a swap or
  // + Lift brings in: without it the logger would offer the total load as the added load (#1608).
  const needsBodyWeight = hasBodyweightComponent && !isReadOnly && bodyWeight === null;

  async function handleBodyWeightSubmit(weight: number) {
    // The gate collects body weight in the preferred unit, and body-weight records
    // persist a per-record unit, so save it as entered. Keep the in-memory bodyWeight
    // in lbs, though — every added-load calculation subtracts it from an lbs plan load.
    await recordBodyWeight({
      date: effectiveDate,
      weight,
      unit,
    });
    setBodyWeight(convertWeight(weight, unit, 'lbs'));
  }

  // Each lift's modifications by lift name, read client-side so a stale toggle can refresh
  // without a reload (#1152). `null` means the fetch failed: the toggles hide and sets still log.
  // A lift is absent until its fetch returns.
  const [modificationsByLift, setModificationsByLift] = useState<
    ReadonlyMap<string, LiftModificationResponse[] | null>
  >(new Map());
  // The toggles the lifter changed, by lift occurrence. One not changed starts from a toggle saved
  // on this device since the occurrence's last log, then its last logged set, then off
  // (`startingModifications`).
  const [toggled, setToggled] = useState<ReadonlyMap<string, string[]>>(new Map());
  // False for the server render and the first client one, which must match it (`ownMaxFor`).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // One read for every lift in the workout (#1242), so a failure marks them all `null`. A read-only
  // workout shows no toggles, so it reads nothing.
  const liftNames = [...new Set(lifts.map((l) => l.lift))].join('\n');
  useEffect(() => {
    const names = liftNames.split('\n').filter(Boolean);
    if (isReadOnly || names.length === 0) return;
    let cancelled = false;
    fetchLiftModificationsByLift(names).then(
      (byLift) => {
        // A name missing from the response reads as a failed read, not as a lift with none.
        if (!cancelled) setModificationsByLift((prev) => withLists(prev, names, (lift) => byLift[lift] ?? null));
      },
      (err: unknown) => {
        // A string, since the beacon keeps only scalar context values.
        logClientError('fetchLiftModificationsByLift', err, { program, lifts: names.join(', ') });
        if (!cancelled) setModificationsByLift((prev) => withLists(prev, names, () => null));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isReadOnly, liftNames, program]);

  async function refreshModifications(lift: string): Promise<LiftModificationResponse[] | null> {
    try {
      const list = await fetchLiftModifications(lift);
      setModificationsByLift((prev) => new Map(prev).set(lift, list));
      return list;
    } catch (err) {
      // The toggles already showing stay; the set's own error says it didn't log.
      logClientError('fetchLiftModifications', err, { program, lift });
      return null;
    }
  }

  function modificationsDraftKey(lift: LiftData): string {
    return buildModificationsDraftKey(program, macrocycleNum, workoutNum, lift.lift, lift.occurrence, macrocycleId);
  }

  // The saved toggle comes first: logging a set clears it (`handleLogged`), so one that's left was
  // changed after the occurrence's last log on this device. The draft is local, so a set logged
  // since on another device doesn't clear it, and this device's toggle still wins.
  function startingModifications(lift: LiftData): string[] {
    const saved = readModificationsDraft(modificationsDraftKey(lift));
    if (saved) return saved;
    const lastLogged = [...lift.workingSets]
      .reverse()
      .map((ws) => loggedSets.get(setKey(lift, ws.setNum)))
      .find((record) => record !== undefined);
    // Nothing logged yet: the slot's start-on list, then off (#1155).
    return lastLogged ? modificationIds(lastLogged) : lift.startOn ?? [];
  }

  /**
   * The ids on for a lift occurrence's next set, limited to the modifications still listed. Until
   * the list loads the toggles are hidden and can't have changed, so a set logged then takes the
   * ids it starts from as they are, and the API checks them. That can carry an archived one the
   * loaded list would drop (the API accepts it, as it does on an edit); the next set, once the list
   * is in, drops it. A failed fetch sends none, and says so.
   */
  function activeModifications(lift: LiftData): string[] {
    const listed = modificationsByLift.get(lift.lift);
    if (listed === null) return [];
    const chosen = toggled.get(liftKey(lift)) ?? startingModifications(lift);
    return listed === undefined ? chosen : chosen.filter((id) => listed.some((m) => m.id === id));
  }

  /** The modification with its own max that's on for a lift occurrence, if any (at most one is). */
  function ownModification(lift: LiftData): LiftModificationResponse | undefined {
    const active = activeModifications(lift);
    return modificationsByLift.get(lift.lift)?.find((m) => m.maxMode === 'own' && active.includes(m.id));
  }

  /**
   * The lift as it plans now (#1153): from an `own` modification's max when one is on and has a
   * max, otherwise as the page planned it, from the lift's. Only the sets not yet logged change;
   * a logged one shows what it recorded. A lift with no spec row (focus work, an added lift) keeps
   * its sets.
   */
  function planned(lift: LiftData): LiftData {
    const ownMax = ownMaxFor(lift);
    if (!lift.plan || ownMax === undefined) return lift;
    const { warmUpSets, workSets } = liftSets(
      planLift(lift.plan.spec, lift.plan.liftMax, { ownMax, progression: lift.plan.progression }),
    );
    return {
      ...lift,
      warmUpSets,
      // A `double` lift re-plans its reps as well as its load (#1211).
      workingSets: lift.workingSets.map((ws) => {
        const p = workSets.find((w) => w.setNum === ws.setNum);
        return p ? { ...ws, totalLoad: p.totalLoad, reps: p.reps } : ws;
      }),
    };
  }

  /**
   * The own max the lift plans from, if any. Before the lift's list loads, the ids it starts from
   * are already what a set logs, so one of them with a max plans the set: the page reads maxes
   * only for modifications whose mode is `own`. Without this, a set logged in that window would
   * send the modification with the lift's weight, and start its max from it. Not before mount,
   * since those ids can come from this device's storage, which the server render can't read.
   */
  function ownMaxFor(lift: LiftData): number | undefined {
    if (modificationsByLift.get(lift.lift) === undefined) {
      if (!mounted) return undefined;
      const id = activeModifications(lift).find((m) => ownMaxes?.[m] !== undefined);
      return id === undefined ? undefined : ownMaxes?.[id];
    }
    const own = ownModification(lift);
    return own ? ownMaxes?.[own.id] : undefined;
  }

  /** Says which max the lift planned from while an `own` toggle is on, and why when it's the lift's. */
  function ownMaxNote(lift: LiftData): string | null {
    const own = ownModification(lift);
    if (!own || !lift.plan) return null;
    if (ownMaxes === null) return `${own.name}'s own max didn't load, so this plans from ${lift.lift}'s.`;
    if (ownMaxes[own.id] === undefined) {
      return `${own.name} has no max of its own yet, so this plans from ${lift.lift}'s. Sets logged with it start one when maxes next move.`;
    }
    return `Planned from ${own.name}'s own max.`;
  }

  function setActiveModifications(lift: LiftData, ids: string[]) {
    setToggled((prev) => new Map(prev).set(liftKey(lift), ids));
    writeModificationsDraft(modificationsDraftKey(lift), ids);
  }

  function handleToggleModification(lift: LiftData, id: string) {
    setActiveModifications(lift, toggleModification(activeModifications(lift), id, modificationsByLift.get(lift.lift) ?? []));
  }

  // A modification added mid-workout joins the lift's list and is turned on for this occurrence.
  // Both updates are functional: the create ran while the toggles stayed usable, so a toggle or a
  // refresh that landed meanwhile is built on, not undone. Strict Mode runs the toggles' updater
  // twice, and the second run reads the draft the first one wrote, so it turns the new one on
  // rather than flipping it: both runs end with it on.
  function handleModificationAdded(lift: LiftData, modification: LiftModificationResponse) {
    // A refresh that landed first may already list it, so it replaces any copy rather than doubling.
    setModificationsByLift((prev) =>
      new Map(prev).set(lift.lift, [...(prev.get(lift.lift) ?? []).filter((m) => m.id !== modification.id), modification]),
    );
    const key = liftKey(lift);
    const listed = [...(modificationsByLift.get(lift.lift) ?? []), modification];
    setToggled((prev) => {
      const without = (prev.get(key) ?? startingModifications(lift)).filter((id) => id !== modification.id);
      const ids = toggleModification(without, modification.id, listed);
      writeModificationsDraft(modificationsDraftKey(lift), ids);
      return new Map(prev).set(key, ids);
    });
  }

  function handleLogged(lift: LiftData, key: string, record: LoggedSet) {
    // The logged set now holds the toggles, so a reload starts from it (`startingModifications`).
    // A toggle changed while the log was in flight differs from the set, and stays saved.
    const draftKey = modificationsDraftKey(lift);
    const saved = readModificationsDraft(draftKey);
    const logged = modificationIds(record);
    if (saved && saved.length === logged.length && saved.every((id) => logged.includes(id))) clearDraft(draftKey);
    setLoggedSets((prev) => new Map(prev).set(key, record));
    setEditingSet(null);
  }

  function handleEditStart(key: string) {
    setEditingSet(key);
  }

  function handleEditSave(key: string, record: LoggedSet) {
    // An edit keeps the set under the lift it was stored under, which the saved record doesn't say (#1608).
    setLoggedSets((prev) => {
      const storedLift = prev.get(key)?.storedLift;
      return new Map(prev).set(key, storedLift === undefined ? record : { ...record, storedLift });
    });
    setEditingSet(null);
  }

  function changeDayEdits(change: (prev: WorkoutDayEdits) => WorkoutDayEdits) {
    setDayEdits((prev) => {
      const next = change(prev);
      writeDayEdits(dayEditsKey, next);
      return next;
    });
  }

  /** The lift with the sets added today after its own, once each: a logged one is already there. */
  function withAddedSets(lift: LiftData): LiftData {
    const added = addedSets(lift);
    if (added.length === 0) return lift;
    return {
      ...lift,
      workingSets: [...lift.workingSets, ...added.map((a) => ({ ...a, amrap: false }))],
    };
  }

  /** The lift as the logger shows it: today's added sets, planned as it plans now. */
  function shown(lift: LiftData): LiftData {
    return planned(withAddedSets(lift));
  }

  /** A set dropped from today's list. One logged since, here or elsewhere, counts as logged. */
  function isDropped(lift: LiftData, setNum: number): boolean {
    const key = setKey(lift, setNum);
    return !loggedSets.has(key) && dayEdits.dropped.includes(key);
  }

  /**
   * The lift's sets still to log or logged today: the dropped ones left out. Unplanned, since
   * planning keeps set numbers and these are read for them.
   */
  function liveSets(lift: LiftData): WorkingSetData[] {
    return withoutDropped(lift, withAddedSets(lift)).workingSets;
  }

  /** `shown`, a version of `lift`, without the sets dropped from `lift` today. */
  function withoutDropped(lift: LiftData, shown: LiftData): LiftData {
    return { ...shown, workingSets: shown.workingSets.filter((ws) => !isDropped(lift, ws.setNum)) };
  }

  /**
   * A set that moves no max on its own (#1579): any set of a lift added for the day, and a set
   * added past the plan. A planned set is never held, even if an added one once had its number.
   * Finish workout is where either can (#1580).
   */
  function isHeld(lift: LiftData, setNum: number): boolean {
    return lift.added === true || addedSets(lift).some((a) => a.setNum === setNum);
  }

  /** The next set number for `lift`, or `undefined` once it would pass what a set can be numbered. */
  function nextSetNum(lift: LiftData): number | undefined {
    const next = Math.max(0, ...shown(lift).workingSets.map((ws) => ws.setNum)) + 1;
    return next <= MAX_SET_NUM ? next : undefined;
  }

  /** Adds a set after the lift's last, prefilled from it: what was logged, or else what was planned. */
  function handleAddSet(lift: LiftData) {
    const setNum = nextSetNum(lift);
    if (setNum === undefined) return;
    const last = shown(lift).workingSets.at(-1);
    const logged = last && loggedSets.get(setKey(lift, last.setNum));
    // A bodyweight lift logs the added load and plans the total.
    const bodyLoad = lift.isBodyweightComponent && bodyWeight !== null ? bodyWeight : 0;
    const prefill = logged
      ? { totalLoad: logged.weight + bodyLoad, reps: logged.reps }
      : { totalLoad: last?.totalLoad ?? 0, reps: last?.reps ?? 0 };
    const key = liftKey(lift);
    changeDayEdits((prev) => ({
      ...prev,
      added: { ...prev.added, [key]: [...(prev.added[key] ?? []), { setNum, ...prefill }] },
    }));
  }

  function handleDrop(lift: LiftData, setNum: number) {
    const key = setKey(lift, setNum);
    changeDayEdits((prev) => (prev.dropped.includes(key) ? prev : { ...prev, dropped: [...prev.dropped, key] }));
  }

  function handleUndoDrop(lift: LiftData, setNum: number) {
    const key = setKey(lift, setNum);
    changeDayEdits((prev) => ({ ...prev, dropped: prev.dropped.filter((k) => k !== key) }));
  }

  // Swap, + Lift and + Complex open one picker at a time; Remove writes at once (#1579).
  const [picker, setPicker] = useState<{ kind: 'swap'; lift: LiftData } | { kind: 'lift' } | { kind: 'complex' } | null>(
    null,
  );
  const swapping = picker?.kind === 'swap' ? picker.lift : null;
  const [removing, setRemoving] = useState<string | null>(null);
  const [liftActionError, setLiftActionError] = useState<{ key: string; message: string } | null>(null);
  // The page reloading with a change just written: the lifts on screen are the old ones until it ends.
  const [refreshing, startRefresh] = useTransition();
  const workoutRef = { program, macrocycleNum, macrocycleId, workoutNum };

  /** A change to the day's lifts was written: close its picker and reload the page with it. */
  function handleDayChanged() {
    setPicker(null);
    startRefresh(() => router.refresh());
  }

  /** The set and toggle drafts of a lift leaving the workout, which Finish workout no longer reaches. */
  function clearLiftDrafts(lift: LiftData) {
    clearDraft(modificationsDraftKey(lift));
    for (const ws of withAddedSets(lift).workingSets) {
      clearDraft(buildDraftKey(program, macrocycleNum, workoutNum, lift.lift, ws.setNum, lift.occurrence, macrocycleId));
      clearDraft(buildDraftKey(program, macrocycleNum, workoutNum, lift.lift, ws.setNum, lift.occurrence));
    }
  }

  function handleSwapped(lift: LiftData) {
    clearLiftDrafts(lift);
    handleDayChanged();
  }

  async function handleRemoveLift(lift: LiftData) {
    const key = liftKey(lift);
    setRemoving(key);
    setLiftActionError(null);
    try {
      await upsertLiftOverride(program, macrocycleNum, workoutNum, { action: 'remove', lift: lift.lift }, macrocycleId);
      clearLiftDrafts(lift);
      handleDayChanged();
    } catch (err) {
      logClientError('upsertLiftOverride', err, { action: 'remove', program, macrocycleNum, workoutNum, lift: lift.lift });
      if (followMovedMacrocycle(err)) return;
      setLiftActionError({ key, message: writeFailureMessage(err, `Failed to remove ${lift.lift}. Try again.`) });
    } finally {
      setRemoving(null);
    }
  }

  // Every planned set logged, leaving out the ones dropped today and taking in the ones added.
  // Focus sets (#1060) don't hold up finishing: focus work is extra, and a lifter who skips it
  // today still finishes the workout.
  const plannedLifts = lifts.filter((l) => !l.focus);
  const allLogged =
    plannedLifts.some((l) => liveSets(l).length > 0) &&
    plannedLifts.every((l) => liveSets(l).every((ws) => loggedSets.has(setKey(l, ws.setNum))));

  /**
   * The training-max resets Finish workout offers (#1580): one per lift whose working sets changed
   * today, with the ids of the logged sets its answer holds. Only a lift the page gave a
   * `resetBasis` is read (it leaves out the lifts whose max this can't speak for), and only its
   * sets that move its own max, as `updateMaxes` reads them. A lift already answered for offers
   * nothing: its planned sets hold the max, or this device saved every set it reads, at the weight
   * and reps it reads, as answered (an added lift's sets are held as logged, so they can't say so,
   * #1608).
   *
   * A planned set is compared with the weight it was offered at, stored with it (#1609). One logged
   * before that was stored is compared with today's plan on a visit that opened loggable, and read
   * as planned on a visit that opened fully logged, whose plan is rebuilt from today's max.
   *
   * A bodyweight lift is read in total load, so it needs the day's body weight. A swapped-in lift
   * reads only the sets stored under it: one logged under the slot's earlier lift moves that
   * lift's max (#1608).
   *
   * After the lifts, one per complex whose own max its rounds today speak for (#1594), from the
   * slots the page gave a `resetBasis`: a complex planned twice is asked about once, from the first
   * slot whose rounds propose a max. Its answer holds one set of the heaviest round. Complex sets
   * move no max either way, so that held set only marks the complex answered for.
   */
  function maxResetRows(): MaxResetRow[] {
    // A complex set stores no weight it was offered at, so a visit to a fully logged workout, whose
    // plan is rebuilt from today's max, can't tell a changed round: only its lifts are read (#1609).
    if (!openedLoggable) return liftResetRows();
    const setsOf = (slot: ComplexSlot) => complexLogged.get(slot.ordinal) ?? slot.logged;
    const asked = new Set(
      complexes.flatMap((slot) => (slot.resetBasis && setsOf(slot).some((s) => s.holdsMax) ? [slot.resetBasis.complexId] : [])),
    );
    const complexRows: MaxResetRow[] = [];
    for (const slot of complexes) {
      const basis = slot.resetBasis;
      if (!basis || asked.has(basis.complexId)) continue;
      const sets = setsOf(slot);
      const proposal = proposeComplexMaxReset({ ...basis, logged: sets.map((s) => s.weight) });
      const marker = proposal && sets.find((s) => s.weight === proposal.topWeight);
      if (!proposal || !marker) continue;
      asked.add(basis.complexId);
      complexRows.push({
        ...proposal,
        lift: slot.complex.name,
        complexId: basis.complexId,
        recordIds: [marker.id],
        readSets: [],
      });
    }
    return [...liftResetRows(), ...complexRows];
  }

  function liftResetRows(): MaxResetRow[] {
    const answered = new Set(dayEdits.answered);
    return lifts.flatMap((lift) => {
      const basis = lift.resetBasis;
      if (lift.focus || !basis) return [];
      if (lift.isBodyweightComponent && bodyWeight === null) return [];
      const planned = new Set(basis.planned.map((p) => p.setNum));
      const modes = new Map((modificationsByLift.get(lift.lift) ?? []).map((m) => [m.id, m.maxMode]));
      const counted = liveSets(lift).flatMap((ws) => {
        const record = loggedSets.get(setKey(lift, ws.setNum));
        const moves =
          record &&
          record.storedLift === undefined &&
          movesLiftMax({ modifications: modificationIds(record), occurrence: lift.occurrence }, modes);
        return record && moves ? [{ setNum: ws.setNum, record }] : [];
      });
      if (!lift.added && counted.some(({ setNum, record }) => planned.has(setNum) && record.holdsMax)) return [];
      if (counted.length > 0 && counted.every(({ record }) => answered.has(answeredSet(record)))) return [];
      const proposal = proposeMaxReset({
        ...basis,
        lift: lift.lift,
        added: lift.added === true,
        ...(lift.isBodyweightComponent && bodyWeight !== null && { bodyWeight }),
        logged: counted.map(({ setNum, record }) => {
          const plannedWeight =
            record.plannedWeight ?? (!openedLoggable && planned.has(setNum) ? record.weight : undefined);
          return { setNum, weight: record.weight, reps: record.reps, ...withPlannedWeight(plannedWeight) };
        }),
      });
      // Sets already held, added past the plan or on an added lift, need no second write.
      const recordIds = counted.filter(({ setNum }) => !isHeld(lift, setNum)).map(({ record }) => record.id);
      // An answer that holds no set leaves nothing on the server to say it was given, so this device
      // saves the sets it read instead (#1608).
      const readSets = recordIds.length === 0 ? counted.map(({ record }) => answeredSet(record)) : [];
      return proposal ? [{ ...proposal, recordIds, readSets }] : [];
    });
  }

  /**
   * Saves the sets an answered reset read, so finishing again doesn't ask about them (#1608). It adds
   * to what Finish workout saved, which has dropped today's added sets, and not to the state: once
   * Finish is clicked the logger only leaves, so nothing reads or writes the day edits from it again.
   */
  function rememberAnswer(row: MaxResetRow) {
    if (row.readSets.length === 0) return;
    const saved = readDayEdits(dayEditsKey);
    writeDayEdits(dayEditsKey, { ...saved, answered: [...new Set([...(saved.answered ?? []), ...row.readSets])] });
  }

  // Per-set clearDraft (in WorkingSetRow's handleLog) can't reach a draft written on a
  // different tab/device than the one that logged the set — sweep the whole workout's
  // drafts here as a backstop before leaving the page.
  function handleFinishWorkout() {
    for (const l of lifts) clearLiftDrafts(l);
    // An added set is logged or left by now. A dropped one is kept, since nothing else records it,
    // so the workout shows it dropped when the lifter comes back (#1579), and so are the sets an
    // answered reset read (#1608).
    const { dropped, answered } = dayEdits;
    if (dropped.length > 0 || answered) writeDayEdits(dayEditsKey, { added: {}, dropped, ...(answered && { answered }) });
    else clearDraft(dayEditsKey);
    // First, for each lift changed today, ask whether its training max follows what was lifted (#1580).
    const resets = maxResetRows();
    if (resets.length > 0) setMaxResets(resets);
    else askForMissingMaxes();
  }

  function askForMissingMaxes() {
    // Before leaving, offer to set up a training max for a lift this workout logged that plans
    // from one and has none (#1246). Finishing is never held up: no such lift, or a failed or
    // slow read, navigates at once.
    const asked = [
      ...new Set(
        lifts
          .filter((l) => !l.focus && l.progressionRule?.type !== 'manual')
          .filter((l) => l.workingSets.some((ws) => loggedSets.has(setKey(l, ws.setNum))))
          .map((l) => l.lift),
      ),
    ];
    if (asked.length === 0) {
      leaveWorkout();
      return;
    }
    setFinishing(true);
    withTimeout(fetchMissingTrainingMaxes(program, asked), MISSING_MAX_READ_TIMEOUT_MS).then(
      (list) => {
        if (unmounted.current) return;
        const ask = list.filter((m) => !m.dismissed);
        if (ask.length > 0) setMissingMaxes(ask);
        else leaveWorkout();
      },
      (err: unknown) => {
        logClientError('fetchMissingTrainingMaxes', err, { program, source: 'workout' });
        if (!unmounted.current) leaveWorkout();
      },
    );
  }

  function leaveWorkout() {
    router.push(`/macrocycle/${macrocycleNum}`);
  }

  // The missing-max row steps by the lift's own increment, as its plan does.
  function stepFor(liftId: string): number {
    return lifts.find((l) => liftIdFor(l.lift) === liftId)?.progressionRule?.increment ?? DEFAULT_WEIGHT_INCREMENT;
  }

  const finishDialog = maxResets ? (
    <MaxResetDialog
      program={program}
      macrocycleId={macrocycleId}
      proposals={maxResets}
      unit={unit}
      onAnswered={rememberAnswer}
      onDone={() => {
        setMaxResets(null);
        askForMissingMaxes();
      }}
    />
  ) : missingMaxes ? (
    <MissingMaxDialog program={program} missing={missingMaxes} unit={unit} stepFor={stepFor} onDone={leaveWorkout} />
  ) : null;

  // Body weight gate
  if (needsBodyWeight) {
    return <BodyWeightGate onSubmit={handleBodyWeightSubmit} unit={unit} />;
  }

  // A lift removed for the day can leave the index past the end once the page refreshes.
  const liftIdx = Math.min(currentLiftIdx, Math.max(lifts.length - 1, 0));
  const currentLift = lifts[liftIdx];
  const next = lifts[liftIdx + 1];
  const nextLift = next && planned(next);

  // Overview mode
  if (viewMode === 'overview') {
    return (
      <div className={styles.container}>
        <header className={styles.header}>
          <h1 className={styles.screenTitle}>Workout {workoutNum}</h1>
          <button
            className={styles.viewToggle}
            type="button"
            aria-label="Switch to per-lift view"
            onClick={() => setViewMode('per-lift')}
          >
            ✕
          </button>
        </header>
        <ul className={styles.overviewList}>
          {lifts.map((lift, i) => (
            <OverviewRow
              key={liftKey(lift)}
              lift={withoutDropped(lift, shown(lift))}
              bodyWeight={bodyWeight}
              loggedSets={loggedSets}
              unit={unit}
              onGoTo={() => {
                setCurrentLiftIdx(i);
                setViewMode('per-lift');
              }}
            />
          ))}
        </ul>
        {allLogged && (
          <button
            className={styles.finishBtn}
            type="button"
            onClick={handleFinishWorkout}
            disabled={finishing}
          >
            {finishing ? 'Finishing…' : 'Finish workout'}
          </button>
        )}
        {finishDialog}
      </div>
    );
  }

  // Per-lift view
  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.screenTitle}>Workout {workoutNum}</h1>
        <button
          className={styles.viewToggle}
          type="button"
          aria-label="Switch to overview"
          onClick={() => setViewMode('overview')}
        >
          ⊞
        </button>
      </header>

      <div className={styles.dateRow}>
        <label className={styles.dateLabel} htmlFor="workout-date">
          Date
        </label>
        <input
          id="workout-date"
          className={styles.dateInput}
          type="date"
          value={effectiveDate}
          onChange={(e) => {
            const newDate = e.target.value;
            const prevDate = effectiveDate;
            setEffectiveDate(newDate);
            setDateError(null);
            if (isReadOnly) {
              rescheduleWorkout(program, macrocycleNum, workoutNum, newDate, macrocycleId).catch((err) => {
                logClientError('rescheduleWorkout', err, { program, macrocycleNum, workoutNum });
                if (followMovedMacrocycle(err)) return;
                setEffectiveDate(prevDate);
                setDateError(writeFailureMessage(err, 'Failed to change the date. Try again.'));
              });
            }
          }}
        />
        {dateError && <p className={styles.setError}>{dateError}</p>}
      </div>

      {/* Navigation dots */}
      <nav className={styles.navDots} aria-label="Lift navigation">
        {lifts.map((lift, i) => {
          const liftLogged = liveSets(lift).every((ws) =>
            loggedSets.has(setKey(lift, ws.setNum)),
          );
          return (
            <button
              key={liftKey(lift)}
              className={`${styles.dot} ${i === liftIdx ? styles.dotActive : ''} ${liftLogged ? styles.dotDone : ''}`}
              type="button"
              aria-label={`Go to ${lift.lift}`}
              aria-current={i === liftIdx ? 'true' : undefined}
              onClick={() => setCurrentLiftIdx(i)}
            />
          );
        })}
      </nav>

      {/* Current lift */}
      {currentLift && (
        <LiftView
          lift={shown(currentLift)}
          edits={
            isReadOnly
              ? undefined
              : {
                  isHeld: (setNum) => isHeld(currentLift, setNum),
                  isDropped: (setNum) => isDropped(currentLift, setNum),
                  onDrop: (setNum) => handleDrop(currentLift, setNum),
                  onUndoDrop: (setNum) => handleUndoDrop(currentLift, setNum),
                  ...(nextSetNum(currentLift) !== undefined && { onAddSet: () => handleAddSet(currentLift) }),
                  ...(!currentLift.focus && {
                    onSwap: () => setPicker({ kind: 'swap', lift: currentLift }),
                    onRemove: () => void handleRemoveLift(currentLift),
                  }),
                  removing: removing === liftKey(currentLift),
                  busy: removing !== null || refreshing,
                  error: liftActionError?.key === liftKey(currentLift) ? liftActionError.message : null,
                }
          }
          bodyWeight={bodyWeight}
          isReadOnly={isReadOnly}
          loggedSets={loggedSets}
          editingSet={editingSet}
          program={program}
          macrocycleNum={macrocycleNum}
          macrocycleId={macrocycleId}
          workoutNum={workoutNum}
          date={effectiveDate}
          unit={unit}
          modifications={modificationsByLift.get(currentLift.lift)}
          activeModifications={activeModifications(currentLift)}
          ownMaxNote={ownMaxNote(currentLift)}
          onToggleModification={(id) => handleToggleModification(currentLift, id)}
          onModificationAdded={(modification) => handleModificationAdded(currentLift, modification)}
          onRefreshModifications={() => refreshModifications(currentLift.lift)}
          onLogged={(key, record) => handleLogged(currentLift, key, record)}
          onEditStart={handleEditStart}
          onEditSave={handleEditSave}
        />
      )}

      {!isReadOnly && (
        <div className={styles.dayActions} role="group" aria-label="Change today's workout">
          <button
            className={styles.modAdd}
            type="button"
            disabled={refreshing}
            onClick={() => setPicker({ kind: 'lift' })}
          >
            + Lift
          </button>
          <button
            className={styles.modAdd}
            type="button"
            disabled={refreshing}
            onClick={() => setPicker({ kind: 'complex' })}
          >
            + Complex
          </button>
        </div>
      )}
      {refreshing && <p role="status">Updating today&apos;s workout…</p>}
      {swapping && (
        <CatalogPicker
          key={liftKey(swapping)}
          workout={workoutRef}
          replacing={swapping.lift}
          onChanged={() => handleSwapped(swapping)}
          onClose={() => setPicker(null)}
        />
      )}
      {picker?.kind === 'lift' && (
        <CatalogPicker workout={workoutRef} onChanged={handleDayChanged} onClose={() => setPicker(null)} />
      )}
      {picker?.kind === 'complex' && (
        <ComplexPicker workout={workoutRef} onChanged={handleDayChanged} onClose={() => setPicker(null)} />
      )}

      {complexes.length > 0 && (
        <section className={styles.complexes} aria-labelledby="workout-complexes-heading">
          {/* A peer of each lift's <h2>, with each complex under it. */}
          <h2 id="workout-complexes-heading" className={styles.complexesHeading}>
            Complexes
          </h2>
          {complexes.map((slot) => (
            <ComplexCard
              key={slot.ordinal}
              // The overview unmounts the cards: one shown again starts from the rounds saved since.
              slot={{ ...slot, logged: complexLogged.get(slot.ordinal) ?? slot.logged }}
              program={program}
              macrocycleNum={macrocycleNum}
              macrocycleId={macrocycleId}
              workoutNum={workoutNum}
              date={effectiveDate}
              unit={unit}
              onSaved={(set) => updateComplexLogged(slot, (sets) => [...sets.filter((s) => s.id !== set.id), set])}
              onRemoved={(id) => updateComplexLogged(slot, (sets) => sets.filter((s) => s.id !== id))}
            />
          ))}
        </section>
      )}

      {/* Bottom strip */}
      <footer className={styles.bottomStrip}>
        {nextLift ? (
          <>
            <span className={styles.nextLabel}>Next:</span>
            <span className={styles.nextName}>{nextLift.lift}</span>
            {nextLift.warmUpSets[0] && (
              <span className={styles.nextWeight}>
                {formatWarmUpWeight(
                  nextLift.warmUpSets[0].totalLoad,
                  bodyWeight,
                  nextLift.isBodyweightComponent,
                  unit,
                )}{' '}
                × {nextLift.warmUpSets[0].reps}
              </span>
            )}
            <button
              className={styles.nextBtn}
              type="button"
              onClick={() => setCurrentLiftIdx(liftIdx + 1)}
            >
              →
            </button>
          </>
        ) : (
          <span className={styles.lastExercise}>Last lift</span>
        )}
        {allLogged && (
          <button
            className={styles.finishBtn}
            type="button"
            onClick={handleFinishWorkout}
            disabled={finishing}
          >
            {finishing ? 'Finishing…' : 'Finish workout'}
          </button>
        )}
      </footer>
      {finishDialog}
    </div>
  );
}
