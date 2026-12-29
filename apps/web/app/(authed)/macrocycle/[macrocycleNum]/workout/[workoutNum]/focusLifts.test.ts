import { focusPlan, planGroup, planItem } from '@lifting-logbook/view-models/test-support/focusPlanFixture';
import { hasLoggedFocusWork, withFocusLifts } from './focusLifts';
import type { LiftData } from './types';

const logged = (lift: string, setNum = 1): LiftData => ({
  lift,
  isBodyweightComponent: false,
  warmUpSets: [],
  workingSets: [
    { setNum, totalLoad: 100, reps: 10, amrap: false, existing: { id: `${lift}-${setNum}`, weight: 100, reps: 10, notes: '' } },
  ],
});

const planFor = (focusLift: string, plannedLifts: string[]) =>
  focusPlan({ plannedLifts, groups: [planGroup({ items: [planItem(focusLift)] })] });

// #2540: a lift running a program's style lists each set at its own weight, the top set all-out.
describe('withFocusLifts for a style', () => {
  it('gives each set its weight and marks the all-out set', () => {
    const item = planItem('Lateral Raise', 3, {
      prescription: {
        progression: 'style',
        style: 'reverse_pyramid',
        sets: 3,
        reps: [6, 6, 6],
        weights: [100, 90, 80],
        amrapSet: 1,
        trainingMax: 100,
        lastReps: null,
        progressed: false,
      },
    });
    const [lift] = withFocusLifts([], focusPlan({ plannedLifts: [], groups: [planGroup({ items: [item] })] }), 'lbs');
    expect(lift?.workingSets.map(({ totalLoad, reps, amrap }) => ({ totalLoad, reps, amrap }))).toEqual([
      { totalLoad: 100, reps: 6, amrap: true },
      { totalLoad: 90, reps: 6, amrap: false },
      { totalLoad: 80, reps: 6, amrap: false },
    ]);
  });
});

// #1135: focus sets can be stored by catalog id while the pool names the lift.
describe('withFocusLifts across stored spellings', () => {
  it('folds sets stored by catalog id back into their focus lift', () => {
    const lifts = withFocusLifts([logged('Back Squat'), logged('bench-press')], planFor('Bench Press', ['Back Squat']), 'lbs');
    expect(lifts.map((l) => l.lift)).toEqual(['Back Squat', 'Bench Press']);
    expect(lifts[1]?.workingSets[0]?.existing?.id).toBe('bench-press-1');
    expect(hasLoggedFocusWork([logged('bench-press')], planFor('Bench Press', []))).toBe(true);
  });

  it('keeps an id row listed when the workout already lists the lift by name', () => {
    const lifts = withFocusLifts(
      [logged('Bench Press'), logged('bench-press')],
      planFor('Bench Press', ['Bench Press']),
      'lbs',
    );
    expect(lifts.map((l) => l.lift)).toEqual(['Bench Press', 'bench-press']);
  });
});
