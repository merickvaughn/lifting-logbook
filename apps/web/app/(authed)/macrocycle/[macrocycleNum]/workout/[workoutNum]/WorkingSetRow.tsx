'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type {
  CreateLiftRecordRequest,
  LiftModificationResponse,
  LiftRecordResponse,
  UpdateLiftRecordRequest,
  WeightUnit,
} from '@lifting-logbook/types';
import { formatWeight, withOccurrence } from '@lifting-logbook/core';
import {
  amountsToSend,
  editChoices,
  editedModifications,
  formatLoggedWeight,
  formatWorkingWeight,
  initialStageEntries,
  modificationIds,
  modificationSuffix,
  parseSetEntry,
  parseStageEntries,
  stagesSummary,
  toggleModification,
  type InvalidStageInput,
  type LoggedSet,
  type StageEntries,
  type WorkingSetData,
} from '@lifting-logbook/view-models';
import { createLiftRecord, deleteLiftRecord, updateLiftRecord } from '@/lib/client-api';
import { newKey } from '@/lib/idempotencyKeys';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { selectOnFocus } from '@/lib/selectOnFocus';
import {
  deleteQueued,
  editQueued,
  isResendable,
  keptDeleteWaits,
  queueChange,
  queueSet,
  queuedIdOf,
  queuedLoggedSet,
  useOutbox,
  type SetPlace,
} from '@/lib/setOutbox';
import { AmrapBadge, AmrapExplanation } from './AmrapBadge';
import { ModificationToggles } from './ModificationToggles';
import styles from './SetRows.module.css';
import StageRows from './StageRows';
import { staleModificationMessage } from './staleModification';
import { useRowFocus } from './useRowFocus';
import { useSetEntry } from './useSetEntry';

/** An edit or delete of a queued set while its send is in flight (#2878). */
const SENT_MEANWHILE = 'This set was just saved. Make your change again.';

/** Names a set's row on the page, for a later set's "Go to set N" (#2929). */
function openSetKey(lift: string, occurrence: number | undefined, setNum: number): string {
  return `${lift}#${occurrence ?? 0}#${setNum}`;
}

