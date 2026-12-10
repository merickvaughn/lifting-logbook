// The pairings kept on the device for a non-cycle workout (#1745).
import { act, render } from '@testing-library/react';
import { useEffect, useState } from 'react';
import type { NonCycleWorkoutResponse } from '@lifting-logbook/types';
import { buildDayEditsKey, readDayEdits } from '@/lib/workoutDayEdits';
import { useNonCyclePairings } from './useNonCyclePairings';

const WORKOUT: NonCycleWorkoutResponse = {
  workoutNum: 7,
  date: '2026-12-03',
  macrocycleId: 'mc-non-cycle',
  records: [],
};
const PAIRING = { label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] };

beforeEach(() => localStorage.clear());

// A page left in the same commit that gave the workout its number, with another state update
// pending, so React doesn't run a queued state updater before the unmount (#1926).
it('stores the pairing as the workout gets its number, even if the page goes at once', () => {
  let start = () => {};
  let pair = () => {};

  function Page({ workout, leave }: { workout: NonCycleWorkoutResponse | null; leave: () => void }) {
    const [, setBusy] = useState(false);
    useEffect(() => {
      if (workout) setBusy(true);
    }, [workout]);
    const pairings = useNonCyclePairings(workout, null);
    pair = () => pairings.pair(PAIRING);
    useEffect(() => {
      if (workout) leave();
    }, [workout, leave]);
    return null;
  }

  function Shell() {
    const [workout, setWorkout] = useState<NonCycleWorkoutResponse | null>(null);
    const [open, setOpen] = useState(true);
    const [leave] = useState(() => () => setOpen(false));
    start = () => setWorkout(WORKOUT);
    return open ? <Page workout={workout} leave={leave} /> : null;
  }

  render(<Shell />);
  act(() => pair());
  act(() => start());

  const key = buildDayEditsKey('non-cycle', 1, WORKOUT.workoutNum, WORKOUT.macrocycleId);
  expect(readDayEdits(key).pairings).toEqual([PAIRING]);
});
