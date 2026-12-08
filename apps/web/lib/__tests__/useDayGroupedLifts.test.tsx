import { renderHook, waitFor } from '@testing-library/react';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import type { WorkoutLiftResponse } from '@lifting-logbook/types';
import { NO_DAY_EDITS } from '@lifting-logbook/view-models';
import {
  buildDayEditsKey,
  writeDayEdits,
} from '@/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/workoutDraftStorage';
import { timerGrouping } from '@/lib/timerPlan';
import { useDayGroupedLifts } from '@/lib/useDayGroupedLifts';

const WORKOUT = { program: '5-3-1', macrocycleNum: 1, workoutNum: 1 };
const RESPONSE: WorkoutLiftResponse[] = ['Squat', 'Bench Press', 'Barbell Row'].map((lift) => ({
  lift,
  planned: true,
  sets: [],
}));
const PLANS: TimerLiftPlan[] = RESPONSE.map(({ lift }) => ({
  lift,
  sets: [{ type: 'work', setLabel: 'Set 1', spec: '5 × 150 lbs' }],
}));
const GROUPING = timerGrouping(RESPONSE, null);

describe('useDayGroupedLifts (#1744)', () => {
  afterEach(() => localStorage.clear());

  it('groups the lifts paired for this workout on the device', async () => {
    writeDayEdits(buildDayEditsKey(WORKOUT.program, WORKOUT.macrocycleNum, WORKOUT.workoutNum), {
      ...NO_DAY_EDITS,
      pairings: [{ label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] }],
    });
    const { result } = renderHook(() => useDayGroupedLifts(PLANS, GROUPING, WORKOUT));

    await waitFor(() => expect(result.current.map((p) => p.group)).toEqual([undefined, 'A', 'A']));
  });

  it('leaves the lifts ungrouped with no pairing, and as given without a grouping', () => {
    const { result } = renderHook(() => useDayGroupedLifts(PLANS, GROUPING, WORKOUT));
    expect(result.current.map((p) => p.group)).toEqual([undefined, undefined, undefined]);

    const { result: plain } = renderHook(() => useDayGroupedLifts(PLANS, undefined, WORKOUT));
    expect(plain.current).toBe(PLANS);
  });
});
