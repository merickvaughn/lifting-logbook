'use client';

import { useState } from 'react';
import { formatWeight } from '@lifting-logbook/core';
import {
  type LiftRecordResponse,
  type UpdateLiftRecordRequest,
  type WeightUnit,
} from '@lifting-logbook/types';
import {
  initialStageEntries,
  NO_STAGES,
  parseStageEntries,
  stagesSummary,
  type InvalidStageInput,
  type StageEntries,
} from '@lifting-logbook/view-models';
import { selectOnFocus } from '@/lib/selectOnFocus';
import StageRows from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/StageRows';
import { NON_CYCLE_DROP_STEP } from './nonCycleGroups';
import styles from './NonCycleWorkout.module.css';

/** One of a non-cycle workout's single sets, with its later stages (#1745), and its edit form. */
export default function NonCycleSetRow({
  record,
  name,
  unit,
  onSave,
  onDelete,
}: {
  record: LiftRecordResponse;
  /** The lift's name to show, which `record.lift` may be an id for. */
  name: string;
  unit: WeightUnit;
  onSave: (record: LiftRecordResponse, changes: UpdateLiftRecordRequest) => Promise<boolean>;
  /** Deletes the set (#1996), once the lifter has confirmed; resolves false if it failed. */
  onDelete: (record: LiftRecordResponse) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [weight, setWeight] = useState('');
  const [reps, setReps] = useState('');
  const [stages, setStages] = useState<StageEntries>(NO_STAGES);
  const [stageError, setStageError] = useState<{ message: string; invalid?: InvalidStageInput | undefined } | null>(null);
  const label = `${name} set ${record.setNum}`;
  // A set of a complex with no card here says which complex and round it was.
  const tag =
    record.complex === undefined || record.complexRound === undefined ? ''
    : ` (${record.complex}, round ${record.complexRound})`;

  // Each edit starts from the stored set, not from an edit left unsaved.
  function startEditing() {
    setWeight(String(record.weight));
    setReps(String(record.reps));
    setStages(initialStageEntries(record, undefined, (load) => load));
    setStageError(null);
    setEditing(true);
  }

  if (!editing) {
    return (
      <li className={styles.set}>
        <span>
          {label}: {formatWeight(record.weight, 'lbs', unit)} × {record.reps}
          {tag}
          {stagesSummary(record, (load) => formatWeight(load, 'lbs', unit))}
        </span>
        <button type="button" className={styles.secondary} onClick={startEditing} aria-label={`Edit ${label}${tag}`}>
          Edit
        </button>
      </li>
    );
  }

  const weightValue = Number(weight);
  const repsValue = Number(reps);
  const valid = weight !== '' && weightValue >= 0 && Number.isInteger(repsValue) && repsValue >= 1;
  return (
    <li className={styles.set}>
      <form
        className={styles.editForm}
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid || saving) return;
          const staged = parseStageEntries(stages, weightValue);
          if ('message' in staged) {
            setStageError(staged);
            return;
          }
          setSaving(true);
          const changes: UpdateLiftRecordRequest = {
            weight: weightValue,
            reps: repsValue,
            // The stages as edited; every stage removed makes it a set of one stage again.
            ...(staged.setStyle !== null
              ? { setStyle: staged.setStyle, stages: staged.stages }
              : record.setStyle && { setStyle: null, stages: null }),
          };
          void onSave(record, changes).then((saved) => {
            setSaving(false);
            if (saved) setEditing(false);
          });
        }}
      >
        <span>{label}</span>
        <label className={styles.field}>
          <span>Weight (lbs)</span>
          <input type="number" min={0} step="any" value={weight} onFocus={selectOnFocus} onChange={(e) => setWeight(e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>Reps</span>
          <input type="number" min={1} step={1} value={reps} onFocus={selectOnFocus} onChange={(e) => setReps(e.target.value)} />
        </label>
        <StageRows
          setNum={record.setNum}
          setName={label}
          entries={stages}
          setWeight={weight}
          increment={NON_CYCLE_DROP_STEP}
          disabled={saving}
          invalid={stageError?.invalid}
          onChange={(entries) => {
            setStages(entries);
            setStageError(null);
          }}
        />
        {stageError && <p className={styles.error} role="alert">{stageError.message}</p>}
        <button type="submit" className={styles.primary} disabled={!valid || saving}>Save</button>
        <button type="button" className={styles.secondary} onClick={() => setEditing(false)}>Cancel</button>
        <button
          type="button"
          className={styles.danger}
          disabled={saving}
          aria-label={`Delete ${label}${tag}`}
          onClick={() => {
            if (!window.confirm(`Delete ${label}${tag}? This can’t be undone.`)) return;
            setSaving(true);
            void onDelete(record).then((deleted) => {
              // A deleted set's row goes with it; only a failed delete leaves the form open.
              if (!deleted) setSaving(false);
            });
          }}
        >
          Delete
        </button>
      </form>
    </li>
  );
}
