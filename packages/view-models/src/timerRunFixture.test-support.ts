import type { TimerRunState } from '@lifting-logbook/core';

/**
 * A persisted run on Bench Press's second set; `overrides` replaces any field (#1006).
 *
 * A copy of `makeRun` in `packages/core/tests/support/timerFixtures.ts`, which a suite here can't
 * import; the web's timer tests import this one as
 * `@lifting-logbook/view-models/test-support/timerRunFixture` (#3149). A new `TimerRunState` field
 * goes in both.
 */
export function makeRun(overrides: Partial<TimerRunState> = {}): TimerRunState {
  return {
    idx: 2,
    on: { liftIndex: 0, setOrdinal: 1, kind: 'set', lift: 'Bench Press' },
    startedAt: 1_700_000_000_000,
    pausedMs: 0,
    pausedAt: null,
    bonus: 0,
    workout: { program: '531', macrocycleNum: 1, workoutNum: 3 },
    classifications: {},
    ...overrides,
  };
}
