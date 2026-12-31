'use client';

import Link from 'next/link';
import type { LiftModificationResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_INCREMENT } from '@lifting-logbook/types/values';
import {
  describeWorkRest,
  formatWarmUpWeight,
  occurrenceKey,
  setKey,
  type LiftData,
  type LoggedSet,
  type WorkingSetData,
} from '@lifting-logbook/view-models';
import HowToLink from '@/components/HowToLink';
import { useTimerRowState } from '@/components/timer/WorkoutTimerProvider';
import LiveStatus from '@/components/LiveStatus';
import { liftVideoLinkPath } from '@/lib/liftVideoLink';
import { AddModification, ModificationToggles } from './ModificationToggles';
import { firstOpenSetBefore } from './setOrder';
import styles from './SetRows.module.css';
import WorkingSetRow from './WorkingSetRow';
import loggerStyles from './WorkoutLogger.module.css';

/**
 * The day's changes to a lift (#1579): which of its sets are held, which are dropped, and the
 * controls that change them.
 */
export interface LiftDayEdits {
  isHeld: (setNum: number) => boolean;
  isDropped: (setNum: number) => boolean;
  onDrop: (setNum: number) => void;
  onUndoDrop: (setNum: number) => void;
  /** Absent once the lift has as many sets as a set number allows. */
  onAddSet?: () => void;
  /** Absent on focus work, which no override reaches. */
  onSwap?: () => void;
  onRemove?: () => void;
  /** Opens + Group's New group with this lift chosen (#1744); absent where it can't be grouped. */
  onSupersetWith?: () => void;
  removing: boolean;
  /** A change to the day's lifts is still being written or loaded: Swap and Remove wait for it. */
  busy: boolean;
  error: string | null;
}

/** What every working set of the workout is logged with: the workout, the lifter's state and the handlers. */
export interface SetContext {
  bodyWeight: number | null;
  isReadOnly: boolean;
  loggedSets: ReadonlyMap<string, LoggedSet>;
  editingSet: string | null;
  /** The set whose edit was just saved (#2485), until the lifter does something else. */
  savedSet: string | null;
  program: string;
  macrocycleNum: number;
  macrocycleId: string | undefined;
  workoutNum: number;
  date: string;
  unit: WeightUnit;
  /** The lift's place in the timer's plan, when the timer runs on the logger (#2709). */
  timerIndex?: number;
  /** The id of the logger's one hint saying what a drop and a rest-pause are (#2673). */
  stageHint?: string;
  /** `setNum` names the set on the logger's status line (#1877). */
  onLogged: (key: string, record: LoggedSet, setNum: number, row: HTMLElement | null) => void;
  onEditStart: (key: string) => void;
  onEditSave: (key: string, record: LoggedSet, setNum: number) => void;
  /** The logged set was deleted (#1996); `setNum` names it on the status line, and `row` is its row. */
  onDeleted: (key: string, setNum: number, row: HTMLElement | null, keptId?: string) => void;
}

/** A lift's own modifications, which its sets log with. */
export interface LiftModificationsProps {
  /** The lift's modifications; `null` when the fetch failed and absent while the browser's own read runs, both hiding the toggles. */
  modifications: readonly LiftModificationResponse[] | null | undefined;
  activeModifications: readonly string[];
  /** The amount field's text by modification id, for the modifications that take one (#2157). */
  amounts: Readonly<Record<string, string>>;
  onAmountChange: (id: string, value: string) => void;
  onRefreshModifications: () => Promise<LiftModificationResponse[] | null>;
}

/** What a drop added in a set's form steps down by (#1741): the lift's row's, else its progression's. */
function incrementOf(lift: LiftData): number {
  // The row comes first on purpose, as planned drops round to the row's increment (`plannedStages`).
  // `missingMaxStep` (view-models finish.ts) reads only the progression's, which steps a training
  // max, so the two orders differ and aren't one helper.
  return lift.plan?.spec.increment ?? lift.progressionRule?.increment ?? DEFAULT_WEIGHT_INCREMENT;
}

/**
 * One working set of a lift: dropped for today, with Undo, or its row to log or edit. On a group's
 * card (#1744) `liftLabel` names the lift on the row, and `setGroup` is logged with the set.
 */
