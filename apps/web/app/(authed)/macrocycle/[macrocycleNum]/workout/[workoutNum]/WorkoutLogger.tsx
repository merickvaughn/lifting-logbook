'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { convertWeight } from '@lifting-logbook/core';
import {
  allSetsLogged,
  dayGroups,
  formatWarmUpWeight,
  groupTimingOf,
  groupTitle,
  isDropped,
  isHeld,
  isLiftLogged,
  isWorkoutReadOnly,
  loggedMemberSets,
  loggedSetCount,
  loggerPositions,
  maxResetRows,
  missingMaxStep,
  nextAddedSet,
  nextGroupLabel,
  nextSetNum,
  nextZoneSet,
  occurrenceKey,
  positionOfLift,
  setKey,
  unfinishedNotificationContent,
  withAddedSets,
  withoutDropped,
  type ComplexSlot,
  type LiftData,
  type LoggedComplexSet,
  type LoggedSet,
  type LoggerGroup,
} from '@lifting-logbook/view-models';
import { recordBodyWeight } from '@/lib/client-api';
import LiveStatus from '@/components/LiveStatus';
import { useTimerRowState } from '@/components/timer/WorkoutTimerProvider';
import StartTimedWorkout from '@/components/timer/StartTimedWorkout';
import { liftListing, type CustomLiftName } from '@/lib/liftNames';
import { claimMovedQuestion } from '@/lib/movedWorkoutFlag';
import BodyWeightGate, { BODY_WEIGHT_GATE_INPUT_ID } from './BodyWeightGate';
import ComplexCard from './ComplexCard';
import DayChanges from './DayChanges';
import GroupPicker, { type MadePairing } from './GroupPicker';
import LiftView, { WorkingSetItem, type LiftDayEdits, type LiftModificationsProps, type SetContext } from './LiftView';
import MaxResetDialog from './MaxResetDialog';
import MissingMaxDialog from './MissingMaxDialog';
import FinishPromptDialog from './FinishPromptDialog';
import { closeUnfinishedNotification, showUnfinishedNotification } from '@/lib/useTimerNotification';
import { markFinishedHere } from '@/lib/unfinishedReminder';
import { STAGE_HINT } from './StageRows';
import SupersetCard from './SupersetCard';
import type { WorkoutLoggerProps } from './types';
import { useDayEdits } from './useDayEdits';
import { useDayLiftChanges } from './useDayLiftChanges';
import { useDeletedRow } from './useDeletedRow';
import { useFinishWorkout } from './useFinishWorkout';
import { useLiftModifications } from './useLiftModifications';
import { useLoggedSets } from './useLoggedSets';
import { useLoggerFocus } from './useLoggerFocus';
import { useRefreshAfterWrite } from './useRefreshAfterWrite';
import { useUngroup } from './useUngroup';
import { ISO_DATE, useWorkoutDate } from './useWorkoutDate';
import { useZoneClocks, ZoneClock } from './useZoneClocks';
import {
  isQueuedFor,
  keptOnDevice,
  queuedIdOf,
  readOutbox,
  sendsInProgress,
  subscribeOutbox,
} from '@/lib/setOutbox';
import { buildComplexDraftKey, clearLiftDrafts } from './workoutDraftStorage';
import BodyWeightRow, { BODY_WEIGHT_ROW_INPUT_ID } from './BodyWeightRow';
import WeighInMoveOffer, {
  type PromptWeighIn,
  WeighInKeptNote,
  moveWeighIn,
  promptWeighInKey,
  readPromptWeighIn,
  stillRecorded,
  writePromptWeighIn,
} from './WeighInMoveOffer';
import WorkoutDateRow from './WorkoutDateRow';
import styles from './WorkoutLogger.module.css';
import WorkoutOverview from './WorkoutOverview';

// Re-exported so the tests written before the split import it unchanged (#1666).
export { MISSING_MAX_READ_TIMEOUT_MS } from './useFinishWorkout';

const NO_CUSTOM_LIFTS: readonly CustomLiftName[] = [];

/** How long Finish workout waits for a send already going before it offers the resets (#2898). */
const SEND_WAIT_MS = 3_000;

/** The max-reset dialog's intro after a logged workout moved in (#2790), whose sets weren't logged today. */
export const MOVED_IN_INTRO =
  'These lifts’ sets moved in with the workout. Choose whether each one’s training max follows what you ' +
  'lifted: after Yes or No, these sets won’t move the max again. Not now leaves them for the end of the macrocycle.';

// The logger's state lives in hooks of one purpose each, and the rules they apply in
// `@lifting-logbook/view-models` (#1666), so mobile logs a workout by the same rules.

