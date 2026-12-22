'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { formatNonCycleReference, formatWeight, provisionalWorkoutKey } from '@lifting-logbook/core';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import type {
  BarbellComplexResponse,
  CreateLiftRecordRequest,
  CreateNonCycleWorkoutRequest,
  LiftRecordResponse,
  NonCycleWorkoutResponse,
  UpdateLiftRecordRequest,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  groupTitle,
  NO_STAGES,
  nextGroupLabel,
  nonCycleMaxResets,
  occurrenceKey,
  parseStageEntries,
  stagesSummary,
  type InvalidStageInput,
  type LoggerGroup,
  type MaxResetRow,
  type StageEntries,
} from '@lifting-logbook/view-models';
import WorkoutTimerProvider from '@/components/timer/WorkoutTimerProvider';
import PhaseTag from '@/components/PhaseTag';
import HowToLink from '@/components/HowToLink';
import LiveStatus from '@/components/LiveStatus';
import type { PhaseTagText } from '@/lib/phases';
import {
  createLiftRecord,
  createNonCycleWorkout,
  deleteLiftRecord,
  deleteNonCycleWorkout,
  fetchNonCycleReference,
  updateLiftRecord,
} from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { lifterDemoUrlFor, type LifterDemoLink } from '@/lib/lifterDemoUrl';
import { isKnownLift, liftListing, type CustomLiftName } from '@/lib/liftNames';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import ComplexCard from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/ComplexCard';
import GroupPicker, { type MadePairing } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/GroupPicker';
import MaxResetDialog from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/MaxResetDialog';
import StageRows, { STAGE_HINT } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/StageRows';
import { useRefreshAfterWrite } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/useRefreshAfterWrite';
import { useUngroup } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/useUngroup';
import { clearWorkoutDrafts } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/workoutDraftStorage';
import { readNonCycleMaxReset } from './actions';
import AttachToMacrocycle from './AttachToMacrocycle';
import type { AttachOffer } from './attachTargets';
import {
  complexesOnPage,
  freeComplexSlot,
  initialCards,
  nonCycleComplexSlot,
  nonCycleTimerPlans,
  type AddedComplex,
} from './nonCycleComplex';
import { NON_CYCLE_DROP_STEP, nonCycleDay } from './nonCycleGroups';
import LiftCombobox from './LiftCombobox';
import NonCycleSetRow from './NonCycleSetRow';
import NonCycleSuperset from './NonCycleSuperset';
import { useDeletedRow } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/useDeletedRow';
import { useNonCyclePairings } from './useNonCyclePairings';
import styles from './NonCycleWorkout.module.css';
import { finishedHref } from '@/lib/finishedFlag';
import { selectOnFocus } from '@/lib/selectOnFocus';

/** The records of a workout not started yet: one array, so memos over it hold between renders. */
const NO_RECORDS: readonly LiftRecordResponse[] = [];

/** The name of the workout's last set's lift, as the set list shows it, or '' with no sets. */
function lastLiftName(workout: NonCycleWorkoutResponse | null, customLifts: readonly CustomLiftName[]): string {
  const last = workout?.records.at(-1)?.lift;
  return last === undefined ? '' : liftListing(workout?.records.map((r) => r.lift) ?? [], customLifts)(last);
}

interface Props {
  /** The active program, whose training max the reference line shows. */
  program: string;
  /** Lift names to suggest. Any name can be typed. */
  catalog: string[];
  /** The lifter's barbell complexes, whose logged rounds open on their cards (#1571). */
  complexes: BarbellComplexResponse[];
  /** The lifter's custom lifts, whose ids an imported set may be stored under (#1290). */
  customLifts: readonly CustomLiftName[];
  /** The lifter's own how-to links, which win over the catalog's videos (#2293). */
  demoLinks: readonly LifterDemoLink[];
  unit: WeightUnit;
  /** The workout being added to; none on a new one, which its first set starts. */
  workout: NonCycleWorkoutResponse | null;
  /** The diet and training phases of the workout's date, as `phaseTag` writes them (#1564). */
  phaseTag?: PhaseTagText | null;
  /** The current macrocycle's empty workouts, for Add to macrocycle (#2790); null offers none. */
  attachOffer?: AttachOffer | null;
}

/**
 * A non-cycle workout (proposal 2026-11-06, decision 23, #1184): sets done outside any
 * program, each saved as it's entered. Saving a set changes no training max. **Finish workout**
 * offers to raise the active program's max for each lift whose sets went past it, and changes one
 * only on a yes (#1719).
 *
 * **+ Group** (#1745) adds a barbell complex (#1571) or a superset or circuit, each logged on the
 * card a program's workout uses, with its sets tagged with the complex or the group's letter. A
 * timed complex's rounds are timed on this page: there is no details page to time them on. The set
 * form logs drop and rest-pause sets too. The first set saved, from the form or a card, starts the
 * workout.
 */
