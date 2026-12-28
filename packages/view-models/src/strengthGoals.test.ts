import type { StrengthGoalResponse } from '@lifting-logbook/types';
import {
  bodyWeightToSave,
  afterRemoval,
  computeProgress,
  findGoal,
  goalDraftOf,
  goalHints,
  goalNames,
  goalsUnsaved,
  goalText,
  goalToSave,
  RATIO_ERROR,
  cardsOfGoal,
  sameGoal,
  TARGET_ERROR,
  uncardedGoals,
  withSavedGoal,
  type GoalDraft,
} from './strengthGoals';

const relative = (lift: string, ratio: number, unit: 'lbs' | 'kg' = 'lbs'): StrengthGoalResponse =>
  ({ lift, goalType: 'relative', ratio, unit, updatedAt: '2026-12-01T00:00:00.000Z' }) as StrengthGoalResponse;
const absolute = (lift: string, target: number, unit: 'lbs' | 'kg' = 'lbs'): StrengthGoalResponse =>
  ({ lift, goalType: 'absolute', target, unit, updatedAt: '2026-12-01T00:00:00.000Z' }) as StrengthGoalResponse;
const draft = (patch: Partial<GoalDraft>): GoalDraft => ({ goalType: 'relative', target: '', unit: 'lbs', ratio: '', ...patch });

describe('progress', () => {
  it('compares a max in lbs with a body weight in kg (cross-unit)', () => {
    // 220.462 lbs is 100 kg, so at 100 kg body weight and a 1× goal the lifter is at the goal.
    const progress = computeProgress({
      tmWeight: 220.462,
      tmUnit: 'lbs',
      bw: 100,
      bwUnit: 'kg',
      goalType: 'relative',
      target: '',
      targetUnit: 'kg',
      ratio: '1',
    });
    expect(progress).toBeCloseTo(1, 3);
  });

  it('compares a max in lbs with a target in kg', () => {
    const progress = computeProgress({
      tmWeight: 220.462,
      tmUnit: 'lbs',
      bw: 80,
      bwUnit: 'kg',
      goalType: 'absolute',
      target: '200',
      targetUnit: 'kg',
      ratio: '',
    });
    expect(progress).toBeCloseTo(0.5, 3);
  });

  it('has no progress without a positive ratio or target', () => {
    const base = { tmWeight: 200, tmUnit: 'lbs', bw: 200, bwUnit: 'lbs', targetUnit: 'lbs' } as const;
    expect(computeProgress({ ...base, goalType: 'relative', ratio: '', target: '' })).toBeNull();
    expect(computeProgress({ ...base, goalType: 'relative', ratio: '0', target: '' })).toBeNull();
    expect(computeProgress({ ...base, goalType: 'absolute', ratio: '', target: '-5' })).toBeNull();
  });
});

describe('a goal as text and as a card', () => {
  it('reads a ratio or a target in the lifter’s unit', () => {
    expect(goalText(relative('Squat', 1.75), 'lbs')).toBe('1.75× BW');
    expect(goalText(absolute('Squat', 100, 'kg'), 'kg')).toBe('100 kg');
    expect(goalText(absolute('Squat', 100, 'kg'), 'lbs')).toBe('220.46 lbs');
  });

  it('fills a card from a goal, or leaves it empty in the lifter’s unit', () => {
    expect(goalDraftOf(absolute('Squat', 405), 'kg')).toEqual({ goalType: 'absolute', target: '405', unit: 'lbs', ratio: '' });
    expect(goalDraftOf(undefined, 'kg')).toEqual({ goalType: 'relative', target: '', unit: 'kg', ratio: '' });
  });

  it('tells goals apart by type, values and unit', () => {
    expect(sameGoal(relative('Squat', 2), relative('squat', 2))).toBe(true);
    expect(sameGoal(relative('Squat', 2), relative('Squat', 2, 'kg'))).toBe(false);
    expect(sameGoal(undefined, undefined)).toBe(true);
  });
});

describe('two spellings of one lift (#1135)', () => {
  it('gives each spelling its own name when both would read the same', () => {
    const nameOf = goalNames(['Bench Press', 'bench-press'], ['bench-press'], []);
    expect(nameOf('Bench Press')).toBe('Bench Press');
    expect(nameOf('bench-press')).toBe('bench-press');
  });

  it('names a catalog id by its catalog name, and a custom lift by its name', () => {
    const nameOf = goalNames(['bench-press', 'c1'], [], [{ id: 'c1', name: 'Yoke Walk' }]);
    expect(nameOf('bench-press')).toBe('Bench Press');
    expect(nameOf('c1')).toBe('Yoke Walk');
  });

  it('finds a goal stored under the other spelling, and every card that reaches it', () => {
    const goals = [relative('bench-press', 1.5)];
    expect(findGoal(goals)('Bench Press')?.lift).toBe('bench-press');
    expect(cardsOfGoal('bench-press', ['Bench Press', 'bench-press', 'Squat'], goals)).toEqual(['Bench Press', 'bench-press']);
    // A new goal, not stored yet, is reached by every spelling of its lift.
    expect(cardsOfGoal('Squat', ['back-squat', 'Squat', 'Deadlift'], [])).toEqual(['back-squat', 'Squat']);
  });

  it('lists the goals no card reaches', () => {
    const squat = relative('Squat', 2);
    const benchByName = relative('Bench Press', 1.5);
    const benchById = relative('bench-press', 1.25);
    const deadlift = absolute('Deadlift', 500);
    expect(uncardedGoals(['Squat', 'Bench Press'], [squat, benchByName, benchById, deadlift])).toEqual([benchById, deadlift]);
  });
});

