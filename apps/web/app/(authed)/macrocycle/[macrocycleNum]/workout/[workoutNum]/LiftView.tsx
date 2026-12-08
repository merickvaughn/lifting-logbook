'use client';

import { DEFAULT_WEIGHT_INCREMENT, type LiftModificationResponse, type WeightUnit } from '@lifting-logbook/types';
import {
  formatWarmUpWeight,
  occurrenceKey,
  setKey,
  type LiftData,
  type LoggedSet,
} from '@lifting-logbook/view-models';
import { AddModification, ModificationToggles } from './ModificationToggles';
import styles from './SetRows.module.css';
import WorkingSetRow from './WorkingSetRow';
import loggerStyles from './WorkoutLogger.module.css';

/**
 * The day's changes to a lift (#1579): which of its sets are held, which are dropped, and the
 * controls that change them.
 */
interface LiftDayEdits {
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

/** One lift of the workout: its day controls, modification toggles, warm-ups and working sets. */
export default function LiftView({
  lift,
  name,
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
  /** What to show the lift as; writes keep `lift.lift`, which can be an id (#1760). */
  name: string;
  /** The day's changes to this lift (#1579). Absent on a read-only workout. */
  edits?: LiftDayEdits;
  /** Which max an `own` toggle planned the lift from, when one is on (#1153). */
  ownMaxNote: string | null;
  bodyWeight: number | null;
  isReadOnly: boolean;
  loggedSets: ReadonlyMap<string, LoggedSet>;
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
  // What a drop added in a set's form steps down by (#1741): the lift's row's, else its progression's.
  // The row comes first on purpose, as planned drops round to the row's increment (`plannedStages`).
  // `missingMaxStep` (view-models finish.ts) reads only the progression's, which steps a training
  // max, so the two orders differ and aren't one helper.
  const increment = lift.plan?.spec.increment ?? lift.progressionRule?.increment ?? DEFAULT_WEIGHT_INCREMENT;
  return (
    <div className={styles.liftView}>
      <h2 className={styles.liftName}>{name}</h2>
      {edits && (edits.onSwap || edits.onRemove) && (
        <div className={loggerStyles.liftActions} role="group" aria-label={`Change ${name} today`}>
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
        <p className={loggerStyles.focusTag}>
          Focus work · {lift.focus.area} · {lift.focus.summary}
        </p>
      )}

      {/* The toggles apply to this occurrence's sets not yet logged (#1152). */}
      {!isReadOnly && modifications && (
        <ModificationToggles
          label={`${name} modifications`}
          modifications={modifications}
          active={activeModifications}
          onToggle={onToggleModification}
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
                increment={increment}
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