export default function NonCycleWorkout({
  program,
  catalog,
  complexes,
  customLifts,
  demoLinks,
  unit,
  workout: initial,
  phaseTag = null,
  attachOffer = null,
}: Props) {
  const router = useRouter();
  const refreshAfterWrite = useRefreshAfterWrite();
  const pathname = usePathname();
  const ids = useId();
  const demoUrlFor = useMemo(() => lifterDemoUrlFor(demoLinks, customLifts), [demoLinks, customLifts]);
  const [workout, setWorkout] = useState(initial);
  const [date, setDate] = useState(initial?.date ?? '');
  // The last set's lift, by name: import may have stored it under an id (#1737).
  const [lift, setLift] = useState(() => lastLiftName(initial, customLifts));
  // The lift the reference line is for: set once the field names a known lift, or when the field
  // is left, so a partly typed name isn't looked up.
  const [referenceLift, setReferenceLift] = useState(lift);
  const [weight, setWeight] = useState('');
  const [reps, setReps] = useState('');
  const repsRef = useRef<HTMLInputElement>(null);
  // The Weight and Reps row, which the Lift field's open list covers whole on a wide screen (#2192).
  const weightRepsRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // The lift whose saved weight the Weight field still carries, until the lifter edits either
  // field (#2138): choosing another lift then clears it, so one lift's weight isn't logged on
  // the next without being seen.
  const [carriedFrom, setCarriedFrom] = useState<string | null>(null);
  // What the fields hold now, for a save that ends after the lifter has typed on (#2138).
  const typed = useRef({ lift: '', weight: '', reps: '' });
  // The later stages of the set in the form, and why they can't be saved (#1745).
  const [stages, setStages] = useState<StageEntries>(NO_STAGES);
  const [stageError, setStageError] = useState<{ message: string; invalid?: InvalidStageInput | undefined } | null>(null);
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The workout as the last save left it, read by saves that run before React re-renders, such
  // as a complex card's, which saves its sets one after another.
  const workoutRef = useRef(initial);
  // A start in flight. A save made meanwhile, from the form or any card, waits for it and adds
  // its set to the workout it starts, so a workout is only ever started once.
  const startingRef = useRef<Promise<unknown> | null>(null);
  // Set when removing a complex's last round left no sets: the workout is gone, and the address
  // goes back to a new one, so the page isn't refreshed for its old number.
  const emptiedRef = useRef(false);
  // The page's complex cards, in the order they appeared, each at its slot (see complexesOnPage).
  const [cards, setCards] = useState<AddedComplex[]>(() => initialCards(complexes, initial?.records ?? NO_RECORDS));
  // The lifter's complexes, with any + Group made or fetched since the page loaded.
  const [complexList, setComplexList] = useState(complexes);
  const [picking, setPicking] = useState(false);
  const { pairings, pair, unpair, forget } = useNonCyclePairings(workout, initial);
  // Rounds added to a superset or circuit, by its tag, before their sets are logged.
  const [addedRounds, setAddedRounds] = useState<Record<string, number>>({});
  const [editingSet, setEditingSet] = useState<string | null>(null);
  // What the last group change did, for the status line, and the element to move focus to for it.
  const [status, setStatus] = useState('');
  const [focusOn, setFocusOn] = useState<{ selector: string } | null>(null);
  // A deleted set can end its round or its group (#2483): focus goes to the group's heading, or to
  // + Group once the group is gone.
  const deletedGroup = useRef('');
  const rowDeleted = useDeletedRow(() => {
    const heading = document.getElementById(`group-${deletedGroup.current}-heading`);
    (heading ?? document.querySelector<HTMLElement>('[data-add-group]'))?.focus();
  });
  // The form's save confirmation, under Save set, and a count of the form's saves, each of which
  // brings it into view (#2253).
  const savedRef = useRef<HTMLDivElement>(null);
  const [formSaves, setFormSaves] = useState(0);
  // The newest save's confirmation, from the form or a card, and a count of them. Each is drawn
  // anew, so a repeat save shows a fresh highlight rather than one changed digit (#2329). The
  // status line's other messages aren't highlighted.
  const [confirmed, setConfirmed] = useState({ count: 0, message: '' });
  // Saves in flight, from the form, a card or a set's edit, each settling to whether it saved.
  // Finish workout waits for them, so a set saved just before it is read too (#1719).
  const pendingRef = useRef(new Set<Promise<boolean>>());
  // Finish workout reading the program's maxes, and the resets it asks about while its dialog is open (#1719).
  const [finishing, setFinishing] = useState(false);
  const [resets, setResets] = useState<{ program: string; rows: MaxResetRow[]; customLifts: CustomLiftName[] } | null>(null);
  // The timer's run is kept under the workout it's for. A new workout has no number until its
  // first set, which can be saved part way through a timed round, so a new page keys its run
  // provisionally, by a token no other new page shares. When the workout starts, the key becomes
  // the workout's and the timer keeps its run (`useWorkoutTimer`), so a reload finds it. A reload
  // before the first set gets a new token, so a timer run on a page with no sets yet ends there.
  const [timerKey, setTimerKey] = useState(() =>
    initial ?
      { workoutNum: initial.workoutNum, macrocycleId: initial.macrocycleId }
    : provisionalWorkoutKey(NON_CYCLE_PROGRAM, 1),
  );

  // The browser knows the lifter's calendar day; the server doesn't.
  useEffect(() => {
    if (!initial) setDate((current) => current || localToday());
  }, [initial]);

  // The first set moves the address to the workout's number without leaving this page (see
  // saveSet). Going back or forward to that address later can restore this page as it was
  // before the first set, with no workout. Only then does a numbered address show no workout,
  // so the page asks the server for the workout's own page.
  useEffect(() => {
    if (!workout && pathname !== '/non-cycle/new' && !emptiedRef.current) router.refresh();
  }, [workout, pathname, router]);

  // A failed read just leaves the reference line blank.
  useEffect(() => {
    const name = referenceLift.trim();
    setReference('');
    if (!name) return;
    let cancelled = false;
    fetchNonCycleReference(program, name)
      .then(({ reference: ref }) => {
        if (!cancelled && ref) setReference(formatNonCycleReference(ref, unit));
      })
      .catch((err: unknown) => logClientError('fetchNonCycleReference', err, { program }));
    return () => {
      cancelled = true;
    };
  }, [referenceLift, program, unit]);

  // Once what a group change made is on the page.
  useEffect(() => {
    if (focusOn) document.querySelector<HTMLElement>(focusOn.selector)?.focus();
  }, [focusOn]);

  // A phone can show Reps but not the confirmation under Save set: the browser's bars, or the
  // keyboard the Go key leaves open, take the rest (#2253). Scroll the least that shows it, which
  // is nothing when it is already on screen. Only for the form's saves: a card's save leaves the
  // page where the lifter is.
  useEffect(() => {
    if (formSaves > 0) savedRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [formSaves]);

  function changeLift(value: string) {
    setLift(value);
    if (carriedFrom !== null && value.trim().toLowerCase() !== carriedFrom.toLowerCase()) {
      setWeight('');
      setCarriedFrom(null);
    }
    // By its id or an alias too, so its how-to link is there before Tab leaves the field (#2381).
    if (isKnownLift(value, catalog)) setReferenceLift(value);
  }

  const records = workout?.records ?? NO_RECORDS;
  const shownComplexes = useMemo(() => complexesOnPage(complexList, cards), [complexList, cards]);
  // Import stores a lift's sets under its catalog or custom lift id, shown by name as /history does (#1503).
  const listing = useMemo(
    () => liftListing([...records.map((r) => r.lift), ...pairings.flatMap((p) => p.members.map((m) => m.lift))], customLifts),
    [records, pairings, customLifts],
  );
  const day = nonCycleDay(records, pairings, listing, addedRounds);
  // Single sets; a complex's, superset's or circuit's sets are on its card. Sets of a complex with
  // no card, renamed or deleted since, or not fetched, are listed with the single sets.
  const singleSets = records.filter(
    (r) =>
      !day.groupedIds.has(r.id) &&
      (r.complex === undefined || !shownComplexes.some(({ complex }) => complex.name === r.complex)),
  );
  // Only timed complexes are timed; each one's place among them is its `timerLiftIndex`.
  const timedIds = useMemo(
    () => shownComplexes.flatMap(({ complex }) => (complex.interval == null ? [] : [complex.id])),
    [shownComplexes],
  );
  const timerLifts = useMemo(
    () => nonCycleTimerPlans(shownComplexes.map(({ complex }) => complex), unit),
    [shownComplexes, unit],
  );
  useEffect(() => {
    typed.current = { lift, weight, reps };
  }, [lift, weight, reps]);
  const weightValue = Number(weight);
  const repsValue = Number(reps);
  const canSave =
    !saving && lift.trim() !== '' && date !== '' && weight !== '' && weightValue >= 0 &&
    Number.isInteger(repsValue) && repsValue >= 1;

  const workoutPlace = {
    program: NON_CYCLE_PROGRAM,
    macrocycleNum: 1,
    macrocycleId: workout?.macrocycleId,
    workoutNum: workout?.workoutNum ?? 0,
  };
  const { ungroup, isBusy, errorFor } = useUngroup({
    workout: workoutPlace,
    unpair,
    edited: (_key, record) => replaceRecord(record),
    refresh: refreshOwnPage,
    onDone: (group, message) => {
      // The letter may be given out again, and the next group starts at its own first round.
      setAddedRounds(({ [group.tag]: _freed, ...rest }) => rest);
      setStatus(message);
      setFocusOn({ selector: '[data-add-group]' });
      refreshOwnPage();
    },
  });

  /**
   * The next set number of a lift, among its single sets, by name, so sets stored under its id count
   * (#1737); a complex's sets are numbered on their own slot.
   */
  function setNumFor(name: string): number {
    const listed = listing(name);
    return (
      Math.max(0, ...records.filter((r) => listing(r.lift) === listed && r.complex === undefined).map((r) => r.setNum)) + 1
    );
  }

  async function saveSet(event: React.FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    const name = lift.trim();
    const staged = parseStageEntries(stages, weightValue);
    if ('message' in staged) {
      setStageError(staged);
      return;
    }
    // A set of a lift in a superset or circuit is a set of it, so it's logged in the group.
    const listed = listing(name);
    const group = day.groups.find((g) => g.members.some((m) => !m.occurrence && listing(m.lift) === listed));
    setSaving(true);
    setError(null);
    // The last save's confirmation would sit beside "Saving…" and read as this set's (#2138).
    setStatus('');
    const sent = { weight, reps };
    try {
      await addSet({
        lift: name,
        setNum: setNumFor(name),
        weight: weightValue,
        reps: repsValue,
        ...(staged.setStyle !== null && { setStyle: staged.setStyle, stages: staged.stages }),
        ...(group && { setGroup: group.tag }),
      });
      // What the lifter typed while the set saved is theirs: keep it, and leave focus where they
      // put it (#2138).
      const now = typed.current;
      if (now.reps === sent.reps) setReps('');
      setStages(NO_STAGES);
      if (now.weight !== sent.weight) setCarriedFrom(null);
      else if (now.lift.trim().toLowerCase() !== name.toLowerCase()) setWeight('');
      else setCarriedFrom(name);
      // Save set was focused and is disabled now, with no reps, so focus would fall to the page
      // (#1988). Reps is the field the next set starts from, unless focus has moved to another
      // field of the form.
      const active = document.activeElement;
      const inField = active instanceof HTMLElement && formRef.current?.contains(active) && active.tagName !== 'BUTTON';
      if (!inField) repsRef.current?.focus();
      // After the focus move, which scrolls to Reps if it was off screen.
      setFormSaves((n) => n + 1);
      refreshOwnPage();
    } catch (err) {
      const started = workoutRef.current;
      logClientError(started ? 'createLiftRecord' : 'createNonCycleWorkout', err, {
        program: NON_CYCLE_PROGRAM,
        workoutNum: started?.workoutNum,
      });
      setError(writeFailureMessage(err, 'Couldn’t save the set. Please try again.'));
    } finally {
      setSaving(false);
    }
  }

  /**
   * A set as the status line says it, in the set list's words, since on a phone the list is off
   * screen while the lifter logs (#2330).
   */
  function describeSet(record: LiftRecordResponse): string {
    const load = (weight: number) => formatWeight(weight, 'lbs', unit);
    return `${listing(record.lift)}, set ${record.setNum}: ${load(record.weight)} × ${record.reps}${stagesSummary(record, load)}`;
  }

  /**
   * Saves one set, from the form or a group's card: the first starts the workout on the date
   * chosen, and the rest go into it. A save made while the start is in flight waits for it.
   * Each save is announced on the status line, wherever on the page it was made (#1915).
   */
  function addSet(set: Omit<CreateNonCycleWorkoutRequest, 'date'>): Promise<LiftRecordResponse> {
    const save = saveOneSet(set);
    track(
      save.then(
        (record) => {
          const message = `Logged ${describeSet(record)}.`;
          setStatus(message);
          setConfirmed(({ count }) => ({ count: count + 1, message }));
          return true;
        },
        () => false,
      ),
    );
    return save;
  }

  /** Keeps a save in `pendingRef` until it settles, for Finish workout to wait for. */
  function track(saved: Promise<boolean>) {
    const pending = pendingRef.current;
    pending.add(saved);
    void saved.then(() => pending.delete(saved));
  }

  async function saveOneSet(set: Omit<CreateNonCycleWorkoutRequest, 'date'>): Promise<LiftRecordResponse> {
    // A failed start is reported by the save that made it; this one then starts the workout itself.
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/NonCycleWorkout.complex.test.tsx
    while (!workoutRef.current && startingRef.current) await startingRef.current.catch(() => undefined);
    const current = workoutRef.current;
    if (!current) {
      const started = await startWorkout({ date, ...set });
      const [first] = started.records;
      if (!first) throw new Error('The new workout came back with no sets.');
      return first;
    }
    const record = await createLiftRecord(
      NON_CYCLE_PROGRAM,
      { program: NON_CYCLE_PROGRAM, macrocycleNum: 1, workoutNum: current.workoutNum, date: current.date, ...set },
      current.macrocycleId,
    );
    addRecord(record);
    return record;
  }

  /**
   * Starts the workout with its first set. The address follows its new number without leaving the
   * page, and the timer's key becomes the workout's.
   */
  async function startWorkout(first: CreateNonCycleWorkoutRequest): Promise<NonCycleWorkoutResponse> {
    const start = createNonCycleWorkout(first);
    startingRef.current = start;
    let started: NonCycleWorkoutResponse;
    try {
      started = await start;
    } finally {
      startingRef.current = null;
    }
    workoutRef.current = started;
    emptiedRef.current = false;
    // The number may be a deleted workout's, whose unlogged sets are still kept under it (#1894).
    // No row has kept a draft under it yet: a row keeps none before the workout has a number.
    clearWorkoutDrafts({ program: NON_CYCLE_PROGRAM, macrocycleNum: 1, macrocycleId: started.macrocycleId, workoutNum: started.workoutNum });
    setTimerKey({ workoutNum: started.workoutNum, macrocycleId: started.macrocycleId });
    setWorkout(started);
    window.history.replaceState(null, '', `/non-cycle/${started.workoutNum}`);
    return started;
  }

  function addRecord(record: LiftRecordResponse) {
    const current = workoutRef.current;
    if (current) workoutRef.current = { ...current, records: [...current.records, record] };
    setWorkout((latest) => latest && { ...latest, records: [...latest.records, record] });
  }

  /**
   * After a write, reloads the page so Back and Forward show it as saved (#1773), but only while
   * it shows the workout it opened at. A page started at /non-cycle/new is still that page to the
   * router after its address moved, so a reload would open the workout's own page in its place and
   * lose unsaved rounds. Going back to it needs none: the copy Back finds has no workout, and the
   * effect above reloads that. A complex card calls this once its save or removal ends, by when a
   * workout its removal emptied is gone, so it isn't reloaded.
   */
  function refreshOwnPage() {
    if (initial && workoutRef.current?.workoutNum === initial.workoutNum) refreshAfterWrite();
  }

  /**
   * Drops a set a complex card removed. A non-cycle workout is its sets, so with the last one gone
   * the workout is too, and the page goes back to a new one, which the next set starts.
   */
  function removeRecord(id: string) {
    const current = workoutRef.current;
    if (!current) return;
    const drop = (w: NonCycleWorkoutResponse) => ({ ...w, records: w.records.filter((r) => r.id !== id) });
    const next = drop(current);
    if (next.records.length > 0) {
      workoutRef.current = next;
      setWorkout((latest) => latest && drop(latest));
      return;
    }
    workoutRef.current = null;
    emptiedRef.current = true;
    forget();
    setWorkout(null);
    window.history.replaceState(null, '', '/non-cycle/new');
  }

  /**
   * Deletes one set (#1996), from the list or a group's card: the last one takes the workout with it.
   * Tracked so Finish workout waits and doesn't offer a max from a set being deleted; a failed delete
   * leaves the set in place, so it doesn't stop Finish the way a failed save does.
   */
  function deleteRecord(id: string): Promise<void> {
    const done = deleteLiftRecord(NON_CYCLE_PROGRAM, id, workoutRef.current?.macrocycleId).then(() => {
      removeRecord(id);
      refreshOwnPage();
    });
    track(done.then(() => true, () => true));
    return done;
  }

  /** Deletes one of the list's sets, once its row has asked to confirm. */
  async function deleteListedSet(record: LiftRecordResponse): Promise<boolean> {
    setError(null);
    try {
      await deleteRecord(record.id);
      setStatus(`Deleted ${listing(record.lift)} set ${record.setNum}.`);
      return true;
    } catch (err) {
      logClientError('deleteLiftRecord', err, { program: NON_CYCLE_PROGRAM, id: record.id });
      setError(writeFailureMessage(err, 'Couldn’t delete the set. Please try again.'));
      return false;
    }
  }

  /** Saves one of a group card's sets. The page, not the card, says which workout it goes in. */
  function saveCardSet(request: CreateLiftRecordRequest): Promise<LiftRecordResponse> {
    const { occurrence, notes, complex, complexRound, setGroup, setStyle, stages: later } = request;
    return addSet({
      lift: request.lift,
      setNum: request.setNum,
      weight: request.weight,
      reps: request.reps,
      ...(occurrence !== undefined && { occurrence }),
      ...(notes !== undefined && { notes }),
      ...(complex !== undefined && { complex }),
      ...(complexRound !== undefined && { complexRound }),
      ...(setGroup !== undefined && { setGroup }),
      ...(setStyle !== undefined && { setStyle }),
      ...(later !== undefined && { stages: later }),
    });
  }

  /** Replaces a set with how a write left it. */
  function replaceRecord(changed: Omit<Partial<LiftRecordResponse>, 'id'> & { id: string }) {
    const update = (current: NonCycleWorkoutResponse) => ({
      ...current,
      records: current.records.map((r) => {
        if (r.id !== changed.id) return r;
        // A write's response leaves out what it cleared, so those go first.
        const kept = { ...r };
        delete kept.setGroup;
        delete kept.setStyle;
        delete kept.stages;
        return { ...kept, ...changed };
      }),
    });
    if (workoutRef.current) workoutRef.current = update(workoutRef.current);
    setWorkout((current) => current && update(current));
  }

  /** Writes an edit of a set, from the list or a card, tracked for Finish workout to wait for. */
  function updateRecord(id: string, changes: UpdateLiftRecordRequest): Promise<LiftRecordResponse> {
    const save = updateLiftRecord(NON_CYCLE_PROGRAM, id, changes, workoutRef.current?.macrocycleId).then((updated) => {
      replaceRecord(updated);
      // In place of the line that says what the set was before the edit (#2330).
      setStatus(`Updated ${describeSet(updated)}.`);
      return updated;
    });
    track(save.then(() => true, () => false));
    return save;
  }

  /** + Group's complex: its card, once. */
  function addComplex(complex: BarbellComplexResponse) {
    setComplexList((list) => (list.some((c) => c.id === complex.id) ? list : [...list, complex]));
    setCards((list) =>
      list.some((c) => c.id === complex.id) ? list : [...list, { id: complex.id, slot: freeComplexSlot(records, list) }],
    );
    setPicking(false);
    setStatus(`Added ${complex.name} as a complex.`);
    setFocusOn({ selector: `[data-complex="${complex.id}"] h3` });
  }

  /** + Group's superset or circuit, tagged with a letter the workout doesn't use yet. */
  function addPairing({ members, message }: MadePairing) {
    const label = nextGroupLabel(day.lifts, day.state);
    setPicking(false);
    if (label === undefined) {
      setError('This workout has no group letters left.');
      return;
    }
    pair({ label, members: members.map(({ lift: name, occurrence }) => ({ lift: name, ...(occurrence ? { occurrence } : {}) })) });
    setStatus(message);
    setFocusOn({ selector: `#group-${label}-heading` });
  }

  function addRound(group: LoggerGroup, round: number) {
    setAddedRounds((added) => ({ ...added, [group.tag]: round }));
    setStatus(`Added round ${round} to ${groupTitle(group)}.`);
  }

  async function saveEdit(record: LiftRecordResponse, changes: UpdateLiftRecordRequest): Promise<boolean> {
    if (!workout) return false;
    setError(null);
    try {
      await updateRecord(record.id, changes);
      refreshOwnPage();
      return true;
    } catch (err) {
      logClientError('updateLiftRecord', err, { program: NON_CYCLE_PROGRAM, workoutNum: workout.workoutNum });
      setError(writeFailureMessage(err, 'Couldn’t save the change. Please try again.'));
      return false;
    }
  }

  /**
   * Asks, for each lift whose sets went past the active program's max, whether the max follows
   * them (#1719), then goes to History. With nothing to ask, or no active program, it goes at once.
   * The program and its maxes are read now, so Yes replaces the max the lifter has, and the sets
   * are read once any save in flight has finished. If one of those saves failed, Finish stops there,
   * leaving the save's own error on the page, or saying so when that error is on a group's card:
   * the set it was for isn't among the sets read. A failed read stays on the page and says so, for
   * Finish to be tried again.
   */
  async function finishWorkout() {
    setFinishing(true);
    try {
      const saved = await Promise.all([...pendingRef.current]);
      if (saved.includes(false)) {
        // The form's or an edit's save has put its own error here; a group card's shows on the card.
        setError((current) => current ?? 'A set didn’t save, so Finish workout stopped. Save it again, then finish.');
        return;
      }
      setError(null);
      const reset = await readNonCycleMaxReset();
      const rows = reset ? nonCycleMaxResets(workoutRef.current?.records ?? NO_RECORDS, reset.lifts, reset.customLifts) : [];
      if (reset && rows.length > 0) setResets({ program: reset.program, rows, customLifts: reset.customLifts });
      else leaveWorkout();
    } catch (err) {
      logClientError('readNonCycleMaxReset', err, { workoutNum: workoutRef.current?.workoutNum });
      setError('Couldn’t check your training maxes. Please try Finish workout again.');
    } finally {
      setFinishing(false);
    }
  }

  /**
   * History is fetched fresh on the way in, so no refresh: a refresh made just after Finish's
   * Server Action returned dropped the navigation, leaving the lifter on this page (#2127). The flag
   * has History say the workout finished (#2198).
   */
  function leaveWorkout() {
    const workoutNum = workoutRef.current?.workoutNum;
    router.push(workoutNum === undefined ? '/history' : finishedHref('/history', workoutNum));
  }

  async function deleteWorkout() {
    if (!workout || !window.confirm(`Delete non-cycle workout ${workout.workoutNum} and all its sets?`)) return;
    setError(null);
    try {
      await deleteNonCycleWorkout(workout.workoutNum, workout.macrocycleId);
      forget();
      router.push('/history');
      router.refresh();
    } catch (err) {
      logClientError('deleteNonCycleWorkout', err, { workoutNum: workout.workoutNum });
      setError(writeFailureMessage(err, 'Couldn’t delete the workout. Please try again.'));
    }
  }

  return (
    <main className={styles.container}>
      <h1 className={styles.title}>
        {workout ? `Non-cycle workout ${workout.workoutNum}` : 'New non-cycle workout'}
      </h1>
      <PhaseTag tag={phaseTag} />
      <p className={styles.intro}>
        Training outside your program. These sets are kept in your history and count toward
        PRs, and they change a training max only if you say yes when you finish.
      </p>

      {error && <p className={styles.error} role="alert">{error}</p>}

      <form ref={formRef} className={styles.form} aria-labelledby={`${ids}-set-form`} onSubmit={(e) => void saveSet(e)}>
        <h2 id={`${ids}-set-form`} className={styles.subtitle}>Log a set</h2>
        {(day.groups.length > 0 || shownComplexes.length > 0) && (
          <p className={styles.hint}>For a lift outside your groups. Log a group’s sets on its card below.</p>
        )}
        <label className={styles.field}>
          <span>Date</span>
          <input
            type="date"
            value={date}
            max={localToday()}
            onChange={(e) => setDate(e.target.value)}
            disabled={workout !== null}
            required
            aria-describedby={`${ids}-date-hint`}
          />
        </label>
        {/* Where the date comes from, and why it is locked once the workout exists (#2183). One
            line at phone width, so the saved message still shows under Save set (#2138). */}
        <p id={`${ids}-date-hint`} className={styles.hint}>
          {workout ? 'Locked once the first set was saved.' : 'Today by default. Locked once a set is saved.'}
        </p>
        <LiftCombobox
          value={lift}
          options={catalog}
          onChange={changeLift}
          onBlur={() => setReferenceLift(lift)}
          covers={weightRepsRef}
        />
        {/* The how-to link for the lift the field names, once it has been looked up (#2292). */}
        {referenceLift.trim() && lift.trim() === referenceLift.trim() && (
          <HowToLink liftName={lift.trim()} lifterUrl={demoUrlFor(lift.trim())} className={styles.howTo} />
        )}
        <LiveStatus className={styles.reference}>
          {/* Only while the field still names the lift it was looked up for. */}
          {lift.trim() === referenceLift.trim() ? reference : ''}
        </LiveStatus>
        <div ref={weightRepsRef} className={styles.row}>
          <label className={styles.field}>
            <span>Weight (lbs)</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={weight}
              onFocus={selectOnFocus}
              onChange={(e) => {
                setWeight(e.target.value);
                setCarriedFrom(null);
                setStageError(null);
              }}
              required
            />
          </label>
          <label className={styles.field}>
            <span>Reps</span>
            <input
              ref={repsRef}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={reps}
              onFocus={selectOnFocus}
              onChange={(e) => setReps(e.target.value)}
              required
            />
          </label>
        </div>
        {unit !== 'lbs' && weight !== '' && !Number.isNaN(weightValue) && (
          <p className={styles.hint}>≈ {formatWeight(weightValue, 'lbs', unit)}</p>
        )}
        <StageRows
          setNum={setNumFor(lift.trim())}
          // Once a lift is named, its controls say whose set they add to, not a bare "Set 3", as a
          // group card's do (#2183).
          {...(lift.trim() !== '' && { setName: `${listing(lift.trim())}, set ${setNumFor(lift.trim())}` })}
          entries={stages}
          setWeight={weight}
          increment={NON_CYCLE_DROP_STEP}
          disabled={saving}
          invalid={stageError?.invalid}
          onChange={(entries) => {
            setStages(entries);
            setStageError(null);
          }}
          describedBy={`${ids}-stage-hint`}
        />
        {stageError && <p className={styles.error} role="alert">{stageError.message}</p>}
        <button type="submit" className={styles.primary} disabled={!canSave}>
          {saving ? 'Saving…' : 'Save set'}
        </button>
        {/* Under the button, so a phone shows the save without scrolling (#2138), and scrolled
            into view after a save where the phone shows less (#2253). */}
        <div ref={savedRef}>
          <LiveStatus className={styles.saved}>
            {/* Keyed by the save, so each one is a new element and its highlight runs again (#2329). */}
            {status && (
              <span key={confirmed.count} className={status === confirmed.message ? styles.savedNew : undefined}>
                {status}
              </span>
            )}
          </LiveStatus>
        </div>
        {/* What the stage buttons above Save set add (#2183). Below the saved message, which a
            phone must show without scrolling (#2138). The stage controls read it as their description. */}
        <p id={`${ids}-stage-hint`} className={styles.hint}>
          {STAGE_HINT}
        </p>
      </form>

      {day.groups.map((group) => (
        <NonCycleSuperset
          key={group.tag}
          group={group}
          day={day}
          listing={listing}
          workoutNum={workoutPlace.workoutNum}
          macrocycleId={workoutPlace.macrocycleId}
          date={workout?.date ?? date}
          unit={unit}
          editingSet={editingSet}
          onEditing={setEditingSet}
          saveSet={saveCardSet}
          updateSet={updateRecord}
          deleteSet={deleteRecord}
          onRowDeleted={(row) => {
            deletedGroup.current = group.label;
            rowDeleted(row);
          }}
          onWritten={refreshOwnPage}
          onAddRound={addRound}
          busy={isBusy(group.label)}
          error={errorFor(group.label)}
          onUngroup={(scope) => void ungroup(group, scope, day.state)}
        />
      ))}

      <WorkoutTimerProvider
        lifts={timerLifts}
        program={NON_CYCLE_PROGRAM}
        macrocycleNum={1}
        macrocycleId={timerKey.macrocycleId}
        workoutNum={timerKey.workoutNum}
        timerHref={null}
        title={workout ? `Non-cycle workout ${workout.workoutNum}` : 'New non-cycle workout'}
      >
        {shownComplexes.length > 0 && (
          <section aria-labelledby={`${ids}-complexes`} className={styles.complexes}>
            <h2 id={`${ids}-complexes`} className={styles.subtitle}>Barbell complexes</h2>
            {shownComplexes.map(({ complex, slot }) => {
              const timerLiftIndex = timedIds.indexOf(complex.id);
              return (
                <div key={complex.id} data-complex={complex.id}>
                  <ComplexCard
                    slot={nonCycleComplexSlot(complex, slot, records)}
                    program={NON_CYCLE_PROGRAM}
                    macrocycleNum={1}
                    macrocycleId={workout?.macrocycleId}
                    workoutNum={workoutPlace.workoutNum}
                    date={workout?.date ?? date}
                    unit={unit}
                    saveSet={saveCardSet}
                    onRemoved={removeRecord}
                    onWritten={refreshOwnPage}
                    {...(timerLiftIndex >= 0 && { timerLiftIndex })}
                  />
                </div>
              );
            })}
          </section>
        )}
      </WorkoutTimerProvider>

      {picking ? (
        <GroupPicker
          workout={workoutPlace}
          lifts={day.lifts.map((l) => {
            const group = day.groups.find((g) => g.members.some((m) => occurrenceKey(m) === occurrenceKey(l)));
            return {
              key: occurrenceKey(l),
              lift: l.lift,
              ...(l.occurrence !== undefined && { occurrence: l.occurrence }),
              name: listing(l.lift),
              ...(group && { groupedIn: groupTitle(group) }),
            };
          })}
          customLifts={customLifts}
          offset={undefined}
          dayNumber={undefined}
          unplanned={{ onAddComplex: addComplex }}
          onPair={addPairing}
          // Only a planned day is written to and reloaded, so this has nothing to do here.
          onChanged={() => setPicking(false)}
          onClose={() => {
            setPicking(false);
            setFocusOn({ selector: '[data-add-group]' });
          }}
        />
      ) : (
        <button type="button" data-add-group="" className={styles.secondary} onClick={() => setPicking(true)}>
          + Group
        </button>
      )}

      {records.length > 0 && (
        <section aria-labelledby={`${ids}-sets`}>
          <h2 id={`${ids}-sets`} className={styles.subtitle}>Sets on {workout?.date}</h2>
          {/* What the numbers mean: the heading's, and why a second lift's sets start at 1 again
              (#2183). Here, not under the heading, so a phone still shows the saved message under
              Save set (#2138). */}
          <p className={styles.hint}>
            Non-cycle workouts are numbered in the order you start them
            {singleSets.length > 0 ? ', and each lift’s sets are numbered on their own, from 1.' : '.'}
          </p>
          {singleSets.length > 0 && (
            <ul className={styles.sets}>
              {singleSets.map((record) => (
                <NonCycleSetRow key={record.id} record={record} name={listing(record.lift)} unit={unit} onSave={saveEdit} onDelete={deleteListedSet} />
              ))}
            </ul>
          )}
          {/* A workout keeps no finished state (#2278), so one opened again says what finishing does
              and doesn't do, in words true whether or not it was finished. */}
          {initial && (
            <p id={`${ids}-finish-hint`} className={`${styles.hint} ${styles.finishHint}`}>
              Finishing doesn’t close a workout: you can still add sets and finish it again. Once you answer yes or no
              about a set’s training max, you won’t be asked about that set again.
            </p>
          )}
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primary}
              disabled={finishing}
              aria-describedby={initial ? `${ids}-finish-hint` : undefined}
              onClick={() => void finishWorkout()}
            >
              {finishing ? 'Checking maxes…' : 'Finish workout'}
            </button>
            <button type="button" className={styles.danger} onClick={() => void deleteWorkout()}>
              Delete workout
            </button>
          </div>
        </section>
      )}
      {workout && records.length > 0 && attachOffer && (
        <AttachToMacrocycle
          offer={attachOffer}
          workoutNum={workout.workoutNum}
          nonCycleMacrocycleId={workout.macrocycleId}
          date={workout.date}
          sets={records.length}
          onMoved={forget}
        />
      )}
      {resets && (
        <MaxResetDialog
          program={resets.program}
          setsProgram={NON_CYCLE_PROGRAM}
          {...(workout && { macrocycleId: workout.macrocycleId })}
          proposals={resets.rows}
          customLifts={resets.customLifts}
          unit={unit}
          intro="You lifted past these lifts' training maxes in your program. Choose whether each one's max follows what you lifted. Either way, you won't be asked about these sets again."
          onDone={leaveWorkout}
        />
      )}
    </main>
  );
}