/** One working set: dropped for today (with Undo), logged (with Edit), or its form to log or edit it. */
export default function WorkingSetRow({
  lift,
  occurrence,
  slot,
  set,
  bodyWeight,
  isBodyweightComponent,
  isReadOnly,
  loggedRecord,
  isEditing,
  isSaved = false,
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  date,
  unit,
  modifications,
  activeModifications,
  amounts = {},
  onRefreshModifications,
  onLogged,
  onEditStart,
  onEditSave,
  held,
  onDrop,
  dropped = false,
  onUndoDrop,
  increment,
  setGroup,
  isOverTime,
  liftLabel,
  unplanned = false,
  saveSet,
  updateSet,
  deleteSet,
  onDeleted,
  timer,
  stageHint,
  waitsFor,
}: {
  /**
   * The earliest set of the lift before this one that is neither logged nor skipped (#2885): until
   * it is, this set's Log is unavailable and the row says which set to log first.
   */
  waitsFor?: number | null | undefined;
  /** The id of the text that says what a drop and a rest-pause are, read with the stage controls (#2673). */
  stageHint?: string | undefined;
  /**
   * The timer's hold on this set, when the timer runs on the logger (#2709): whether it is the set
   * the timer is on, a ▶ that starts the timer here, and what a Log of it tells the timer. Absent
   * when the timer doesn't queue it.
   */
  timer?:
    | {
        current: boolean;
        onASet: boolean;
        onStart: () => void;
        onLogged: () => void;
        /** Grows each time this set's own time runs out (#3392): its reps field takes the focus. */
        repsDue?: number | null;
      }
    | undefined;
  lift: string;
  /**
   * No program plans the set (#1745, a non-cycle workout): it logs no `plannedWeight`, and its
   * weight must be typed, as that page's own set form requires.
   */
  unplanned?: boolean;
  /** Writes a new set; by default `createLiftRecord` into this workout. */
  saveSet?: (request: CreateLiftRecordRequest) => Promise<LiftRecordResponse>;
  /** Writes an edit; by default `updateLiftRecord`. */
  updateSet?: (id: string, changes: UpdateLiftRecordRequest) => Promise<LiftRecordResponse>;
  /** Deletes a logged set; by default `deleteLiftRecord`. */
  deleteSet?: (id: string) => Promise<void>;
  /**
   * The logged set was deleted (#1996). Where given, the edit form offers Delete, which asks to
   * confirm first. `row` is the set's row, which the delete may take off the page (`useDeletedRow`).
   */
  /** `keptId`: the queue id of a delete kept to send later (#2897). */
  onDeleted?: (row: HTMLElement | null, keptId?: string) => void;
  /** The group the set is logged in (#1744): a new set logs with it as its `setGroup`. */
  setGroup?: string | undefined;
  /**
   * Whether the set's group's time cap has run out (#2066), asked when the set is logged, so a set
   * logged as the phone wakes is judged by the time it is logged, not by the last render.
   */
  isOverTime?: () => boolean;
  /**
   * The lift's name, on a group's card (#1744), where the sets of several lifts are listed
   * together: the row and its controls name the lift as well as the set.
   */
  liftLabel?: string | undefined;
  /** The lift's weight increment: a drop added in the form starts this far under the stage before it (#1741). */
  increment: number;
  /** Which occurrence of `lift` in the workout (`LiftData.occurrence`); absent means 0. */
  occurrence: number | undefined;
  /**
   * The planned slot the page shows the lift swapped into (`LiftData.replaces`), absent for a lift
   * in its own slot: a set logs it, so the workout's first set keeps the swap the page showed (#2533).
   */
  slot?: { replaces: string; replacesOccurrence?: number } | undefined;
  set: WorkingSetData;
  /**
   * A set added past the plan, one of a lift added for the day (#1579), or one of a focus lift
   * (#2232): it logs with `holdsMax`.
   */
  held: boolean;
  /** Drops the set from today's list (#1579). Offered on a set not yet logged, where given. */
  onDrop?: () => void;
  /** Dropped for today: the row offers only Undo. */
  dropped?: boolean;
  onUndoDrop?: () => void;
  /** The lift's modifications, or `null`/absent when the fetch failed or hasn't returned (#1152). */
  modifications: readonly LiftModificationResponse[] | null | undefined;
  /** The ids toggled on, sent with a new set. */
  activeModifications: readonly string[];
  /** The amount field's text by modification id (#2157). */
  amounts?: Readonly<Record<string, string>>;
  /** Fetches the lift's modifications again; `null` if that fails. */
  onRefreshModifications: () => Promise<LiftModificationResponse[] | null>;
  bodyWeight: number | null;
  isBodyweightComponent: boolean;
  isReadOnly: boolean;
  loggedRecord?: LoggedSet;
  isEditing: boolean;
  /** An edit to the set was just saved (#2485): the row says so, over its edge. */
  isSaved?: boolean;
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with each write (#1198). */
  macrocycleId: string | undefined;
  workoutNum: number;
  date: string;
  unit: WeightUnit;
  /** `row` is the set's row, so the logger can tell whether focus is still there (#3393). */
  onLogged: (record: LoggedSet, row: HTMLElement | null) => void;
  onEditStart: () => void;
  onEditSave: (record: LoggedSet) => void;
}) {
  const { value: defaultWeight } = formatWorkingWeight(set.totalLoad, bodyWeight, isBodyweightComponent, unit);
  // The pre-filled value is always the native lbs number — the input and everything submitted stay
  // in lbs (lift records have no per-record unit); `unit` only drives the read-only ≈ hint below.
  const entry = useSetEntry({
    place: { program, macrocycleNum, macrocycleId, workoutNum, lift, occurrence, setNum: set.setNum },
    set,
    plannedWeight: defaultWeight,
    loggedRecord,
    isReadOnly,
  });
  const [submitting, setSubmitting] = useState(false);
  // The queued copy behind a set whose Log didn't reach the server (#2878), if this is one.
  const outbox = useOutbox();
  const unsentId = loggedRecord ? queuedIdOf(loggedRecord.id) : null;
  const unsent = unsentId === null ? undefined : outbox.find((q) => q.id === unsentId);
  const [error, setError] = useState<string | null>(null);
  // The stage input `error` is about, if any, marked invalid (#1741).
  const [invalidStage, setInvalidStage] = useState<InvalidStageInput | undefined>(undefined);
  // Which of the set's own inputs "Enter valid weight and reps." is about, marked invalid (#1945).
  const [badEntry, setBadEntry] = useState<{ weight: boolean; reps: boolean } | null>(null);
  // The modifications chosen while editing a logged set, reset from the set on each Edit.
  const [editModifications, setEditModifications] = useState<string[]>(() => modificationIds(loggedRecord));

  // The set's later stages (#1741): a logged set's, else the plan's, with each planned weight in
  // the terms the set's weight input takes. Untouched, they follow a re-plan, as the weight does.
  const stageInput = (totalLoad: number) =>
    formatWorkingWeight(totalLoad, bodyWeight, isBodyweightComponent, unit).value;
  const [stageEntries, setStageEntries] = useState<StageEntries>(() =>
    initialStageEntries(loggedRecord, set.stagePlan, stageInput),
  );
  const [stagesTyped, setStagesTyped] = useState(false);
  const stagePlanKey = `${JSON.stringify(set.stagePlan)}|${bodyWeight}`;
  const [lastStagePlanKey, setLastStagePlanKey] = useState(stagePlanKey);
  if (lastStagePlanKey !== stagePlanKey) {
    setLastStagePlanKey(stagePlanKey);
    if (!stagesTyped && !loggedRecord) setStageEntries(initialStageEntries(undefined, set.stagePlan, stageInput));
  }
  // Stages typed before the page was left (#2293). Read after mount, since they add rows the server
  // didn't render.
  useEffect(() => {
    const saved = entry.savedStages();
    if (!saved) return;
    setStageEntries(saved);
    setStagesTyped(true);
  }, []);

  const isLogged = !!loggedRecord && !isEditing;
  const isEdit = isEditing && !!loggedRecord;
  // On a group's card, the set is named with its lift (#1744).
  const setTitle = liftLabel === undefined ? `Set ${set.setNum}` : `${liftLabel}, set ${set.setNum}`;
  const setName = liftLabel === undefined ? `set ${set.setNum}` : `${liftLabel} set ${set.setNum}`;
  // Every control says its set, since a screen reader can list them out of the row (#2413). A name
  // starts with a capital, and a group's card puts a comma after the lift on its submit button only.
  const fieldName = liftLabel === undefined ? setTitle : setName;
  const submitName = liftLabel === undefined ? setName : setTitle;
  const choices = editChoices(modifications, loggedRecord);
  /** The modifications `ids` by name, with any amounts, for a set kept to send later (#2878). */
  const modificationRefs = (ids: readonly string[], sentAmounts: Readonly<Record<string, number>> = {}) =>
    ids.flatMap((id) => {
      const m = modifications?.find((x) => x.id === id);
      const amount = sentAmounts[id];
      return m ? [{ id, name: m.name, ...(amount !== undefined && { amount }) }] : [];
    });
  const errorId = useId();
  const waitId = useId();
  // A set waiting on an earlier one (#2885) can't be logged yet; its form stays open to type ahead.
  const waiting = !isEdit && waitsFor !== null && waitsFor !== undefined;
  // Presses of the waiting Log (#2929): each one makes the note stand out again.
  const [nudges, setNudges] = useState(0);
  // They answered that wait only: once the set is freed, or waits on another, nothing was pressed.
  useEffect(() => setNudges(0), [waitsFor]);
  const waitSet = `${liftLabel === undefined ? 'set' : `${liftLabel} set`} ${waitsFor}`;
  const amrapId = useId();
  const [amrapOpen, setAmrapOpen] = useState(false);
  const weightInput = useRef<HTMLInputElement>(null);
  const repsInput = useRef<HTMLInputElement>(null);
  const focus = useRowFocus();
  // Whether anything was changed since Edit opened the form (#2510).
  const edited = useRef(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  // When the timer moves onto this set from another (the set before it ended), bring the row up
  // clear of the timer's dock and the bottom strip, which the page's scroll padding covers (#2732).
  // Only at that moment: not when a run starts or is restored on load, and not again during its
  // rest, so a lifter who scrolled away stays there. Focus doesn't move.
  const isTimerSet = timer?.current === true;
  const timerOnASet = timer?.onASet === true;
  const was = useRef({ isTimerSet, timerOnASet });
  useEffect(() => {
    if (isTimerSet && !was.current.isTimerSet && was.current.timerOnASet) {
      focus.row.current?.scrollIntoView?.({ block: 'nearest' });
    }
    was.current = { isTimerSet, timerOnASet };
  }, [isTimerSet, timerOnASet, focus.row]);

  // The set's own time ran out (#3392): its reps are due, so the reps field takes the focus, its
  // text selected to type over. Not while the lifter is typing in another field, and not on a set
  // already logged, which shows no field. Only a change seen while the row is on screen counts: a row
  // mounting while its set's reps are due (coming back to the lift) leaves the focus alone.
  const repsDue = timer?.repsDue ?? null;
  const repsDueSeen = useRef(repsDue);
  useEffect(() => {
    if (repsDue === null || repsDue === repsDueSeen.current) return;
    repsDueSeen.current = repsDue;
    const field = repsInput.current;
    if (!field || field.disabled) return;
    const active = document.activeElement;
    const typing =
      active instanceof HTMLElement &&
      active !== field &&
      (active.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName));
    if (typing) return;
    field.focus();
    field.select();
  }, [repsDue]);

  function handleEditStart() {
    edited.current = false;
    if (loggedRecord) entry.startFrom(loggedRecord);
    setError(null);
    setInvalidStage(undefined);
    setBadEntry(null);
    setEditModifications(modificationIds(loggedRecord));
    setStageEntries(initialStageEntries(loggedRecord, undefined, stageInput));
    focus.moveTo('weight');
    onEditStart();
  }

  function cancelEdit(record: LoggedSet) {
    focus.moveTo('edit');
    onEditSave(record);
  }

  /** Escape cancels an edit that changed nothing, and goes to Cancel otherwise (#2510). */
  function handleEscape(e: React.KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !isEdit || submitting) return;
    // An open AMRAP explanation closes first, from its badge and link (`AmrapBadge`) or any field.
    if (amrapOpen) setAmrapOpen(false);
    else if (edited.current) cancelButton.current?.focus();
    else cancelEdit(loggedRecord);
  }

  /** The set's weight and reps and its stages, or `null` once the error saying why not is shown. */
  function parseForm() {
    setInvalidStage(undefined);
    setBadEntry(null);
    const parsed = unplanned && entry.weight.trim() === '' ? null : parseSetEntry(entry.weight, entry.reps);
    if (!parsed) {
      const bad = {
        weight: (unplanned && entry.weight.trim() === '') || parseSetEntry(entry.weight, '1') === null,
        reps: parseSetEntry('0', entry.reps) === null,
      };
      // Says which input is wrong, and goes to it, so a screen reader user needn't look (#1945).
      setError(
        bad.weight && !bad.reps ? 'Enter a valid weight.'
        : bad.reps && !bad.weight ? 'Enter valid reps.'
        : 'Enter valid weight and reps.',
      );
      setBadEntry(bad);
      (bad.weight ? weightInput : repsInput).current?.focus();
      return null;
    }
    const staged = parseStageEntries(stageEntries, parsed.weight);
    if ('message' in staged) {
      setError(staged.message);
      setInvalidStage(staged.invalid);
      return null;
    }
    return { ...parsed, staged };
  }

  /** Where this set sits, for a change to it kept on the device (#2897). */
  function setPlace(): SetPlace {
    return { program, macrocycleNum, workoutNum, date, lift, ...withOccurrence(occurrence), setNum: set.setNum };
  }

  async function handleLog(e: React.FormEvent) {
    e.preventDefault();
    // The button only looks unavailable, and Enter in a field submits too (#2885). Either one says
    // why, rather than looking like a missed tap (#2929).
    if (waiting) {
      setNudges((n) => n + 1);
      return;
    }
    const parsed = parseForm();
    if (!parsed) return;
    const { staged } = parsed;
    setError(null);
    setSubmitting(true);
    // Left out when empty, so a set with no modifications sends what it always did.
    const sent = [...activeModifications];
    // A blank amount sends none, so the set logs as it always did (#2157).
    const sentAmounts = amountsToSend(modifications, sent, amounts);
    const request: CreateLiftRecordRequest = {
      program,
      macrocycleNum,
      workoutNum,
      date,
      lift,
      ...withOccurrence(occurrence),
      ...slot,
      setNum: set.setNum,
      weight: parsed.weight,
      reps: parsed.reps,
      notes: entry.notes || undefined,
      ...(sent.length > 0 && { modifications: sent }),
      ...(Object.keys(sentAmounts).length > 0 && { modificationAmounts: sentAmounts }),
      // A planned set says what it was offered at, so Finish workout reads it against that
      // rather than a plan rebuilt later from another max or body weight (#1609).
      ...(held ? { holdsMax: true } : !unplanned && { plannedWeight: defaultWeight }),
      // A bodyweight lift's set logs the added load, as `formatWorkingWeight` offers it, with the
      // body weight subtracted, so the end-of-macrocycle pass adds that back (#1613).
      ...(isBodyweightComponent && bodyWeight !== null && { loggedBodyWeight: bodyWeight }),
      // A drop or rest-pause set is one set, its later stages on it (#1741).
      ...(staged.setStyle !== null && { setStyle: staged.setStyle, stages: staged.stages }),
      // A set of a superset or circuit carries its label, which groups the day again on reload (#1744).
      ...(setGroup !== undefined && { setGroup }),
      // Logged after its group's time cap ran out (#2066): kept, but outside the zone.
      ...(isOverTime?.() === true && { overTime: true }),
    };
    const logged = (record: LoggedSet) => {
      entry.clearDraft();
      focus.moveTo('edit');
      onLogged(record, focus.row.current);
      // Logging the set the timer is on finishes it: the timer goes on to its rest (#2709).
      timer?.onLogged();
      // The row stays mounted, now showing the logged set, so an Edit after this opens a live form.
      setSubmitting(false);
    };
    // The set's idempotency key from its first send (#2878): if that send reaches the server but its
    // answer doesn't come back, the resend under the same key is answered with the stored set.
    const key = newKey();
    // Logged again while its delete waits to be sent (#2897): kept behind the delete, which the
    // server must take first, or the Log would meet the stored set the delete is for.
    if (!saveSet && keptDeleteWaits(request)) {
      const queued = queueSet({ id: key, program, macrocycleId, request, modifications: modificationRefs(sent, sentAmounts) });
      if (queued) {
        logged(queuedLoggedSet(queued));
        return;
      }
    }
    try {
      logged(await (saveSet ? saveSet(request) : createLiftRecord(program, request, macrocycleId, key)));
    } catch (err) {
      // A non-cycle workout not started yet (number 0) is started by its first set.
      logClientError(workoutNum === 0 ? 'createNonCycleWorkout' : 'createLiftRecord', err, {
        program,
        macrocycleNum,
        workoutNum,
        lift,
        setNum: set.setNum,
      });
      // A renumbered macrocycle reloads at its new number; the draft goes with it (#1198).
      if (followMovedMacrocycle(err)) return;
      // A Log a resend can fix (no connection, a timeout, a 5xx) is kept on the device and sent
      // when the connection returns (#2878); the set shows as logged and "Not sent yet". Only this
      // workout's own writes: a caller's `saveSet` (a non-cycle workout) shows the error as before.
      const queued =
        !saveSet && isResendable(err)
          ? queueSet({ id: key, program, macrocycleId, request, modifications: modificationRefs(sent, sentAmounts) })
          : null;
      if (queued) {
        logged(queuedLoggedSet(queued));
        return;
      }
      // The draft stays, so the lifter logs the same set again once the toggles are fresh.
      const stale = await staleModificationMessage(err, sent, onRefreshModifications);
      focus.moveTo('submit');
      setError(stale ?? writeFailureMessage(err, 'Failed to log set. Try again.'));
      setSubmitting(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!loggedRecord) return;
    const parsed = parseForm();
    if (!parsed) return;
    const { staged } = parsed;
    setError(null);
    setSubmitting(true);
    const { before, changed, sent } = editedModifications(modifications, editModifications, choices, loggedRecord);
    const changes: UpdateLiftRecordRequest = {
      weight: parsed.weight,
      reps: parsed.reps,
      notes: entry.notes || undefined,
      ...(changed && { modifications: sent }),
      // The stages as edited; every stage removed makes it a set of one stage again (#1741).
      ...(staged.setStyle !== null
        ? { setStyle: staged.setStyle, stages: staged.stages }
        : loggedRecord.setStyle && { setStyle: null, stages: null }),
    };
    try {
      // A set not sent yet is edited where it waits, and sent as edited (#2878).
      const queuedId = queuedIdOf(loggedRecord.id);
      if (queuedId !== null) {
        const edited = editQueued(queuedId, changes, modificationRefs(sent));
        focus.moveTo(edited ? 'edit' : 'submit');
        if (edited) onEditSave(queuedLoggedSet(edited));
        else setError(SENT_MEANWHILE);
        setSubmitting(false);
        return;
      }
      const record = await (updateSet
        ? updateSet(loggedRecord.id, changes)
        : updateLiftRecord(program, loggedRecord.id, changes, macrocycleId));
      focus.moveTo('edit');
      onEditSave(record);
      setSubmitting(false);
    } catch (err) {
      logClientError('updateLiftRecord', err, { program, id: loggedRecord.id });
      if (followMovedMacrocycle(err)) return;
      // An edit a resend can fix is kept on the device and sent when the connection returns
      // (#2897), as a Log is; the set shows as edited and "Not sent yet".
      const queued =
        !updateSet && isResendable(err)
          ? queueChange(
              { id: newKey(), macrocycleId, place: setPlace(), logged: loggedRecord },
              { edit: changes, modifications: modificationRefs(sent) },
            )
          : null;
      if (queued) {
        focus.moveTo('edit');
        onEditSave(queuedLoggedSet(queued));
        setSubmitting(false);
        return;
      }
      const stale = await staleModificationMessage(err, sent, onRefreshModifications, before);
      focus.moveTo('submit');
      setError(stale ?? writeFailureMessage(err, 'Failed to save changes. Try again.'));
      setSubmitting(false);
    }
  }

  /** Deletes the logged set once the lifter confirms (#1996); Cancel sends nothing. */
  async function handleDelete() {
    if (!loggedRecord || !onDeleted) return;
    if (!window.confirm(`Delete ${setName}? This can’t be undone.`)) return;
    setError(null);
    setSubmitting(true);
    // Read first: a caller's `deleteSet` can remove the row before it returns.
    const row = focus.row.current;
    // A set not sent yet is deleted where it waits, and on the server once it's there (#2878).
    const queuedId = queuedIdOf(loggedRecord.id);
    if (queuedId !== null && !deleteQueued(queuedId)) {
      focus.moveTo('delete');
      setError(SENT_MEANWHILE);
      setSubmitting(false);
      return;
    }
    // The queue id of a delete kept to send later, which the logger says is not sent yet.
    let keptId: string | undefined;
    try {
      if (queuedId === null) {
        try {
          await (deleteSet ? deleteSet(loggedRecord.id) : deleteLiftRecord(program, loggedRecord.id, macrocycleId));
        } catch (err) {
          // A delete a resend can fix is kept on the device and sent when the connection returns
          // (#2897), as a Log is; the set reads as not logged meanwhile.
          const kept =
            !deleteSet && isResendable(err)
              ? queueChange({ id: newKey(), macrocycleId, place: setPlace(), logged: loggedRecord }, { deleted: true })
              : null;
          if (!kept) throw err;
          keptId = kept.id;
          logClientError('deleteLiftRecord', err, { program, id: loggedRecord.id });
        }
      }
      // The set comes back as the plan offers it, as it does after a reload (#2502).
      entry.resetToPlan();
      setStageEntries(initialStageEntries(undefined, set.stagePlan, stageInput));
      setStagesTyped(false);
      setSubmitting(false);
      focus.moveTo('submit');
      onDeleted(row, keptId);
    } catch (err) {
      logClientError('deleteLiftRecord', err, { program, id: loggedRecord.id });
      if (followMovedMacrocycle(err)) return;
      focus.moveTo('delete');
      setError(writeFailureMessage(err, 'Failed to delete set. Try again.'));
      setSubmitting(false);
    }
  }

  if (dropped) {
    return (
      <li ref={focus.row} className={`${styles.setRow} ${styles.setRowDropped}`}>
        <span className={styles.setNum}>{setTitle}</span>
        <span className={styles.setSummary}>Skipped today</span>
        <button
          className={styles.editBtn}
          type="button"
          data-row-focus="undo"
          onClick={() => {
            focus.moveTo('drop');
            onUndoDrop?.();
          }}
          aria-label={`Undo skipping ${setName}`}
        >
          Undo
        </button>
      </li>
    );
  }

  if (isReadOnly || isLogged) {
    const displayWeight = loggedRecord
      ? formatLoggedWeight(loggedRecord, bodyWeight, isBodyweightComponent, unit)
      : formatWorkingWeight(set.totalLoad, bodyWeight, isBodyweightComponent, unit).display;
    return (
      <li
        ref={focus.row}
        className={`${styles.setRow} ${styles.setRowLogged}${timer?.current ? ` ${styles.setRowCurrent}` : ''}`}
        aria-current={timer?.current ? 'step' : undefined}
      >
        {/* For the eye only: the logger's status line says it to a screen reader. */}
        {isSaved && (
          <span className={styles.savedTag} aria-hidden="true">
            {/* Beside "Not sent yet", a bare "Saved" read as saved to the account (#2891). */}
            {loggedRecord && queuedIdOf(loggedRecord.id) !== null ? 'Saved on this device' : 'Saved'}
          </span>
        )}
        <span className={styles.setNum}>{setTitle}</span>
        {timer?.current && <span className={styles.srOnly}> (the timer is on this set)</span>}
        {/* The check mark and colour mark it logged to the eye; the text says so to a screen reader (#1877). */}
        <span className={styles.setCheck} aria-hidden="true">
          ✓
        </span>
        {loggedRecord && <span className={styles.srOnly}>Logged: </span>}
        <span className={styles.setSummary}>
          {`${displayWeight} × ${loggedRecord ? loggedRecord.reps : set.reps}`}
          {modificationSuffix(loggedRecord)}
          {set.amrap ? ' (AMRAP)' : ''}
          {loggedRecord?.overTime ? ' (over time)' : ''}
          {/* After the set's own tags, which describe the set, not its last stage. */}
          {loggedRecord &&
            stagesSummary(loggedRecord, (weight) =>
              formatLoggedWeight({ ...loggedRecord, weight }, bodyWeight, isBodyweightComponent, unit),
            )}
        </span>
        {/* The badge spells AMRAP out until the set is logged; after that only the letters show, so say what they mean (#2264). Outside the summary, which keeps its visible wording. */}
        {set.amrap && <span className={styles.srOnly}> AMRAP means as many reps as possible.</span>}
        {loggedRecord?.notes && (
          <span className={styles.setNotes}>{loggedRecord.notes}</span>
        )}
        {/* Its Log didn't reach the server; it's kept on the device and sent later (#2878). */}
        {unsent && <span className={styles.unsentTag}>{unsent.refused === undefined ? 'Not sent yet' : 'Couldn’t be saved'}</span>}
        {!isReadOnly && (
          <button
            className={styles.editBtn}
            type="button"
            data-row-focus="edit"
            onClick={handleEditStart}
            aria-label={`Edit ${setName}`}
          >
            Edit
          </button>
        )}
      </li>
    );
  }

  // A bodyweight set stored as total load is edited as the total, which the row shows as added
  // weight (#1628), so the form says which it is.
  const editsTotal = isEdit && isBodyweightComponent && loggedRecord.loggedBodyWeight === undefined;
  // Otherwise a bodyweight set takes the load added to the body weight, so a 0 reads as nothing added (#2935).
  const addsLoad = isBodyweightComponent && !editsTotal;
  return (
    <li
      ref={focus.row}
      className={`${styles.setRow}${timer?.current ? ` ${styles.setRowCurrent}` : ''}`}
      aria-current={timer?.current ? 'step' : undefined}
      // Where a later set's "Go to set N" leads (#2929).
      data-open-set={openSetKey(lift, occurrence, set.setNum)}
    >
      <form
        className={styles.setForm}
        onSubmit={isEdit ? handleSave : handleLog}
        onChange={() => (edited.current = true)}
        onKeyDown={handleEscape}
      >
        <span className={styles.setNum}>{setTitle}</span>
        {timer?.current && <span className={styles.srOnly}> (the timer is on this set)</span>}
        {/* Starts the timer here, beside the set's own Log (#2709). Focus stays on the row: the
            lifter's next step is the set, then its reps, here. */}
        {timer && !isEdit && (
          <button
            type="button"
            className={`${styles.setPlay} focus-ring`}
            aria-label={`Start timer at ${setName}`}
            onClick={timer.onStart}
          >
            <span aria-hidden="true">▶</span>
          </button>
        )}
        {set.amrap && (
          <AmrapBadge
            setName={setName}
            expanded={amrapOpen}
            controls={amrapId}
            onToggle={() => setAmrapOpen((open) => !open)}
          />
        )}
        {/* Straight after the badge, on its own line while open, so it reads next to the badge and
            its link comes next in keyboard order (#2204). */}
        {set.amrap && <AmrapExplanation id={amrapId} hidden={!amrapOpen} onClose={() => setAmrapOpen(false)} />}
        {/* Weight × reps wrap as one, so a narrow row (a phone, or the AMRAP badge) moves all three
            to the next line rather than splitting the reps from its "lbs ×" (#2930). */}
        <span className={styles.load}>
          <input
            ref={weightInput}
            data-row-focus="weight"
            className={styles.setInput}
            type="number"
            min="0"
            step="any"
            value={entry.weight}
            onFocus={selectOnFocus}
            onChange={(e) => {
              entry.changeWeight(e.target.value);
              if (badEntry?.weight) setBadEntry({ ...badEntry, weight: false });
            }}
            disabled={submitting}
            aria-invalid={badEntry?.weight || undefined}
            aria-describedby={badEntry?.weight ? errorId : undefined}
            aria-label={`${fieldName} ${editsTotal ? 'total weight in lbs, body weight included' : addsLoad ? 'added weight in lbs' : 'weight in lbs'}`}
          />
          <span className={styles.inputSep}>{editsTotal ? 'lbs total ×' : addsLoad ? 'lbs added ×' : 'lbs ×'}</span>
          <input
            ref={repsInput}
            data-reps
            className={styles.setInput}
            type="number"
            min="0"
            step="1"
            value={entry.reps}
            onFocus={selectOnFocus}
            onChange={(e) => {
              entry.changeReps(e.target.value);
              if (badEntry?.reps) setBadEntry({ ...badEntry, reps: false });
            }}
            disabled={submitting}
            aria-invalid={badEntry?.reps || undefined}
            aria-describedby={badEntry?.reps ? errorId : undefined}
            aria-label={`${fieldName} reps`}
          />
        </span>
        <input
          className={styles.notesInput}
          type="text"
          placeholder="Notes (optional)"
          value={entry.notes}
          onChange={(e) => entry.changeNotes(e.target.value)}
          disabled={submitting}
          aria-label={`${fieldName} notes (optional)`}
        />
        <StageRows
          setNum={set.setNum}
          setName={setTitle}
          entries={stageEntries}
          setWeight={entry.weight}
          increment={increment}
          disabled={submitting}
          invalid={invalidStage}
          describedBy={stageHint}
          onChange={(entries) => {
            setStageEntries(entries);
            setStagesTyped(true);
            edited.current = true;
            if (!isEdit) entry.saveStages(entries);
            // The error and its marker were about the stages as they were: the marker is by position,
            // so after a remove it would point at another stage.
            setError(null);
            setInvalidStage(undefined);
            setBadEntry(null);
          }}
        />
        {isEdit && choices.length > 0 && (
          <ModificationToggles
            label={`Set ${set.setNum} modifications`}
            modifications={choices}
            active={editModifications}
            disabled={submitting}
            onToggle={(id) => {
              edited.current = true;
              setEditModifications((ids) => toggleModification(ids, id, choices));
            }}
          />
        )}
        {error && (
          <p id={errorId} className={styles.setError} role="alert">
            {error}
          </p>
        )}
        <button
          className={styles.logBtn}
          type="submit"
          data-row-focus="submit"
          disabled={submitting}
          // Marked unavailable, not disabled, so it keeps focus and is read with why (#2885, as #2669).
          aria-disabled={waiting || undefined}
          aria-describedby={waiting ? waitId : undefined}
          aria-label={`${isEdit ? 'Save' : 'Log'} ${submitName}`}
        >
          {submitting ? '…' : isEdit ? 'Save' : 'Log'}
        </button>
        {isEdit && (
          <button
            ref={cancelButton}
            className={styles.cancelBtn}
            type="button"
            onClick={() => cancelEdit(loggedRecord)}
            disabled={submitting}
            aria-label={`Cancel editing ${setName}`}
          >
            Cancel
          </button>
        )}
        {isEdit && onDeleted && (
          <button
            className={styles.deleteBtn}
            type="button"
            data-row-focus="delete"
            onClick={() => void handleDelete()}
            disabled={submitting}
            aria-label={`Delete ${setName}`}
          >
            Delete
          </button>
        )}
        {!isEdit && onDrop && (
          <button
            className={styles.cancelBtn}
            type="button"
            data-row-focus="drop"
            onClick={() => {
              // Undo brings the form back without an error from before the drop.
              setError(null);
              setInvalidStage(undefined);
              setBadEntry(null);
              focus.moveTo('undo');
              onDrop();
            }}
            disabled={submitting}
            // "Skip", not "Drop": beside "Add a drop", "Drop set 2" read as making a drop set (#1804).
            aria-label={`Skip ${setName} today`}
          >
            Skip
          </button>
        )}
        {/* Entry stays in lbs; show the preferred-unit equivalent as a read-only hint. */}
        {unit !== 'lbs' && entry.weight !== '' && !isNaN(Number(entry.weight)) && (
          <span className={styles.conversionHint}>
            ≈ {formatWeight(Number(entry.weight), 'lbs', unit)}
          </span>
        )}
        {waiting && (
          <div className={styles.wait}>
            {/* Seen, not only heard (the status below says it in full): bold alone was missed. */}
            {nudges > 0 && (
              <span key={`refused-${nudges}`} className={styles.waitRefused} aria-hidden="true">
                Not logged.
              </span>
            )}
            {/* Keyed by the presses, so each one replays the highlight. */}
            <p
              key={nudges}
              id={waitId}
              className={`${styles.waitNote}${nudges > 0 ? ` ${styles.waitNoteNudged}` : ''}`}
            >
              {/* One string, so Chrome's description keeps the spaces ("Log set1 first" otherwise). */}
              {`Log ${waitSet} first`}
            </p>
            {/* Its reps, as the open set is where the lifter goes next; its Log is beside them (#2929). */}
            <button
              type="button"
              className={`${styles.waitGo} focus-ring`}
              onClick={() => {
                // By the page, not the list: a superset card lists each round on its own.
                const rows = document.querySelectorAll<HTMLElement>('[data-open-set]');
                const open = [...rows].find((r) => r.dataset.openSet === openSetKey(lift, occurrence, waitsFor));
                open?.querySelector<HTMLElement>('[data-reps]')?.focus();
              }}
            >
              {`Go to ${waitSet}`}
            </button>
            <span role="status" className={styles.srOnly}>
              {nudges > 0 ? `${setTitle} can't be logged yet. Log ${waitSet} first.` : ''}
            </span>
          </div>
        )}
      </form>
    </li>
  );
}
