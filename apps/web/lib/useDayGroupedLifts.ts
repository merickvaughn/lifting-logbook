'use client';

import { useEffect, useMemo, useState } from 'react';
import type { TimerLiftPlan, TimerWorkoutKey } from '@lifting-logbook/core';
import { NO_DAY_EDITS, type WorkoutDayEdits } from '@lifting-logbook/view-models';
import { buildDayEditsKey, readDayEdits } from '@/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/workoutDraftStorage';
import { withDayGroups, type TimerGrouping } from './timerPlan';

/**
 * The timer's lifts grouped as the logger's card groups them (#1744), a pairing made on this device
 * for this workout included. The pairings are read from the device after mount, as the logger reads
 * them, so the first render matches the server's, which groups by the workout response alone.
 * Without `grouping` (the non-cycle timer) the lifts are returned as given.
 */
export function useDayGroupedLifts(
  lifts: TimerLiftPlan[],
  grouping: TimerGrouping | undefined,
  { program, macrocycleNum, workoutNum, macrocycleId }: TimerWorkoutKey,
): TimerLiftPlan[] {
  const key = buildDayEditsKey(program, macrocycleNum, workoutNum, macrocycleId);
  const [dayEdits, setDayEdits] = useState<WorkoutDayEdits>(NO_DAY_EDITS);
  useEffect(() => {
    setDayEdits(readDayEdits(key));
  }, [key]);
  return useMemo(() => (grouping ? withDayGroups(lifts, grouping, dayEdits) : lifts), [lifts, grouping, dayEdits]);
}
