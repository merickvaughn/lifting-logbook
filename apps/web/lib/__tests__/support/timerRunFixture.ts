import type { TimerRunState } from '@lifting-logbook/core';

/**
 * A persisted run on Bench Press's second set; `overrides` replaces any field (#1006).
 *
 * A copy of `makeRun` in `packages/core/tests/support/timerFixtures.ts`, which the web suites
 * can't import across workspaces, as is `packages/view-models/src/timerRunFixture.test-support.ts`.
 * A new `TimerRunState` field goes in all three.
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
