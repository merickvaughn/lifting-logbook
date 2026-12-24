'use client';

import type { Dispatch, SetStateAction } from 'react';
import type {
  CreateLiftRecordRequest,
  LiftRecordResponse,
  UpdateLiftRecordRequest,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  NON_CYCLE_PROGRAM,
} from '@lifting-logbook/types/values';
import { groupTitle, setKey, type LoggerGroup } from '@lifting-logbook/view-models';
import SupersetCard from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/SupersetCard';
import type { UngroupScope } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/useUngroup';
import { firstOpenSetBefore } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/setOrder';
import WorkingSetRow from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/WorkingSetRow';
import { NON_CYCLE_DROP_STEP, type NonCycleDay } from './nonCycleGroups';
import styles from './NonCycleWorkout.module.css';

/** What a superset or circuit does to maxes outside a program: nothing until Finish asks. */
const MAXES_NOTE = 'Each lift at its own weight. Changes a training max only if you say yes when you finish.';

const NO_MODIFICATIONS: readonly string[] = [];

/**
 * A non-cycle workout's superset or circuit (#1745), on the logger's group card, each set the
 * logger's set row, with **Add a round**, since nothing plans how many there are.
 */
export default function NonCycleSuperset({
  group,
  day,
  listing,
  workoutNum,
  macrocycleId,
  date,
  unit,
  editingSet,
  onEditing,
  saveSet,
  updateSet,
  deleteSet,
  onRowDeleted,
  onWritten,
  onAddRound,
  busy,
  error,
  onUngroup,
}: {
  group: LoggerGroup;
  day: NonCycleDay;
  listing: (lift: string) => string;
  /** 0 until the first set starts the workout. */
  workoutNum: number;
  macrocycleId: string | undefined;
  date: string;
  unit: WeightUnit;
  editingSet: string | null;
  onEditing: Dispatch<SetStateAction<string | null>>;
  saveSet: (request: CreateLiftRecordRequest) => Promise<LiftRecordResponse>;
  updateSet: (id: string, changes: UpdateLiftRecordRequest) => Promise<LiftRecordResponse>;
  /** Deletes a logged set (#1996). */
  deleteSet: (id: string) => Promise<void>;
  /** A logged set was deleted, from `row`. */
  onRowDeleted: (row: HTMLElement | null) => void;
  onWritten: () => void;
  onAddRound: (group: LoggerGroup, round: number) => void;
  busy: boolean;
  error: string | null;
  onUngroup: (scope: UngroupScope) => void;
}) {
  const nextRound = (group.members[0]?.workingSets.length ?? 0) + 1;
  return (
    <SupersetCard
      group={group}
      members={group.members}
      dayNumber={undefined}
      isReadOnly={false}
      busy={busy}
      error={error}
      maxesNote={MAXES_NOTE}
      onUngroup={onUngroup}
      renderMember={(lift) => <p className={styles.hint}>{listing(lift.lift)}</p>}
      renderSet={(lift, set) => {
        const key = setKey(lift, set.setNum);
        const logged = day.state.loggedSets.get(key);
        // Not a form opened on another set while this one's write ran (#2483).
        const doneEditing = () => onEditing((open) => (open === key ? null : open));
        return (
          <WorkingSetRow
            unplanned
            lift={lift.lift}
            occurrence={lift.occurrence}
            set={set}
            held={false}
            setGroup={group.tag}
            liftLabel={listing(lift.lift)}
            increment={NON_CYCLE_DROP_STEP}
            bodyWeight={null}
            isBodyweightComponent={false}
            isReadOnly={false}
            {...(logged && { loggedRecord: logged })}
            isEditing={editingSet === key}
            // A lift's set waits on its own earlier sets (#2885); nothing skips one here.
            waitsFor={firstOpenSetBefore(lift.workingSets, set.setNum, (n) =>
              day.state.loggedSets.has(setKey(lift, n)),
            )}
            program={NON_CYCLE_PROGRAM}
            macrocycleNum={1}
            macrocycleId={macrocycleId}
            workoutNum={workoutNum}
            date={date}
            unit={unit}
            modifications={null}
            activeModifications={NO_MODIFICATIONS}
            onRefreshModifications={() => Promise.resolve(null)}
            saveSet={saveSet}
            updateSet={updateSet}
            deleteSet={deleteSet}
            onDeleted={(row) => {
              doneEditing();
              onRowDeleted(row);
            }}
            onLogged={onWritten}
            onEditStart={() => onEditing(key)}
            // Also Cancel's, which has written nothing.
            onEditSave={(record) => {
              doneEditing();
              if (record !== logged) onWritten();
            }}
          />
        );
      }}
      footer={
        <button
          type="button"
          className={styles.secondary}
          aria-label={`Add a round to ${groupTitle(group)}`}
          onClick={() => onAddRound(group, nextRound)}
        >
          Add a round
        </button>
      }
    />
  );
}