export default function WorkoutLogger({
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  offset,
  dayNumber,
  week,
  date,
  lifts,
  customLifts,
  hasBodyweightComponent,
  isReadOnly: everySetLogged,
  initialBodyWeight,
  dayWeighIn,
  unit,
  ownMaxes,
  modifications = null,
  complexes = [],
  openLift,
  timerPositions,
  askMaxesOnOpen = false,
}: WorkoutLoggerProps) {
  const workout = { program, macrocycleNum, macrocycleId, workoutNum };
  const sets = useLoggedSets(lifts, workout);
  const { loggedSets } = sets;
  const day = useDayEdits(workout);
  const { dayEdits } = day;
  const state = { loggedSets, dayEdits };
  const refreshAfterWrite = useRefreshAfterWrite();

  // The day's supersets and circuits (#1744), each one position of the logger, on one card.
  const groups = useMemo(() => dayGroups(lifts, { loggedSets, dayEdits }), [lifts, loggedSets, dayEdits]);
  // The capped groups' zones (#2066), each started by its group's first logged set.
  const capped = useMemo(
    () =>
      groups.flatMap((group) => {
        const timing = groupTimingOf(group);
        return timing?.kind === 'cap' ?
            [{ tag: group.tag, capSeconds: timing.seconds, logged: loggedMemberSets(group.members, loggedSets) }]
          : [];
      }),
    [groups, loggedSets],
  );
  const zones = useZoneClocks(workout, capped);
  const cappedOf = (group: LoggerGroup) => capped.find((g) => g.tag === group.tag);
  const zoneOf = (group: LoggerGroup) => {
    const c = cappedOf(group);
    return c && { capSeconds: c.capSeconds, state: zones.stateOf(c) };
  };

  // A workout loggable when it opened stays loggable for the visit (`isWorkoutReadOnly`), and so
  // does one with a capped zone still running: its next round is added once the shown sets are logged.
  const [openedLoggable] = useState(!everySetLogged);
  const zoneRunning = capped.some((g) => zones.stateOf(g).status === 'running');
  const isReadOnly = isWorkoutReadOnly(everySetLogged, openedLoggable, lifts, state) && !zoneRunning;
  // The timer, when it runs on this page (#2709): each set's ▶ starts it there.
  const timer = useTimerRowState();
  const [viewMode, setViewMode] = useState<'per-lift' | 'overview'>('per-lift');
  // Closing the overview takes its button away, so focus goes to the one that opens it (#2512).
  const overviewClosed = useRef(false);
  const focusOverviewButton = (button: HTMLButtonElement | null) => {
    if (!button || !overviewClosed.current) return;
    overviewClosed.current = false;
    button.focus();
  };
  // Which day of the program this is, so "Every Day N" can be checked against it (#1848). A
  // workout with no program day says nothing.
  const dayLabel = week !== undefined && dayNumber !== undefined ? `Week ${week}, Day ${dayNumber}` : undefined;

  // Each complex slot's logged sets, by its ordinal, once a set is saved or removed on its card, so
  // the reset reads the rounds saved on this visit and a card the overview remounted shows them (#1594).
  const [complexLogged, setComplexLogged] = useState<ReadonlyMap<number, LoggedComplexSet[]>>(new Map());
  function updateComplexLogged(slot: ComplexSlot, update: (sets: LoggedComplexSet[]) => LoggedComplexSet[]) {
    setComplexLogged((prev) => new Map(prev).set(slot.ordinal, update(prev.get(slot.ordinal) ?? slot.logged)));
  }

  // Editable date — initialized from the server-provided scheduled date, user can override. Before
  // anything is logged, a changed date moves the workout, so it's kept when the lifter leaves (#2971).
  const nothingLogged =
    loggedSets.size === 0 && complexes.every((slot) => (complexLogged.get(slot.ordinal) ?? slot.logged).length === 0);
  const workoutDate = useWorkoutDate(
    workout,
    date,
    isReadOnly ? 'logged' : nothingLogged ? 'unlogged' : 'partly-logged',
    refreshAfterWrite,
  );

  // The ordinals of the complexes whose card has a save running, which the overview doesn't stop (#2180).
  const [savingComplexes, setSavingComplexes] = useState<readonly number[]>([]);

  // initialBodyWeight is non-null (and in lbs) when the server found a same-day body weight entry.
  const [bodyWeight, setBodyWeight] = useState<number | null>(initialBodyWeight);
  // Back can show the page as it was before a weigh-in was saved, and the refresh on arriving then
  // reads it (#3573): take it, so the prompt doesn't keep asking for a weight the date already has.
  const [readBodyWeight, setReadBodyWeight] = useState(initialBodyWeight);
  if (initialBodyWeight !== readBodyWeight) {
    setReadBodyWeight(initialBodyWeight);
    if (bodyWeight === null && initialBodyWeight !== null) setBodyWeight(initialBodyWeight);
  }
  // Asked whenever the workout has a bodyweight lift and no body weight, including one a swap or
  // + Lift brings in: without it the logger would offer the total load as the added load (#1608).
  const needsBodyWeight = hasBodyweightComponent && !isReadOnly && bodyWeight === null;

  async function handleBodyWeightSubmit(weight: number) {
    // The workout moves to a date changed on the prompt before the refresh below reads the page, so
    // going Back to it later finds the new date and this weigh-in (#2971).
    await workoutDate.flush();
    // The gate collects body weight in the preferred unit, and body-weight records
    // persist a per-record unit, so save it as entered. Keep the in-memory bodyWeight
    // in lbs, though — every added-load calculation subtracts it from an lbs plan load.
    await recordBodyWeight({
      date: workoutDate.date,
      weight,
      unit,
    });
    setBodyWeight(convertWeight(weight, unit, 'lbs'));
    // The Body weight row shows it, saved, so the lifter isn't left wondering whether to press Save (#2913).
    const saved = { date: workoutDate.date, weight, unit };
    setPromptSave(saved);
    if (weighInLeftBehind) {
      // Saved for the new date while the offer stood (after a reload, the prompt shows it): that
      // answers it, as a save on the Body weight row does. The old day's stays, and the page says so.
      writePromptWeighIn(promptWeighInKey(workout), null);
      setAnswered({ to: workoutDate.date, kind: 'kept', kept: weighInLeftBehind, saved });
    } else {
      setGateWeighIn(saved);
      writePromptWeighIn(promptWeighInKey(workout), saved);
    }
    setGateSaves((n) => n + 1);
    refreshAfterWrite();
  }
  // The weigh-in this workout's prompt saved, on this visit or (from the browser's storage) an
  // earlier one on this device, while it may still need moving with the workout (#3004). Edited on
  // the Body weight row, moved, or deleted, it follows; once nothing can be left behind it's cleared.
  const [gateWeighIn, setGateWeighIn] = useState<PromptWeighIn | null>(null);
  // Moves of that weigh-in, so the Body weight row opens again saying "Saved" after each.
  const [weighInMoves, setWeighInMoves] = useState(0);
  // How many times the prompt has saved, and the last weigh-in it saved: the "Saved your body
  // weight" effect is keyed on the count, not on `gateWeighIn`, so a weigh-in restored from storage
  // or moved isn't said as the prompt's save. A save that answers the offer leaves `gateWeighIn` on
  // the old day, so the save itself is kept here.
  const [gateSaves, setGateSaves] = useState(0);
  const [promptSave, setPromptSave] = useState<PromptWeighIn | null>(null);
  // Only this visit's save or move: after a reload the page's own `dayWeighIn` speaks for the day.
  const gateHere =
    (gateSaves > 0 || weighInMoves > 0) && gateWeighIn !== null && gateWeighIn.date === workoutDate.date
      ? gateWeighIn
      : undefined;
  const promptSaveHere = promptSave?.date === workoutDate.date ? promptSave : undefined;
  const promptSaved = gateHere !== undefined || promptSaveHere !== undefined;
  // A reload, or coming back before choosing, still offers to move it (#3004). Read after mount, as
  // the server can't see the browser's storage, and kept only while it can still be left behind: the
  // workout has moved off its day, nothing is logged, and the server still has it as it was saved.
  useEffect(() => {
    const key = promptWeighInKey(workout);
    const stored = readPromptWeighIn(key);
    if (!stored) return;
    if (!nothingLogged || stored.date === date) {
      writePromptWeighIn(key, null);
      return;
    }
    let live = true;
    void stillRecorded(stored).then((recorded) => {
      if (recorded === false) writePromptWeighIn(key, null);
      else if (recorded && live) setGateWeighIn((current) => current ?? stored);
    });
    return () => {
      live = false;
    };
  }, []);
  // A logged set settles the workout's day, so there's nothing left to offer.
  useEffect(() => {
    if (!nothingLogged) writePromptWeighIn(promptWeighInKey(workout), null);
  }, [nothingLogged]);
  // What the lifter's answer to the offer left on the page, for the date they answered it at:
  // a message (`note`, dropped once a later save makes it old), or the weigh-in kept on its day
  // (`kept`), with the new date's own when that is what answered it (`saved`).
  const [answered, setAnswered] = useState<
    | { to: string; kind: 'note'; note?: string }
    | { to: string; kind: 'kept'; kept: PromptWeighIn; saved?: PromptWeighIn }
    | null
  >(null);
  // A move running, and why the last one failed: no second offer while one runs (#3004 review).
  const [weighInMoving, setWeighInMoving] = useState(false);
  // The error is kept with the date the move was to, so it isn't shown under an offer for another.
  const [weighInMoveError, setWeighInMoveError] = useState<{ to: string; message: string } | null>(null);
  // The date shown, for a move that finishes after the lifter changed it.
  const shownDate = useRef(workoutDate.date);
  shownDate.current = workoutDate.date;
  // An unlogged workout moved away from the day of the prompt's weigh-in (#3004).
  const leftBehind =
    !isReadOnly &&
    nothingLogged &&
    gateWeighIn !== null &&
    gateWeighIn.date !== workoutDate.date &&
    answered?.to !== workoutDate.date &&
    // The workout's own move failed, which the date row says: the weigh-in stays with it.
    !workoutDate.error &&
    ISO_DATE.test(workoutDate.date)
      ? gateWeighIn
      : null;
  // The new date's own weigh-in, once the page has read it after the move. Moving would replace
  // it, so instead of the offer the page says both days now hold one, and lets the lifter delete
  // the old day's (#3004 usability re-run 7: without this the offer just disappeared).
  const newDateWeighIn = workoutDate.date === date ? dayWeighIn : undefined;
  const weighInLeftBehind = newDateWeighIn ? null : leftBehind;
  const weighInAlongside =
    leftBehind && newDateWeighIn
      ? { kept: leftBehind, saved: { date: workoutDate.date, weight: newDateWeighIn.weight, unit: newDateWeighIn.unit } }
      : null;
  /** Puts focus in the weight field the page shows: the prompt's, or the Body weight row's. */
  const focusWeightField = () =>
    document.getElementById(needsBodyWeight ? BODY_WEIGHT_GATE_INPUT_ID : BODY_WEIGHT_ROW_INPUT_ID)?.focus();
  // The page read the weigh-in for the date it loaded with; a moved date has its own, which the
  // kept note may already know (a Move onto a date that had one) before the page refreshes.
  const knownNewDateWeighIn = answered?.to === workoutDate.date && answered.kind === 'kept' ? answered.saved : undefined;
  const rowWeighIn =
    (workoutDate.date === date ? dayWeighIn : undefined) ?? gateHere ?? promptSaveHere ?? knownNewDateWeighIn;

  // What to show a stored `lift` as: a row can be stored under a custom lift's id or a catalog id
  // (#1760). Writes keep the stored `lift`, which the API matches on.
  const liftName = useMemo(
    () => liftListing(lifts.map((lift) => lift.lift), customLifts ?? NO_CUSTOM_LIFTS),
    [lifts, customLifts],
  );

  const mods = useLiftModifications({ workout, lifts, isReadOnly, loggedSets, ownMaxes, bodyWeight, pageLists: modifications });
  // Once the end mark is saved, a reminder that the workout wasn't finished goes: the notification
  // and the banner (#3395). A failed write leaves both, since the workout is still unfinished.
  const finishedPath = useRef('');
  const finish = useFinishWorkout({
    program,
    macrocycleNum,
    macrocycleId,
    workoutNum,
    lifts,
    loggedSets,
    onEnded: () => {
      void closeUnfinishedNotification(finishedPath.current);
      markFinishedHere({ program, macrocycleNum, workoutNum });
    },
  });
  /** The set and toggle drafts of a lift, with today's added sets. */
  const clearDrafts = (lift: LiftData) => clearLiftDrafts(workout, withAddedSets(lift, dayEdits));
  const changes = useDayLiftChanges(workout, clearDrafts, liftName);

  const positions = useMemo(() => loggerPositions(lifts, groups), [lifts, groups]);
  // Which position is shown, what the last grouping did, and where focus goes once the page has it.
  const focus = useLoggerFocus(positions, lifts, complexes, openLift, changes.refreshing);
  const { container, shownPosition, setShownPosition, shownComplex, setShownComplex } = focus;
  /** Every set of a position is logged in `st`; a capped group is done once its zone is over (#2066). */
  const isPositionLogged = (p: (typeof positions)[number], st: typeof state) => {
    if (p.kind !== 'group') {
      const lift = lifts[p.index];
      return lift !== undefined && isLiftLogged(lift, st);
    }
    const zone = zoneOf(p.group);
    if (zone) return zone.state.status === 'over';
    return p.group.members.every((m) => isLiftLogged(m, st));
  };
  // Said once the logger has replaced the prompt: its status line must already be in the page,
  // empty, for the message to be read (#1838), so not from the prompt's submit. Focus goes to the
  // lift shown, the next thing to log, rather than falling to the page with the prompt's field.
  useEffect(() => {
    if (!promptSave || gateSaves === 0) return;
    focus.toPosition(shownPosition);
    focus.announce(`Saved your body weight, ${promptSave.weight} ${promptSave.unit}.`);
  }, [gateSaves]);
  // After a Move, once the logger shows the Body weight row it leads to (on the prompt, the answer
  // opens the logger): in an effect, as the row isn't in the page until this render commits.
  const [focusWeightAfter, setFocusWeightAfter] = useState(0);
  useEffect(() => {
    if (focusWeightAfter > 0) focusWeightField();
  }, [focusWeightAfter]);
  // The offer appears where the lifter isn't looking, below the date they changed (#3004).
  const leftBehindKey = weighInLeftBehind && `${weighInLeftBehind.date}>${workoutDate.date}`;
  useEffect(() => {
    if (!weighInLeftBehind) return;
    focus.announce(
      `The workout is now on ${workoutDate.date}. Your weigh-in of ${weighInLeftBehind.weight} ${weighInLeftBehind.unit} is still on ${weighInLeftBehind.date}: move it or keep it, below.`,
    );
  }, [leftBehindKey]);
  const alongsideKey = weighInAlongside && `${weighInAlongside.kept.date}+${weighInAlongside.saved.date}`;
  useEffect(() => {
    if (!weighInAlongside) return;
    const { kept, saved } = weighInAlongside;
    focus.announce(
      `${saved.date} already has a weigh-in of ${saved.weight} ${saved.unit}, so yours of ${kept.weight} ${kept.unit} stays on ${kept.date}. You can delete it, below.`,
    );
  }, [alongsideKey]);

  const ungroup = useUngroup({
    workout,
    unpair: day.unpair,
    edited: (key, record) => sets.edited(key, record),
    refresh: () => changes.changed(),
    onDone(group, message) {
      const first = group.members[0];
      focus.announce(message, first && { kind: 'lift', key: occurrenceKey(first) });
    },
  });

  // The set whose edit was last saved, and what the status line said then: the row says it too while
  // that line stands, which the lifter's next action replaces or clears (#2485).
  const [saved, setSaved] = useState<{ key: string; message: string } | null>(null);

  // A status line saying a set is not sent yet, and the queue entry it's about: the line goes once
  // that entry has left the queue or been refused (#2897). Left standing, it would tell a screen
  // reader user the set still waits after it reached the server. Any change counts, as a sent
  // delete says nothing more, and another tab may have sent it.
  const notSent = useRef<{ message: string; queueId: string } | null>(null);
  const { clearStatusIf } = focus;
  useEffect(
    () =>
      subscribeOutbox(() => {
        const line = notSent.current;
        if (!line) return;
        const entry = readOutbox().find((q) => q.id === line.queueId);
        if (entry && entry.refused === undefined) return;
        notSent.current = null;
        clearStatusIf((status) => status === line.message);
      }),
    [clearStatusIf],
  );

  /** Says `done` on the status line, adding that it's not sent yet when `queueId` names its entry. */
  function announceWrite(done: string, queueId: string | null): string {
    const message = queueId === null ? `${done}.` : `${done}, not sent yet.`;
    focus.announce(message);
    notSent.current = queueId === null ? null : { message, queueId };
    return message;
  }

  // The lift a set was last deleted from, and the position shown then: a lifter who has moved to
  // another position isn't brought back (#2483).
  const deletedFrom = useRef<{ lift: string; position: number } | null>(null);
  const rowDeleted = useDeletedRow(() => {
    const from = deletedFrom.current;
    if (from && from.position === shownPosition) focus.toLift(from.lift);
  });

  /** The lift as the logger shows it: today's added sets, planned as it plans now. */
  const shown = (lift: LiftData) => mods.planned(withAddedSets(lift, dayEdits));

  // A run that ran out waits for the next set or complex round logged to ask whether to finish (#3394).
  const askOnNextLog = useRef(false);
  function askIfWaiting() {
    if (!askOnNextLog.current) return;
    askOnNextLog.current = false;
    setAskFinish(true);
  }
  function handleLogged(lift: LiftData, key: string, record: LoggedSet, setNum: number, row: HTMLElement | null) {
    mods.logged(lift, record);
    sets.logged(key, record);
    askIfWaiting();
    const queueId = queuedIdOf(record.id);
    // Not from a lifter who went on to another set while this one saved (the rule `useRowFocus`
    // keeps), and not a set kept to send later, which stays in sight, "Not sent yet" (#2878).
    const active = document.activeElement;
    const here = !active || active === document.body || !!row?.contains(active);
    const moved = here && queueId === null ? moveOnIfDone(lift, key, record) : null;
    // Said on the status line, as the colour and check mark aren't (#1877).
    const said = announceWrite(`Logged ${liftName(lift.lift)}, set ${setNum}${moved ? `. ${moved.say}` : ''}`, queueId);
    if (moved?.toOverview) sayInOverview.current = said;
    // A set kept to send later wrote nothing, and offline a refresh can't load (#2878).
    if (queueId === null) refreshAfterWrite();
  }

  /**
   * Once the shown lift or group has no set left to log (#3393): shows the next position that
   * still has one, as → does, looking past the end to the first; with none left, a complex with no
   * round saved, as → does after the last lift, and then the overview and finish view. What to add
   * to the logged message, or null where nothing moves: a set of another position, a position
   * still with sets to log, or a complex's card.
   */
  function moveOnIfDone(lift: LiftData, key: string, record: LoggedSet): { say: string; toOverview: boolean } | null {
    if (viewMode !== 'per-lift' || shownComplex !== null) return null;
    const at = Math.min(shownPosition, Math.max(positions.length - 1, 0));
    const shownAt = positions[at];
    if (!shownAt || positionOfLift(positions, lifts, occurrenceKey(lift)) !== at) return null;
    const after = { loggedSets: new Map(loggedSets).set(key, record), dayEdits };
    // Every set logged, too: a capped group whose time is up is done, but a lifter logging its sets
    // over time isn't moved off it before the last.
    const members = shownAt.kind === 'group' ? shownAt.group.members : [lift];
    if (!isPositionLogged(shownAt, after) || !members.every((m) => isLiftLogged(m, after))) return null;
    const indexed = positions.map((p, i) => ({ p, i }));
    const next = [...indexed.slice(at + 1), ...indexed.slice(0, at)].find(({ p }) => !isPositionLogged(p, after));
    if (!next) {
      const complexAt = complexes.findIndex((slot) => (complexLogged.get(slot.ordinal) ?? slot.logged).length === 0);
      const complex = complexes[complexAt];
      if (complex) {
        goToComplex(complexAt);
        return { say: `Next: ${complex.complex.name}, complex`, toOverview: false };
      }
      setOverviewByMove(true);
      setViewMode('overview');
      return { say: 'Every lift is logged, ready to finish', toOverview: true };
    }
    focus.toPosition(next.i);
    const name = next.p.kind === 'group' ? groupTitle(next.p.group) : liftName(lifts[next.p.index]?.lift ?? '');
    return { say: `Next: ${name}`, toOverview: false };
  }
  // The logged message, for the overview's own status line: the logger's goes with its view, and a
  // region must be in the page, empty, before its text arrives to be read (#1838).
  const sayInOverview = useRef<string | null>(null);
  const [overviewStatus, setOverviewStatus] = useState('');
  // Opened by the move, the overview puts focus on its title, not on ✕, where one more Enter from a
  // lifter logging with Enter would leave it.
  const [overviewByMove, setOverviewByMove] = useState(false);
  useEffect(() => {
    if (viewMode !== 'overview') {
      setOverviewStatus('');
      setOverviewByMove(false);
      return;
    }
    if (sayInOverview.current === null) return;
    setOverviewStatus(sayInOverview.current);
    sayInOverview.current = null;
  }, [viewMode]);

  const onLift = shownComplex === null;
  const nextComplex = complexes[onLift ? 0 : shownComplex + 1];

  /** Moves to a complex's card below the lifts (#1877), focusing its heading as a position's is. */
  function goToComplex(index: number) {
    const slot = complexes[index];
    if (!slot) return;
    setShownComplex(index);
    const heading = document.getElementById(`complex-${slot.ordinal}-heading`);
    heading?.scrollIntoView?.({ block: 'start' });
    heading?.focus();
  }

  /** An edit saved, or cancelled with the set as it was: Cancel hands back the stored set itself. */
  function handleEdited(lift: LiftData, key: string, record: LoggedSet, setNum: number) {
    const changed = record !== loggedSets.get(key);
    sets.edited(key, record);
    if (!changed) return;
    const queueId = queuedIdOf(record.id);
    const message = announceWrite(`Saved ${liftName(lift.lift)}, set ${setNum}`, queueId);
    setSaved({ key, message });
    if (queueId === null) refreshAfterWrite();
  }

  /** Adds a set after the lift's last, prefilled from it: what was logged, or else what was planned. */
  function handleAddSet(lift: LiftData) {
    const added = nextAddedSet(lift, shown(lift), loggedSets, bodyWeight);
    if (added) day.addSet(occurrenceKey(lift), added);
  }

  /** A pairing for this workout only (#1744): kept on the device, its tag the next free letter. */
  function handlePair(made: MadePairing) {
    const label = nextGroupLabel(lifts, state);
    const first = made.members[0];
    if (label === undefined || !first) {
      focus.announce('This workout has no group letter left.');
      return;
    }
    day.pair({ label, members: made.members.map(({ lift, occurrence }) => ({ lift, ...(occurrence ? { occurrence } : {}) })) });
    changes.close();
    focus.announce(made.message, { kind: 'group', key: first.key });
  }

  // Per-set drafts are cleared as each set logs, which can't reach a draft written on a different
  // tab/device than the one that logged the set — sweep the whole workout's drafts here as a
  // backstop before leaving the page. Then, for each lift changed today, ask whether its training
  // max follows what was lifted (#1580).
  const resetRows = (readAgainstPlan = openedLoggable, forLifts = lifts, sets = loggedSets) =>
    maxResetRows({
      ...state,
      loggedSets: sets,
      lifts: forLifts,
      complexes,
      complexLogged,
      modificationsByLift: mods.modificationsByLift,
      bodyWeight,
      openedLoggable: readAgainstPlan,
    });
  function handleFinishWorkout() {
    // Sets whose Log is queued keep sending after the workout is left (#2878); say so first.
    const queued = readOutbox().filter((q) => !q.deleted && isQueuedFor(q, workout));
    const unsent = queued.filter((q) => q.refused === undefined).length;
    const waiting = unsent === 1 ? '1 set hasn’t' : `${unsent} sets haven’t`;
    if (unsent > 0 && !window.confirm(`${waiting} been sent yet. ${keptOnDevice(unsent)} Finish anyway?`)) {
      return;
    }
    for (const l of lifts) clearDrafts(l);
    finishedPath.current = window.location.pathname;
    day.finish();
    // A set not sent yet has no record to hold, so its lift's max waits for another day (#2878).
    // A send already going may store one first: it's waited for, briefly, and a set it sent is
    // offered as stored (#2898).
    const rowsAfter = (sent: ReadonlyMap<string, LoggedSet>) => {
      const waiting = readOutbox().filter((q) => !q.deleted && isQueuedFor(q, workout));
      const sets = new Map([...loggedSets].map(([key, set]) => [key, sent.get(set.id) ?? set]));
      return resetRows(
        openedLoggable,
        lifts.filter((l) => !waiting.some((q) => setKey(q.request, 0) === setKey(l, 0))),
        sets,
      );
    };
    const sending = sendsInProgress(SEND_WAIT_MS);
    finish.start(sending ? sending.then(rowsAfter) : rowsAfter(new Map()));
  }
  // A logged workout just moved in (#2790): its sets are asked about once, on arrival, as Finish
  // workout asks about a day's (the owner's decision 2). Sets already held ask nothing. They were
  // logged against no plan of this workout's, so they are read against its plan, as on a visit that
  // opened loggable, though the workout now opens fully logged.
  const askedOnOpen = useRef(false);
  useEffect(() => {
    if (!askMaxesOnOpen || askedOnOpen.current) return;
    askedOnOpen.current = true;
    // Back to the workout restores the props that ask; the move was asked about once already.
    // A page with no macrocycle id has no key to record it under, so it asks, as before.
    if (macrocycleId && !claimMovedQuestion(macrocycleId, workoutNum)) return;
    finish.askResets(resetRows(true));
    // Once, from the sets the page opened with.
  }, [askMaxesOnOpen]);

  const finishDialog = finish.maxResets ? (
    <MaxResetDialog
      program={program}
      macrocycleId={macrocycleId}
      proposals={finish.maxResets}
      {...(customLifts && { customLifts })}
      unit={unit}
      {...(finish.askedForMove && { intro: MOVED_IN_INTRO })}
      onAnswered={(row) => {
        // Finish workout leaves the page, so only storage needs the answer. A moved-in workout's
        // question stays on it, where Finish workout could otherwise ask about the same sets.
        if (!finish.askedForMove) return day.rememberAnswer(row.readSets);
        day.answeredHere(row.readSets);
        sets.held(row.recordIds);
      }}
      onDone={() => {
        // Finish workout leaves the page; a moved-in workout's question stays on it, so focus
        // goes back to the lift shown rather than to nowhere.
        if (finish.resetsDone()) focus.toPosition(focus.shownPosition);
      }}
    />
  ) : finish.missingMaxes ? (
    <MissingMaxDialog
      program={program}
      missing={finish.missingMaxes}
      unit={unit}
      // The missing-max row steps by the lift's own increment, as its plan does.
      stepFor={(liftId) => missingMaxStep(lifts, liftId)}
      onDone={finish.leave}
    />
  ) : null;
  // Ending the day with sets left (#2051): once a set is logged and before every set is.
  const setCount = loggedSetCount(lifts, state);
  const setsLeft = setCount.planned - setCount.logged;
  // A saved complex round counts as a start too: a lifter may do the complex first.
  const roundsSaved = complexes.some((slot) => (complexLogged.get(slot.ordinal) ?? slot.logged).length > 0);
  const canEndEarly = !isReadOnly && (setCount.logged > 0 || roundsSaved) && !allSetsLogged(lifts, state);
  const endEarlyNoteId = useId();
  const endEarlyFooterId = useId();
  const stageHintId = useId();
  // Says a saved round is kept, since the count is of sets only.
  const setsLoggedText = `${setCount.logged} of ${setCount.planned} sets logged${roundsSaved ? ', complex rounds saved' : ''}`;
  function handleEndEarly() {
    const sets = setsLeft === 1 ? '1 set' : `${setsLeft} sets`;
    if (!window.confirm(`End the workout with ${sets} unlogged? They stay unlogged, and you can still log them here later.`)) return;
    handleFinishWorkout();
  }
  // When the timed run ends, whether to finish the workout now (#3394). End timer asks at once. A
  // run that runs out ends on its last set's own time, when that set's reps are due (#3392), so it
  // asks once a set is logged, unless every set already is. Not on a workout that can't be finished
  // from here: read-only, or with nothing logged yet.
  const [askFinish, setAskFinish] = useState(false);
  const runEnded = timer?.runEnded;
  const seenEnd = useRef(runEnded?.seq ?? 0);
  const canFinish = !isReadOnly && (canEndEarly || allSetsLogged(lifts, state));
  useEffect(() => {
    if (!runEnded || runEnded.seq === seenEnd.current) return;
    seenEnd.current = runEnded.seq;
    askOnNextLog.current = runEnded.how === 'ran-out' && !isReadOnly && !allSetsLogged(lifts, state);
    if (!askOnNextLog.current && canFinish) setAskFinish(true);
    // Away from the page when the run ended, the question goes unseen: the tab's notification says
    // the workout is still open (#3395). In front, the question does that job.
    if (canFinish && runEnded.away && timer?.remindersOn) {
      void showUnfinishedNotification({
        ...unfinishedNotificationContent(workoutNum, setsLeft),
        url: window.location.pathname,
      });
    }
    // Once per end: the logged state is read as it is at that moment.
  }, [runEnded]);
  // A new run drops a question still waiting.
  useEffect(() => {
    if (!timer?.running) return;
    askOnNextLog.current = false;
    setAskFinish(false);
  }, [timer?.running]);
  const finishPrompt = (
    <FinishPromptDialog
      open={askFinish && !finish.finishing}
      setsLeft={setsLeft}
      onFinish={() => {
        setAskFinish(false);
        if (allSetsLogged(lifts, state)) handleFinishWorkout();
        else handleEndEarly();
      }}
      onLater={() => setAskFinish(false)}
    />
  );
  // Tied to the text beside it, which says what it does (#2051).
  const endEarlyButton = (describedBy: string) => canEndEarly && (
    <button
      className={styles.endEarlyBtn}
      type="button"
      aria-describedby={describedBy}
      onClick={handleEndEarly}
      disabled={finish.finishing}
    >
      {finish.finishing ? 'Finishing…' : 'End workout'}
    </button>
  );
  const finishButton = allSetsLogged(lifts, state) && (
    <button
      className={styles.finishBtn}
      type="button"
      onClick={handleFinishWorkout}
      disabled={finish.finishing}
    >
      {finish.finishing ? 'Finishing…' : 'Finish workout'}
    </button>
  );

  // Body weight gate
  /**
   * Moves the weigh-in left behind to the workout's date (#3004). The move is held here, not in the
   * offer, so a date changed while it runs can't start a second one, and it settles against the
   * date shown when it finishes.
   */
  async function moveLeftBehind(weighIn: PromptWeighIn, to: string) {
    setWeighInMoving(true);
    setWeighInMoveError(null);
    const outcome = await moveWeighIn(weighIn, to, workoutDate.flush);
    setWeighInMoving(false);
    const key = promptWeighInKey(workout);
    if (outcome.kind === 'failed') {
      setWeighInMoveError({ to, message: outcome.message });
      return;
    }
    if (outcome.kind === 'not-rescheduled') return;
    if (outcome.kind === 'changed') {
      // Edited or deleted elsewhere since it was saved: offered as it is now, or not at all.
      const { current } = outcome;
      setGateWeighIn(current);
      writePromptWeighIn(key, current);
      const message = current
        ? `Your weigh-in on ${weighIn.date} is now ${current.weight} ${current.unit}, so nothing was moved. Move that one, or keep it.`
        : `Your weigh-in on ${weighIn.date} was deleted since, so there’s nothing to move.`;
      if (current) setWeighInMoveError({ to, message });
      else if (shownDate.current === to) setAnswered({ to, kind: 'note', note: message });
      focus.announce(message);
      return;
    }
    if (outcome.kind === 'occupied') {
      // The new date's own weigh-in stays: nothing to move, and the old day's is the lifter's to keep or delete.
      writePromptWeighIn(key, null);
      const message = `${to} already has a weigh-in of ${outcome.existing.weight} ${outcome.existing.unit}, so yours stays on ${weighIn.date}.`;
      if (shownDate.current === to) {
        setAnswered({ to, kind: 'kept', kept: weighIn, saved: outcome.existing });
        // On the prompt, the new date's weigh-in is the workout's body weight, so the logger opens
        // rather than asking for a weight the date already has.
        setBodyWeight(convertWeight(outcome.existing.weight, outcome.existing.unit, 'lbs'));
        setFocusWeightAfter((n) => n + 1);
      }
      focus.announce(message);
      refreshAfterWrite();
      return;
    }
    const moved = { ...weighIn, date: to };
    setGateWeighIn(moved);
    // Answered: a reload has the server's weigh-in for the new date, and nothing to offer.
    writePromptWeighIn(key, null);
    if (shownDate.current === to) {
      setWeighInMoves((n) => n + 1);
      setFocusWeightAfter((n) => n + 1);
      setAnswered({ to, kind: 'note', note: outcome.message });
      // On the prompt, the moved weigh-in is the workout's body weight, so the logger opens.
      setBodyWeight(convertWeight(moved.weight, moved.unit, 'lbs'));
    }
    // Otherwise the workout has moved on again, and the offer comes back for the new date.
    focus.announce(outcome.message);
    refreshAfterWrite();
  }
  // The offer to move a weigh-in the workout left on another day (#3004), before the weight field
  // on the prompt and on the logger. Either choice puts focus in the weight field it leads to.
  // While a move runs its buttons are disabled, so a date changed meanwhile can't start a second.
  const weighInOffer = weighInLeftBehind && (
    <WeighInMoveOffer
      weighIn={weighInLeftBehind}
      to={workoutDate.date}
      moving={weighInMoving}
      error={weighInMoveError?.to === workoutDate.date ? weighInMoveError.message : null}
      onMove={() => void moveLeftBehind(weighInLeftBehind, workoutDate.date)}
      onKept={() => {
        setAnswered({ to: workoutDate.date, kind: 'kept', kept: weighInLeftBehind });
        writePromptWeighIn(promptWeighInKey(workout), null);
        focus.announce(`Kept your weigh-in on ${weighInLeftBehind.date}. Enter your body weight for ${workoutDate.date}.`);
        focusWeightField();
      }}
    />
  );
  // Once answered, what happened, shown where the offer was. A weigh-in kept on its day can still
  // be deleted here, for a lifter who didn't weigh in that day after all.
  const answeredHere = !isReadOnly && answered?.to === workoutDate.date ? answered : null;
  const keptHere = answeredHere?.kind === 'kept' ? answeredHere : weighInAlongside;
  const answeredNotice = keptHere ? (
    <WeighInKeptNote
      key={keptHere.kept.date}
      weighIn={keptHere.kept}
      {...(keptHere.saved && { saved: keptHere.saved })}
      onDeleted={(message) => {
        // Gone from the server, so it's no longer offered for moving on a later date change.
        setGateWeighIn(null);
        writePromptWeighIn(promptWeighInKey(workout), null);
        setAnswered({ to: workoutDate.date, kind: 'note', note: message });
        focus.announce(message);
        // The button is gone, so focus goes to the weight field rather than the page body.
        focusWeightField();
        refreshAfterWrite();
      }}
    />
  ) : answeredHere?.kind === 'note' && answeredHere.note ? (
    // In the offer's box, so it keeps the offer's space above the weight field.
    <div className={styles.weighInMove}>
      <p className={styles.weighInMoveText}>{answeredHere.note}</p>
    </div>
  ) : null;

  if (needsBodyWeight) {
    return (
      <BodyWeightGate
        notice={weighInOffer || answeredNotice}
        date={workoutDate.date}
        dateError={workoutDate.error}
        onDateChange={workoutDate.change}
        offerToday={nothingLogged}
        onSubmit={handleBodyWeightSubmit}
        held={weighInMoving}
        unit={unit}
      />
    );
  }

  /** The position a lift is shown in: its own, or its group's. */
  const positionOf = (liftIdx: number) => {
    const lift = lifts[liftIdx];
    return lift ? Math.max(positionOfLift(positions, lifts, occurrenceKey(lift)), 0) : 0;
  };

  // Back to the planned sets, Reschedule and the timer, where the other workout pages put theirs (#2514).
  const backLink = (
    <Link href={`/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail`} className={`${styles.backLink} focus-ring`}>
      ‹ Workout details
    </Link>
  );

  if (viewMode === 'overview') {
    return (
      <WorkoutOverview
        workoutNum={workoutNum}
        focusTitle={overviewByMove}
        backLink={backLink}
        {...(dayLabel && { dayLabel })}
        lifts={lifts.map((lift) => withoutDropped(lift, shown(lift), state))}
        bodyWeight={bodyWeight}
        liftName={liftName}
        loggedSets={loggedSets}
        unit={unit}
        onClose={() => {
          overviewClosed.current = true;
          setViewMode('per-lift');
        }}
        onGoTo={(i) => {
          focus.toPosition(positionOf(i));
          setViewMode('per-lift');
        }}
      >
        {/* Shown as well as said: the view changed by itself, so a sighted lifter is told why too. */}
        <LiveStatus className={styles.overviewNote}>{overviewStatus}</LiveStatus>
        {finishButton}
        {canEndEarly && (
          <p id={endEarlyNoteId} className={styles.setsLeftNote}>
            {setsLoggedText}. Finish workout appears once every set is logged; End workout finishes now and
            leaves the rest unlogged.
          </p>
        )}
        {endEarlyButton(endEarlyNoteId)}
        {finishDialog}
        {finishPrompt}
      </WorkoutOverview>
    );
  }

  const grouped = new Set(groups.flatMap((g) => g.members.map(occurrenceKey)));

  /**
   * The day's changes to a lift (#1579), and its Superset with… (#1744). Absent when read-only.
   * `shownLift` is `shown(lift)`, passed where the caller already has it.
   */
  function editsFor(lift: LiftData, shownLift: LiftData = shown(lift)): LiftDayEdits | undefined {
    if (isReadOnly) return undefined;
    return {
      isHeld: (setNum) => isHeld(lift, setNum, dayEdits),
      isDropped: (setNum) => isDropped(lift, setNum, state),
      onDrop: (setNum) => {
        day.drop(setKey(lift, setNum));
        focus.announce(`Skipped ${liftName(lift.lift)}, set ${setNum}, for today.`);
      },
      onUndoDrop: (setNum) => {
        day.undoDrop(setKey(lift, setNum));
        focus.announce(`Brought back ${liftName(lift.lift)}, set ${setNum}.`);
      },
      ...(nextSetNum(shownLift) !== undefined && { onAddSet: () => handleAddSet(lift) }),
      ...(!lift.focus && {
        onSwap: () => changes.open({ kind: 'swap', lift }),
        onRemove: () =>
          void changes.remove(lift).then((removed) => {
            // Said, and focus kept off the page body, since the lift's card goes with its button (#2669).
            if (removed) {
              focus.announce(`Removed ${liftName(lift.lift)} from today.`, { kind: 'removed', key: occurrenceKey(lift) });
            }
          }),
      }),
      ...(!lift.focus &&
        !grouped.has(occurrenceKey(lift)) && {
          onSupersetWith: () => changes.open({ kind: 'group', startWith: occurrenceKey(lift) }),
        }),
      removing: changes.isRemoving(lift),
      busy: changes.busy,
      error: changes.errorFor(lift),
    };
  }

  /** The workout and the handlers a lift's sets log with. */
  function contextFor(lift: LiftData): SetContext {
    return {
      bodyWeight,
      isReadOnly,
      loggedSets,
      editingSet: sets.editingSet,
      savedSet: saved?.message === focus.status ? saved.key : null,
      program,
      macrocycleNum,
      macrocycleId,
      workoutNum,
      date: workoutDate.date,
      unit,
      ...(timerPositions?.[occurrenceKey(lift)] !== undefined && { timerIndex: timerPositions[occurrenceKey(lift)] }),
      ...(!isReadOnly && { stageHint: stageHintId }),
      onLogged: (key, record, setNum, row) => handleLogged(lift, key, record, setNum, row),
      onEditStart: (key) => {
        // Cleared, so saving the same set twice is announced twice.
        focus.announce('');
        sets.startEdit(key);
      },
      onEditSave: (key, record, setNum) => handleEdited(lift, key, record, setNum),
      onDeleted: (key, setNum, row, keptId) => {
        // Read before `deleted` takes it: a queued set's delete wrote nothing to refresh for (#2878),
        // nor did a saved set's delete kept to send later (#2897), and offline a refresh can't load.
        const wasQueued = queuedIdOf(loggedSets.get(key)?.id ?? '') !== null;
        sets.deleted(key);
        deletedFrom.current = { lift: occurrenceKey(lift), position: shownPosition };
        rowDeleted(row);
        announceWrite(`Deleted ${liftName(lift.lift)}, set ${setNum}`, keptId ?? null);
        if (!wasQueued && keptId === undefined) refreshAfterWrite();
      },
    };
  }

  function modsFor(lift: LiftData): LiftModificationsProps {
    return {
      modifications: mods.listFor(lift),
      activeModifications: mods.active(lift),
      amounts: mods.amounts(lift),
      onAmountChange: (id, value) => mods.setAmount(lift, id, value),
      onRefreshModifications: () => mods.refresh(lift.lift),
    };
  }

  function liftView(lift: LiftData, inGroup: boolean, shownLift: LiftData = shown(lift)) {
    const edits = editsFor(lift, shownLift);
    return (
      <LiftView
        lift={shownLift}
        name={liftName(lift.lift)}
        {...(lift.replaces !== undefined && { standsInFor: liftName(lift.replaces) })}
        {...(edits && { edits })}
        ownMaxNote={mods.ownMaxNote(lift, liftName(lift.lift))}
        onToggleModification={(id) => mods.toggle(lift, id)}
        onModificationAdded={(modification) => {
          mods.added(lift, modification);
          refreshAfterWrite();
        }}
        context={contextFor(lift)}
        mods={modsFor(lift)}
        inGroup={inGroup}
      />
    );
  }

  /**
   * A group's card. Each member is planned, and its day edits and handlers built, once, not once
   * per set row. A set logged on it carries the group's tag (#1744).
   */
  function groupCard(group: LoggerGroup) {
    const byKey = new Map(
      group.members.map((lift) => {
        const shownLift = shown(lift);
        const view = { lift, shownLift, edits: editsFor(lift, shownLift), context: contextFor(lift), mods: modsFor(lift) };
        return [occurrenceKey(lift), view] as const;
      }),
    );
    const zone = zoneOf(group);
    const shownMembers = [...byKey.values()].map((m) => m.shownLift);
    const next = zone && nextZoneSet(shownMembers, loggedSets, (lift, setNum) => isDropped(lift, setNum, state));
    const cappedGroup = cappedOf(group);
    const isOverTime = cappedGroup && (() => zones.isOverTime(cappedGroup));
    // The timer runs the group round by round from its first lift's first round (#2709).
    const leadIndex = group.members[0] && timerPositions?.[occurrenceKey(group.members[0])];
    const firstRound = timer === null || leadIndex === undefined ? null : timer.setIndexOf(leadIndex, 'Round 1');
    return (
      <SupersetCard
        key={group.label}
        group={group}
        members={shownMembers}
        {...(zone && {
          zone: {
            ...zone,
            next,
            nextName: next && liftName(next.lift.lift),
            onAddRound: () => {
              for (const m of byKey.values()) handleAddSet(m.lift);
            },
          },
        })}
        dayNumber={dayNumber}
        isReadOnly={isReadOnly}
        {...(timer !== null && firstRound !== null && !isReadOnly && { onTimeRounds: () => timer.startAtSet(firstRound) })}
        busy={ungroup.isBusy(group.label)}
        error={ungroup.errorFor(group.label)}
        renderMember={(member) => {
          const m = byKey.get(occurrenceKey(member));
          return m && liftView(m.lift, true, m.shownLift);
        }}
        renderSet={(member, set) => {
          const m = byKey.get(occurrenceKey(member));
          return (
            m && (
              <WorkingSetItem
                lift={member}
                set={set}
                edits={m.edits}
                context={m.context}
                mods={m.mods}
                liftLabel={liftName(m.lift.lift)}
                setGroup={group.tag}
                {...(isOverTime && { isOverTime })}
              />
            )
          );
        }}
        onUngroup={(scope) => void ungroup.ungroup(group, scope, state)}
      />
    );
  }

  // A lift removed for the day can leave the index past the end once the page refreshes.
  const positionIdx = Math.min(shownPosition, Math.max(positions.length - 1, 0));
  const position = positions[positionIdx];
  const nextPosition = positions[positionIdx + 1];
  const nextLift = nextPosition?.kind === 'lift' ? lifts[nextPosition.index] : undefined;
  const shownZone = position?.kind === 'group' ? zoneOf(position.group) : undefined;
  const nextPlanned = onLift && nextLift ? mods.planned(nextLift) : undefined;
  const positionName = (p: (typeof positions)[number]) =>
    p.kind === 'group' ? groupTitle(p.group) : liftName(lifts[p.index]?.lift ?? '');
  const positionLogged = (p: (typeof positions)[number]) => isPositionLogged(p, state);

  const shownName = onLift ? position && positionName(position) : complexes[shownComplex]?.complex.name;
  // What the bottom strip's button goes to: the next position, or after the last lift the complexes
  // below it (#1877).
  const next =
    onLift && nextPosition ?
      { name: positionName(nextPosition), label: positionName(nextPosition), go: () => focus.toPosition(positionIdx + 1) }
    : nextComplex ?
      {
        name: nextComplex.complex.name,
        label: `${nextComplex.complex.name}, complex`,
        go: () => goToComplex(onLift ? 0 : shownComplex + 1),
      }
    : undefined;
  // Where the strip's back button goes, as `next` turned around (#2880): the position before, or from
  // the first complex the last position.
  const previousAt = onLift ? positionIdx - 1 : shownComplex - 1;
  const previousPosition = onLift ? positions[previousAt] : undefined;
  const previousComplex = onLift ? undefined : complexes[previousAt];
  const lastPosition = positions[positions.length - 1];
  const previous =
    previousPosition ? { label: positionName(previousPosition), go: () => focus.toPosition(previousAt) }
    : previousComplex ? { label: `${previousComplex.complex.name}, complex`, go: () => goToComplex(previousAt) }
    : !onLift && lastPosition ? { label: positionName(lastPosition), go: () => focus.toPosition(positions.length - 1) }
    : undefined;

  // + Group's lifts: the day's, each named, and marked with the group it is already in.
  const groupOf = new Map(groups.flatMap((g) => g.members.map((m) => [occurrenceKey(m), groupTitle(g)] as const)));
  const groupPicker = changes.picker?.kind === 'group' && (
    <GroupPicker
      key={changes.picker.startWith ?? 'new'}
      workout={workout}
      lifts={lifts
        .filter((l) => !l.focus)
        .map((l) => ({
          key: occurrenceKey(l),
          lift: l.lift,
          ...(l.occurrence ? { occurrence: l.occurrence } : {}),
          name: liftName(l.lift),
          ...(groupOf.has(occurrenceKey(l)) && { groupedIn: groupOf.get(occurrenceKey(l)) }),
        }))}
      customLifts={customLifts ?? NO_CUSTOM_LIFTS}
      offset={offset}
      dayNumber={dayNumber}
      {...(changes.picker.startWith !== undefined && { startWith: changes.picker.startWith })}
      onPair={handlePair}
      onChanged={(made) => {
        if (made) focus.announce(made.message, made.focus);
        changes.changed();
      }}
      onClose={changes.close}
    />
  );

  // Per-lift view
  return (
    <div className={styles.container} ref={container}>
      {backLink}
      <header className={styles.header}>
        <h1 className={styles.screenTitle}>
          Workout {workoutNum}
          {dayLabel && <span className={styles.screenDay}> · {dayLabel}</span>}
        </h1>
        <button
          ref={focusOverviewButton}
          className={`${styles.viewToggle} ${styles.overviewToggle}`}
          type="button"
          onClick={() => setViewMode('overview')}
        >
          {/* Finish and End workout are there once a set is logged, from any lift (#2176). */}
          {canEndEarly || finishButton ? 'Overview and finish' : 'Overview'}
        </button>
      </header>

      {/* The timed start (#3067), until the timer runs: then the dock has its controls, and the
          sets keep the room. */}
      {timer && !timer.running && !isReadOnly && (
        <div className={styles.timedStart}>
          <StartTimedWorkout onLogger />
        </div>
      )}

      <WorkoutDateRow
        date={workoutDate.date}
        error={workoutDate.error}
        onChange={workoutDate.change}
        offerToday={!isReadOnly && nothingLogged}
      />
      {/* Before the Body weight row, so it's read before the empty field invites a second weigh-in. */}
      {weighInOffer}
      {answeredNotice}
      {!isReadOnly && (
        <BodyWeightRow
          // Opened again after a weigh-in moves here, so it says "Saved" (#3004).
          key={`${workoutDate.date}:${weighInMoves}`}
          date={workoutDate.date}
          {...(rowWeighIn && { weighIn: rowWeighIn })}
          unit={unit}
          justSaved={promptSaved}
          held={weighInMoving}
          onSaved={(weight, savedUnit) => {
            // In lbs, as the added-load math runs (see handleBodyWeightSubmit).
            setBodyWeight(convertWeight(weight, savedUnit, 'lbs'));
            focus.announce(`Saved your body weight, ${weight} ${savedUnit}.`);
            // A weight saved for this date answers the offer: the old day's weigh-in stays, and
            // Move can no longer overwrite the one just saved (#3004). The kept note says both
            // days now hold one, with a way to delete the old day's.
            const saved = { date: workoutDate.date, weight, unit: savedUnit };
            if (weighInLeftBehind) {
              writePromptWeighIn(promptWeighInKey(workout), null);
              setAnswered({ to: workoutDate.date, kind: 'kept', kept: weighInLeftBehind, saved });
            } else {
              // The prompt's weigh-in edited on its own day: the offer, if the date moves later,
              // must name and move this weight, not the one first saved.
              if (gateWeighIn?.date === workoutDate.date) {
                setGateWeighIn(saved);
                writePromptWeighIn(promptWeighInKey(workout), saved);
              }
              // A message about an earlier answer is old once a new weight is saved.
              if (answered?.to === workoutDate.date && answered.kind === 'note') {
                setAnswered({ to: workoutDate.date, kind: 'note' });
              }
            }
            refreshAfterWrite();
          }}
        />
      )}

      {/* The day's lifts, by name: a group of lifts is one position (#1744). Named on the button, not
          only in its accessible name: a tester couldn't tell what the unlabelled dots were (#3067). */}
      <nav className={styles.navDots} aria-label="Lift navigation">
        {positions.map((p, i) => (
          <button
            key={p.kind === 'group' ? `group-${p.group.label}` : occurrenceKey(lifts[p.index] as LiftData)}
            className={`${styles.dot} ${onLift && i === positionIdx ? styles.dotActive : ''} ${positionLogged(p) ? styles.dotDone : ''}`}
            type="button"
            aria-label={`Go to ${positionName(p)}`}
            aria-current={onLift && i === positionIdx ? 'true' : undefined}
            onClick={() => setShownPosition(i)}
          >
            {positionName(p)}
          </button>
        ))}
        {/* The day's complexes (#1877), always shown below the lifts: a dot moves to the card. */}
        {complexes.map((slot, i) => (
          <button
            key={`complex-${slot.ordinal}`}
            className={`${styles.dot} ${i === shownComplex ? styles.dotActive : ''}`}
            type="button"
            aria-label={`Go to ${slot.complex.name}, complex`}
            aria-current={i === shownComplex ? 'true' : undefined}
            onClick={() => goToComplex(i)}
          >
            {slot.complex.name}
          </button>
        ))}
      </nav>

      {position?.kind === 'lift' && lifts[position.index] && liftView(lifts[position.index] as LiftData, false)}
      {position?.kind === 'group' && groupCard(position.group)}
      {/* Once, under the shown lift's sets, rather than under each set's Add a drop and Add a
          rest-pause (#2673); each set's stage controls read it as their description. */}
      {!isReadOnly && position && (
        <p id={stageHintId} className={styles.stageHint}>
          {STAGE_HINT}
        </p>
      )}
      <LiveStatus className={styles.srOnly}>{focus.status}</LiveStatus>

      <DayChanges workout={workout} changes={changes} isReadOnly={isReadOnly} liftName={liftName} groupPicker={groupPicker} />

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
              {...(slot.timerIndex !== undefined && { timerLiftIndex: slot.timerIndex })}
              program={program}
              macrocycleNum={macrocycleNum}
              macrocycleId={macrocycleId}
              workoutNum={workoutNum}
              date={workoutDate.date}
              unit={unit}
              onSaved={(set) => {
                updateComplexLogged(slot, (sets) => [...sets.filter((s) => s.id !== set.id), set]);
                askIfWaiting();
              }}
              onRemoved={(id) => updateComplexLogged(slot, (sets) => sets.filter((s) => s.id !== id))}
              onWritten={refreshAfterWrite}
              draftKey={buildComplexDraftKey(workout, slot.ordinal)}
              legacyDraftKey={macrocycleId ? buildComplexDraftKey({ ...workout, macrocycleId: undefined }, slot.ordinal) : undefined}
              saving={savingComplexes.includes(slot.ordinal)}
              onSaving={(saving) =>
                setSavingComplexes((list) => [...list.filter((o) => o !== slot.ordinal), ...(saving ? [slot.ordinal] : [])])
              }
            />
          ))}
        </section>
      )}

      {/* Bottom strip: what is shown, since its heading scrolls away (#2504), over what is next. */}
      <footer className={styles.bottomStrip}>
        {previous && (
          <button className={styles.arrowBtn} type="button" aria-label={`Previous: ${previous.label}`} onClick={previous.go}>
            ←
          </button>
        )}
        <div className={styles.stripText}>
          {onLift && position?.kind === 'group' && shownZone && shownZone.state.status !== 'waiting' ? (
            // The shown capped group's time left (#2066), which the card's own clock scrolls away
            // from. Hidden from screen readers: the card's clock is the one they read.
            <span className={styles.stripClock} aria-hidden="true" data-testid="strip-zone-clock">
              {`${groupTitle(position.group)}: `}
              {shownZone.state.status === 'running' ?
                <>
                  <ZoneClock startedAt={shownZone.state.startedAt} capSeconds={shownZone.capSeconds} /> left
                </>
              : 'time’s up'}
            </span>
          ) : (
            <span className={styles.shownName}>{shownName}</span>
          )}
          {next ? (
            <span className={styles.nextLabel}>
              Next: <span>{next.name}</span>
              {nextPlanned?.warmUpSets[0] &&
                ` · ${formatWarmUpWeight(
                  nextPlanned.warmUpSets[0].totalLoad,
                  bodyWeight,
                  nextPlanned.isBodyweightComponent,
                  unit,
                )} × ${nextPlanned.warmUpSets[0].reps}`}
            </span>
          ) : (
            <span id={endEarlyFooterId} className={styles.nextLabel}>Last lift{canEndEarly && ` · Workout: ${setsLoggedText}`}</span>
          )}
        </div>
        {next && (
          <button className={styles.arrowBtn} type="button" aria-label={`Next: ${next.label}`} onClick={next.go}>
            →
          </button>
        )}
        {finishButton}
        {!next && endEarlyButton(endEarlyFooterId)}
      </footer>
      {finishDialog}
      {finishPrompt}
    </div>
  );
}