describe('the unsaved check', () => {
  const goals = [relative('Squat', 1.5)];

  it('is clear when each card shows its goal, "1.50" being 1.5', () => {
    expect(goalsUnsaved(['Squat'], { Squat: draft({ ratio: '1.50' }) }, goals)).toBe(false);
    expect(goalsUnsaved(['Bench Press'], { 'Bench Press': draft({}) }, goals)).toBe(false);
  });

  it('is set by a changed value, a changed unit, a cleared goal or a new one', () => {
    expect(goalsUnsaved(['Squat'], { Squat: draft({ ratio: '1.75' }) }, goals)).toBe(true);
    expect(goalsUnsaved(['Squat'], { Squat: draft({ ratio: '1.5', unit: 'kg' }) }, goals)).toBe(true);
    expect(goalsUnsaved(['Squat'], { Squat: draft({ ratio: '' }) }, goals)).toBe(true);
    expect(goalsUnsaved(['Deadlift'], { Deadlift: draft({ goalType: 'absolute', target: '500' }) }, goals)).toBe(true);
  });
});

describe('saving a goal', () => {
  it('sends a ratio or a target as a number with its unit', () => {
    expect(goalToSave(draft({ ratio: '1.75', target: '300' }))).toEqual({ body: { goalType: 'relative', ratio: 1.75, unit: 'lbs' } });
    expect(goalToSave(draft({ goalType: 'absolute', target: '140', ratio: '2', unit: 'kg' }))).toEqual({
      body: { goalType: 'absolute', target: 140, unit: 'kg' },
    });
  });

  it('refuses a value that isn’t positive, with the web’s messages', () => {
    expect(RATIO_ERROR).toBe('Enter a positive ratio (e.g. 1.75)');
    expect(TARGET_ERROR).toBe('Enter a positive target weight');
    expect(goalToSave(draft({ ratio: '0' }))).toEqual({ error: RATIO_ERROR });
    expect(goalToSave(draft({ ratio: 'abc' }))).toEqual({ error: RATIO_ERROR });
    expect(goalToSave(draft({ goalType: 'absolute', target: '' }))).toEqual({ error: TARGET_ERROR });
    expect(goalToSave(draft({ goalType: 'absolute', target: '-1' }))).toEqual({ error: TARGET_ERROR });
  });

  it('replaces the goal stored under the lift, or adds it', () => {
    const squat = relative('Squat', 1.5);
    const bench = relative('Bench Press', 1);
    const saved = relative('Squat', 2);
    expect(withSavedGoal([squat, bench], saved)).toEqual([saved, bench]);
    expect(withSavedGoal([bench], saved)).toEqual([bench, saved]);
  });
});

describe('the hints', () => {
  it('gives a ratio’s weight in the card’s unit from a body weight in another', () => {
    expect(goalHints(draft({ ratio: '1.5', unit: 'kg' }), { weight: 220.462, unit: 'lbs' })).toEqual({
      computedTarget: 150,
      bwPercent: null,
    });
  });

  it('gives a target’s percent of body weight', () => {
    expect(goalHints(draft({ goalType: 'absolute', target: '300' }), { weight: 200, unit: 'lbs' })).toEqual({
      computedTarget: null,
      bwPercent: 150,
    });
  });

  it('gives none without a body weight or a value', () => {
    expect(goalHints(draft({ ratio: '1.5' }), null)).toEqual({ computedTarget: null, bwPercent: null });
    expect(goalHints(draft({ ratio: '' }), { weight: 200, unit: 'lbs' })).toEqual({ computedTarget: null, bwPercent: null });
  });
});

describe('a card after its goal is removed', () => {
  it('shows another goal its lift reaches, else empty fields', () => {
    const next = afterRemoval([absolute('bench-press', 300, 'kg')]);
    expect(next('Bench Press')).toEqual({ goalType: 'absolute', target: '300', unit: 'kg', ratio: '' });
    expect(next('Squat')).toEqual({ target: '', ratio: '' });
  });
});

describe('bodyWeightToSave', () => {
  it('takes a positive number and refuses anything else with the web form’s message', () => {
    expect(bodyWeightToSave('182.5')).toEqual({ weight: 182.5 });
    for (const bad of ['0', '-5', '', 'abc']) expect(bodyWeightToSave(bad)).toEqual({ error: 'Enter a positive number' });
  });
});
