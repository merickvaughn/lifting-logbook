'use client';

import { useMemo, useState } from 'react';
import { convertWeight } from '@lifting-logbook/core';
import {
  allSetsLogged,
  formatWarmUpWeight,
  isDropped,
  isHeld,
  isLiftLogged,
  isWorkoutReadOnly,
  maxResetRows,
  missingMaxStep,
  nextAddedSet,
  nextSetNum,
  occurrenceKey,
  setKey,
  withAddedSets,
  withoutDropped,
  type ComplexSlot,
  type LiftData,
  type LoggedComplexSet,
  type LoggedSet,
} from '@lifting-logbook/view-models';
import { recordBodyWeight } from '@/lib/client-api';
import { liftListing, type CustomLiftName } from '@/lib/liftNames';
import BodyWeightGate from './BodyWeightGate';
import ComplexCard from './ComplexCard';
import DayChanges from './DayChanges';
import LiftView from './LiftView';
import MaxResetDialog from './MaxResetDialog';
import MissingMaxDialog from './MissingMaxDialog';
import type { WorkoutLoggerProps } from './types';
import { useDayEdits } from './useDayEdits';
import { useDayLiftChanges } from './useDayLiftChanges';
import { useFinishWorkout } from './useFinishWorkout';
import { useLiftModifications } from './useLiftModifications';
import { useLoggedSets } from './useLoggedSets';
import { useRefreshAfterWrite } from './useRefreshAfterWrite';
import { useWorkoutDate } from './useWorkoutDate';
import { clearLiftDrafts } from './workoutDraftStorage';
import WorkoutDateRow from './WorkoutDateRow';
import styles from './WorkoutLogger.module.css';
import WorkoutOverview from './WorkoutOverview';

// Re-exported so the tests written before the split import it unchanged (#1666).
export { MISSING_MAX_READ_TIMEOUT_MS } from './useFinishWorkout';

const NO_CUSTOM_LIFTS: readonly CustomLiftName[] = [];

// The logger's state lives in hooks of one purpose each, and the rules they apply in
// `@lifting-logbook/view-models` (#1666), so mobile logs a workout by the same rules.