export function WorkingSetItem({
  lift,
  set: ws,
  edits,
  context,
  mods,
  liftLabel,
  setGroup,
  isOverTime,
}: {
  lift: LiftData;
  set: WorkingSetData;
  edits: LiftDayEdits | undefined;
  context: SetContext;
  mods: LiftModificationsProps;
  liftLabel?: string;
  setGroup?: string;
  /** The set's group's time cap has run out (#2066): a set logged now is flagged over time. */
  isOverTime?: () => boolean;
}) {
  const key = setKey(lift, ws.setNum);
  // The timer names a work set "Set N", or "Round N" in a timed group (#2709); a set it doesn't
  // queue, such as one added past the plan, has no ▶.
  const timer = useTimerRowState();
  const setIndex =
    timer === null || context.timerIndex === undefined
      ? null
      : (timer.setIndexOf(context.timerIndex, `Set ${ws.setNum}`) ??
        timer.setIndexOf(context.timerIndex, `Round ${ws.setNum}`));
  return (
    <WorkingSetRow
      timer={
        timer === null || setIndex === null
          ? undefined
          : {
              current: timer.activeSetIndex === setIndex,
              onASet: timer.activeSetIndex !== null,
              onStart: () => timer.startAtSet(setIndex),
              onLogged: () => timer.finishSet(setIndex),
              repsDue: timer.repsDue?.setIndex === setIndex ? timer.repsDue.seq : null,
            }
      }
      lift={lift.lift}
      occurrence={lift.occurrence}
      slot={
        lift.replaces === undefined
          ? undefined
          : {
              replaces: lift.replaces,
              ...(lift.replacesOccurrence !== undefined && { replacesOccurrence: lift.replacesOccurrence }),
            }
      }
      set={ws}
      held={edits?.isHeld(ws.setNum) ?? false}
      onDrop={() => edits?.onDrop(ws.setNum)}
      dropped={edits?.isDropped(ws.setNum) ?? false}
      onUndoDrop={() => edits?.onUndoDrop(ws.setNum)}
      increment={incrementOf(lift)}
      bodyWeight={context.bodyWeight}
      isBodyweightComponent={lift.isBodyweightComponent}
      isReadOnly={context.isReadOnly}
      loggedRecord={context.loggedSets.get(key)}
      isEditing={context.editingSet === key}
      isSaved={context.savedSet === key}
      program={context.program}
      macrocycleNum={context.macrocycleNum}
      macrocycleId={context.macrocycleId}
      workoutNum={context.workoutNum}
      date={context.date}
      unit={context.unit}
      modifications={mods.modifications}
      activeModifications={mods.activeModifications}
      amounts={mods.amounts}
      onRefreshModifications={mods.onRefreshModifications}
      onLogged={(record, row) => context.onLogged(key, record, ws.setNum, row)}
      onEditStart={() => context.onEditStart(key)}
      onEditSave={(record) => context.onEditSave(key, record, ws.setNum)}
      onDeleted={(row, keptId) => context.onDeleted(key, ws.setNum, row, keptId)}
      setGroup={setGroup}
      {...(isOverTime && { isOverTime })}
      liftLabel={liftLabel}
      stageHint={context.stageHint}
      // Each lift waits on its own earlier sets, on a group's card too (#2885).
      waitsFor={firstOpenSetBefore(
        lift.workingSets,
        ws.setNum,
        (n) => context.loggedSets.has(setKey(lift, n)) || (edits?.isDropped(n) ?? false),
      )}
    />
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

/**
 * One lift of the workout: its day controls, modification toggles, warm-ups and working sets. On a
 * group's card (`inGroup`, #1744) it is one member: its heading is a level lower, and its working
 * sets are listed in the card's rounds instead, so only **+ Set** stays here.
 */
export default function LiftView({
  lift,
  name,
  standsInFor,
  edits,
  ownMaxNote,
  onToggleModification,
  onModificationAdded,
  context,
  mods,
  inGroup = false,
}: {
  lift: LiftData;
  /** What to show the lift as; writes keep `lift.lift`, which can be an id (#1760). */
  name: string;
  /** The lift whose place this one took in the workout, as shown (#2288). */
  standsInFor?: string;
  /** The day's changes to this lift (#1579). Absent on a read-only workout. */
  edits?: LiftDayEdits;
  /** Which max an `own` toggle planned the lift from, when one is on (#1153). */
  ownMaxNote: string | null;
  onToggleModification: (id: string) => void;
  onModificationAdded: (modification: LiftModificationResponse) => void;
  context: SetContext;
  mods: LiftModificationsProps;
  inGroup?: boolean;
}) {
  const { isReadOnly, bodyWeight, unit, program } = context;
  const { modifications, activeModifications, amounts, onAmountChange } = mods;
  const Heading = inGroup ? 'h3' : 'h2';
  // With the timer on this page (#2709), a lift timed work/rest starts it at its first round, as a
  // timed complex's card does.
  const timer = useTimerRowState();
  const firstRound =
    timer === null || context.timerIndex === undefined ? null : timer.setIndexOf(context.timerIndex, 'Round 1');
  // The set lists' headings, a level under the lift's, so a screen reader can jump between them (#1877).
  const SetsHeading = inGroup ? 'h4' : 'h3';
  return (
    <div className={styles.liftView}>
      <Heading className={styles.liftName} tabIndex={-1} {...(!inGroup && { 'data-position-heading': '' })}>
        {name}
      </Heading>
      {standsInFor !== undefined && <p className={loggerStyles.focusTag}>In place of {standsInFor}.</p>}
      <div className={styles.howTo}>
        <HowToLink liftName={name} lifterUrl={lift.demoUrl} />
        {/* Where the lifter sets their own link (#2293). Not on focus work: the page edits only the
            workout's own lifts, and answers 404 for any other. */}
        {!lift.focus && (
          <Link
            href={liftVideoLinkPath(context.macrocycleNum, context.workoutNum, lift.lift)}
            className={`${styles.changeHowTo} focus-ring`}
            aria-label={`Change the how-to link for ${name}`}
          >
            Change
          </Link>
        )}
      </div>
      {edits && (edits.onSwap || edits.onRemove || edits.onSupersetWith) && (
        <div className={loggerStyles.liftActions} role="group" aria-label={`Change ${name} today`}>
          {edits.onSwap && (
            <button className={styles.editBtn} type="button" onClick={edits.onSwap} disabled={edits.busy}>
              Swap
            </button>
          )}
          {edits.onRemove && (
            // Marked unavailable while a change is written or loaded, not disabled: a disabled button
            // drops a browser's focus to the page until the reload moves it on (#2669).
            <button
              className={styles.editBtn}
              type="button"
              onClick={edits.busy ? undefined : edits.onRemove}
              aria-disabled={edits.busy || undefined}
            >
              {/* "from today": it takes the lift off this workout only, not the program (#2636). */}
              {edits.removing ? '…' : 'Remove from today'}
            </button>
          )}
          {edits.onSupersetWith && (
            <button className={styles.editBtn} type="button" onClick={edits.onSupersetWith} disabled={edits.busy}>
              Superset with…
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
        <p className={loggerStyles.focusTag}>
          Focus work · {lift.focus.area} · {lift.focus.summary}
        </p>
      )}
      {/* A lift timed work/rest on its own (#2150); a group's card says it for its members. */}
      {!inGroup && lift.groupTiming?.kind === 'workrest' && (
        <p className={loggerStyles.focusTag}>
          Work/rest · {describeWorkRest(lift.groupTiming)} · the rest timer times each round
          {timer !== null && firstRound !== null && !isReadOnly && (
            <>
              {' · '}
              <button type="button" className={styles.editBtn} onClick={() => timer.startAtSet(firstRound)}>
                ▶ Time the rounds
              </button>
            </>
          )}
        </p>
      )}

      {/* The toggles apply to this occurrence's sets not yet logged (#1152). */}
      {!isReadOnly && modifications && (
        <ModificationToggles
          label={`${name} modifications`}
          modifications={modifications}
          active={activeModifications}
          onToggle={onToggleModification}
          amounts={amounts}
          onAmountChange={onAmountChange}
        >
          {/* Keyed, so a half-typed name or an error doesn't carry over to the next lift. */}
          <AddModification key={occurrenceKey(lift)} program={program} lift={lift.lift} onAdded={onModificationAdded} />
        </ModificationToggles>
      )}
      {!isReadOnly && modifications === null && (
        <p className={styles.modDescription} role="status">
          Modifications didn&apos;t load, so sets log without them.
        </p>
      )}
      {/* Always rendered, so a screen reader announces the text when a toggle changes it. */}
      {!isReadOnly && <LiveStatus className={styles.modDescription}>{ownMaxNote}</LiveStatus>}

      {/* Not a set to log, so no row of its own: the movement the timer counts down before the first
          set, which a tester found only on the details page (#3067). */}
      {lift.activation && (
        <p className={styles.activationLine}>
          Activation: <strong>{lift.activation}</strong>
        </p>
      )}

      {lift.warmUpSets.length > 0 && (
        <section className={styles.warmUpSection} aria-label={inGroup ? `${name} warm-up sets` : 'Warm-up sets'}>
          <SetsHeading className={styles.srOnly}>Warm-up sets</SetsHeading>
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

      {inGroup ?
        edits?.onAddSet && (
          <button className={styles.modAdd} type="button" onClick={edits.onAddSet} aria-label={`+ Set of ${name}`}>
            + Set
          </button>
        )
      : <section className={styles.workingSection} aria-label="Working sets">
          <SetsHeading className={styles.srOnly}>Working sets</SetsHeading>
          <ul className={styles.setList}>
            {lift.workingSets.map((ws) => (
              <WorkingSetItem key={setKey(lift, ws.setNum)} lift={lift} set={ws} edits={edits} context={context} mods={mods} />
            ))}
          </ul>
          {edits?.onAddSet && (
            <button className={styles.modAdd} type="button" onClick={edits.onAddSet}>
              + Set
            </button>
          )}
        </section>
      }
    </div>
  );
}
