import { buildTimerQueue, defaultTimerSettings, phaseKey } from '@lifting-logbook/core';
import type { TimerLiftPlan, TimerSettings } from '@lifting-logbook/core';
import { runningPhaseChange } from './timerControls';
import { makeRun } from './timerRunFixture.test-support';

const LIFTS: TimerLiftPlan[] = [
  {
    lift: 'Bench Press',
    sets: [
      { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
      { type: 'work', setLabel: 'Set 2', spec: '5 × 200 lbs' },
    ],
  },
];

const before = defaultTimerSettings();
const longerRest: TimerSettings = { ...before, overrides: { 'Bench Press': { restWork: 600 } } };
const rest = buildTimerQueue(LIFTS, before).find((phase) => phase.kind === 'rest');
if (!rest) throw new Error('the fixture plan has a rest');
const START = 1_700_000_000_000;
const onRest = makeRun({ on: phaseKey(rest), startedAt: START });

describe('runningPhaseChange (#2633)', () => {
  it('says the running rest’s new time left when its length changes', () => {
    expect(runningPhaseChange(LIFTS, before, longerRest, onRest, START + 30_000)).toEqual({
      label: rest.label,
      remaining: 570,
    });
  });

  it('says nothing when the running phase keeps its length', () => {
    const first = buildTimerQueue(LIFTS, before)[0];
    if (!first) throw new Error('the fixture plan has phases');
    const onSet = makeRun({ on: phaseKey(first), startedAt: START });
    expect(runningPhaseChange(LIFTS, before, longerRest, onSet, START)).toBeUndefined();
  });

  it('says nothing with no run', () => {
    expect(runningPhaseChange(LIFTS, before, longerRest, null, START)).toBeUndefined();
  });
});