export default function WorkoutLogger({
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  date,
  lifts,
  customLifts,
  hasBodyweightComponent,
  isReadOnly: everySetLogged,
  initialBodyWeight,
  unit,
  ownMaxes,
  complexes = [],
}: WorkoutLoggerProps) {
  const workout = { program, macrocycleNum, macrocycleId, workoutNum };
  const sets = useLoggedSets(lifts);
  const { loggedSets } = sets;
  const day = useDayEdits(workout);
  const { dayEdits } = day;
  const state = { loggedSets, dayEdits };
  const refreshAfterWrite = useRefreshAfterWrite();

  // A workout loggable when it opened stays loggable for the visit (`isWorkoutReadOnly`).
  const [openedLoggable] = useState(!everySetLogged);
  const isReadOnly = isWorkoutReadOnly(everySetLogged, openedLoggable, lifts, state);
  // Editable date — initialized from the server-provided scheduled date, user can override.
  const workoutDate = useWorkoutDate(workout, date, isReadOnly);
  const [currentLiftIdx, setCurrentLiftIdx] = useState(0);
  const [viewMode, setViewMode] = useState<'per-lift' | 'overview'>('per-lift');

  // Each complex slot's logged sets, by its ordinal, once a set is saved or removed on its card, so
  // the reset reads the rounds saved on this visit and a card the overview remounted shows them (#1594).
  const [complexLogged, setComplexLogged] = useState<ReadonlyMap<number, LoggedComplexSet[]>>(new Map());
  function updateComplexLogged(slot: ComplexSlot, update: (sets: LoggedComplexSet[]) => LoggedComplexSet[]) {
    setComplexLogged((prev) => new Map(prev).set(slot.ordinal, update(prev.get(slot.ordinal) ?? slot.logged)));
  }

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
      date: workoutDate.date,
      weight,
      unit,
    });
    setBodyWeight(convertWeight(weight, unit, 'lbs'));
    refreshAfterWrite();
  }

  // What to show a stored `lift` as: a row can be stored under a custom lift's id or a catalog id
  // (#1760). Writes keep the stored `lift`, which the API matches on.
  const liftName = useMemo(
    () => liftListing(lifts.map((lift) => lift.lift), customLifts ?? NO_CUSTOM_LIFTS),
    [lifts, customLifts],
  );

  const mods = useLiftModifications({ workout, lifts, isReadOnly, loggedSets, ownMaxes, bodyWeight });
  const finish = useFinishWorkout({ program, macrocycleNum, lifts, loggedSets });
  /** The set and toggle drafts of a lift, with today's added sets. */
  const clearDrafts = (lift: LiftData) => clearLiftDrafts(workout, withAddedSets(lift, dayEdits));
  const changes = useDayLiftChanges(workout, clearDrafts, liftName);

  /** The lift as the logger shows it: today's added sets, planned as it plans now. */
  const shown = (lift: LiftData) => mods.planned(withAddedSets(lift, dayEdits));

  function handleLogged(lift: LiftData, key: string, record: LoggedSet) {
    mods.logged(lift, record);
    sets.logged(key, record);
    refreshAfterWrite();
  }

  /** An edit saved, or cancelled with the set as it was: Cancel hands back the stored set itself. */
  function handleEdited(key: string, record: LoggedSet) {
    const saved = record !== loggedSets.get(key);
    sets.edited(key, record);
    if (saved) refreshAfterWrite();
  }

  /** Adds a set after the lift's last, prefilled from it: what was logged, or else what was planned. */
  function handleAddSet(lift: LiftData) {
    const added = nextAddedSet(lift, shown(lift), loggedSets, bodyWeight);
    if (added) day.addSet(occurrenceKey(lift), added);
  }

  // Per-set drafts are cleared as each set logs, which can't reach a draft written on a different
  // tab/device than the one that logged the set — sweep the whole workout's drafts here as a
  // backstop before leaving the page. Then, for each lift changed today, ask whether its training
  // max follows what was lifted (#1580).
  function handleFinishWorkout() {
    for (const l of lifts) clearDrafts(l);
    day.finish();
    finish.start(
      maxResetRows({
        ...state,
        lifts,
        complexes,
        complexLogged,
        modificationsByLift: mods.modificationsByLift,
        bodyWeight,
        openedLoggable,
      }),
    );
  }

  const finishDialog = finish.maxResets ? (
    <MaxResetDialog
      program={program}
      macrocycleId={macrocycleId}
      proposals={finish.maxResets}
      {...(customLifts && { customLifts })}
      unit={unit}
      onAnswered={(row) => day.rememberAnswer(row.readSets)}
      onDone={finish.resetsDone}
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
  if (needsBodyWeight) {
    return <BodyWeightGate onSubmit={handleBodyWeightSubmit} unit={unit} />;
  }

  // A lift removed for the day can leave the index past the end once the page refreshes.
  const liftIdx = Math.min(currentLiftIdx, Math.max(lifts.length - 1, 0));
  const currentLift = lifts[liftIdx];
  const next = lifts[liftIdx + 1];
  const nextLift = next && mods.planned(next);

  if (viewMode === 'overview') {
    return (
      <WorkoutOverview
        workoutNum={workoutNum}
        lifts={lifts.map((lift) => withoutDropped(lift, shown(lift), state))}
        bodyWeight={bodyWeight}
        liftName={liftName}
        loggedSets={loggedSets}
        unit={unit}
        onClose={() => setViewMode('per-lift')}
        onGoTo={(i) => {
          setCurrentLiftIdx(i);
          setViewMode('per-lift');
        }}
      >
        {finishButton}
        {finishDialog}
      </WorkoutOverview>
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

      <WorkoutDateRow date={workoutDate.date} error={workoutDate.error} onChange={workoutDate.change} />

      {/* Navigation dots */}
      <nav className={styles.navDots} aria-label="Lift navigation">
        {lifts.map((lift, i) => (
          <button
            key={occurrenceKey(lift)}
            className={`${styles.dot} ${i === liftIdx ? styles.dotActive : ''} ${isLiftLogged(lift, state) ? styles.dotDone : ''}`}
            type="button"
            aria-label={`Go to ${liftName(lift.lift)}`}
            aria-current={i === liftIdx ? 'true' : undefined}
            onClick={() => setCurrentLiftIdx(i)}
          />
        ))}
      </nav>

      {/* Current lift */}
      {currentLift && (
        <LiftView
          lift={shown(currentLift)}
          name={liftName(currentLift.lift)}
          edits={
            isReadOnly
              ? undefined
              : {
                  isHeld: (setNum) => isHeld(currentLift, setNum, dayEdits),
                  isDropped: (setNum) => isDropped(currentLift, setNum, state),
                  onDrop: (setNum) => day.drop(setKey(currentLift, setNum)),
                  onUndoDrop: (setNum) => day.undoDrop(setKey(currentLift, setNum)),
                  ...(nextSetNum(shown(currentLift)) !== undefined && { onAddSet: () => handleAddSet(currentLift) }),
                  ...(!currentLift.focus && {
                    onSwap: () => changes.open({ kind: 'swap', lift: currentLift }),
                    onRemove: () => void changes.remove(currentLift),
                  }),
                  removing: changes.isRemoving(currentLift),
                  busy: changes.busy,
                  error: changes.errorFor(currentLift),
                }
          }
          bodyWeight={bodyWeight}
          isReadOnly={isReadOnly}
          loggedSets={loggedSets}
          editingSet={sets.editingSet}
          program={program}
          macrocycleNum={macrocycleNum}
          macrocycleId={macrocycleId}
          workoutNum={workoutNum}
          date={workoutDate.date}
          unit={unit}
          modifications={mods.listFor(currentLift)}
          activeModifications={mods.active(currentLift)}
          ownMaxNote={mods.ownMaxNote(currentLift, liftName(currentLift.lift))}
          onToggleModification={(id) => mods.toggle(currentLift, id)}
          onModificationAdded={(modification) => mods.added(currentLift, modification)}
          onRefreshModifications={() => mods.refresh(currentLift.lift)}
          onLogged={(key, record) => handleLogged(currentLift, key, record)}
          onEditStart={sets.startEdit}
          onEditSave={handleEdited}
        />
      )}

      <DayChanges workout={workout} changes={changes} isReadOnly={isReadOnly} liftName={liftName} />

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
              date={workoutDate.date}
              unit={unit}
              onSaved={(set) => updateComplexLogged(slot, (sets) => [...sets.filter((s) => s.id !== set.id), set])}
              onRemoved={(id) => updateComplexLogged(slot, (sets) => sets.filter((s) => s.id !== id))}
              onWritten={refreshAfterWrite}
            />
          ))}
        </section>
      )}

      {/* Bottom strip */}
      <footer className={styles.bottomStrip}>
        {nextLift ? (
          <>
            <span className={styles.nextLabel}>Next:</span>
            <span className={styles.nextName}>{liftName(nextLift.lift)}</span>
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
        {finishButton}
      </footer>
      {finishDialog}
    </div>
  );
}
