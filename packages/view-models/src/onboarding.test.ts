import {
  DEFAULT_LIFTS,
  FIRST_TIER,
  METHOD_OPTIONS,
  canAdvanceFromLifts,
  computeMaxes,
  confirmHint,
  confirmRowValue,
  getSeedLifts,
  getSeedLiftsByProgramId,
  isDumbbell,
  isStartableProgram,
  isWeightOnly,
  liftsStepHint,
  maxesToSave,
  valuesAreTrainingMax,
  type LiftRow,
} from './onboarding';
import { PROGRAMS } from './programs';

describe('DEFAULT_LIFTS', () => {
  it('seeds the catalog-named big three', () => {
    expect(DEFAULT_LIFTS).toEqual(['Bench Press', 'Squat', 'Deadlift']);
  });
});

describe('getSeedLifts', () => {
  it("seeds a built-in complex program with its complexes' lifts, not the complexes (#1818)", () => {
    expect(getSeedLiftsByProgramId('javorek-complexes').map((row) => row.lift)).toEqual([
      'Upright Row',
      'High-pull Snatch',
      'Push Press',
      'Good Morning',
      'Barbell Row',
    ]);
  });

  it('returns empty array for undefined spec (unmapped program)', () => {
    expect(getSeedLifts(undefined)).toEqual([]);
  });

  it('returns empty array for empty spec array', () => {
    expect(getSeedLifts([])).toEqual([]);
  });

  it('returns deduped ordered LiftRows from spec', () => {
    const spec = [
      { lift: 'Squat' },
      { lift: 'Bench Press' },
      { lift: 'Squat' }, // duplicate — dropped
    ];
    expect(getSeedLifts(spec)).toEqual([
      { lift: 'Squat', weight: '', reps: '' },
      { lift: 'Bench Press', weight: '', reps: '' },
    ]);
  });

  it('preserves first-occurrence order from the spec', () => {
    const spec = [{ lift: 'Deadlift' }, { lift: 'Overhead Press' }, { lift: 'Bench Press' }];
    const result = getSeedLifts(spec);
    expect(result.map((r) => r.lift)).toEqual(['Deadlift', 'Overhead Press', 'Bench Press']);
  });

  it('seeds nothing for no program or one with no spec', () => {
    expect(getSeedLiftsByProgramId(null)).toEqual([]);
    expect(getSeedLiftsByProgramId('no-such-program')).toEqual([]);
  });
});

describe('the methods', () => {
  it('offers the five methods in order', () => {
    expect(METHOD_OPTIONS.map((m) => m.id)).toEqual(['estimate', 'test', 'manual', 'tm', 'import']);
  });

  it('takes a weight only for manual, tm and import, and a training max as entered for tm and import', () => {
    expect(METHOD_OPTIONS.filter((m) => isWeightOnly(m.id)).map((m) => m.id)).toEqual(['manual', 'tm', 'import']);
    expect(METHOD_OPTIONS.filter((m) => valuesAreTrainingMax(m.id)).map((m) => m.id)).toEqual(['tm', 'import']);
  });

  it('asks the lifts step for what the method needs', () => {
    expect(liftsStepHint('tm')).toBe('Enter your current training max for each lift.');
    expect(liftsStepHint('manual')).toBe('Enter your current 1-rep max for each lift.');
    expect(liftsStepHint('estimate')).toBe('Enter a recent heavy set (weight × reps) for each lift.');
    expect(liftsStepHint('test')).toBe('Enter a recent heavy set (weight × reps) for each lift.');
  });
});

describe('canAdvanceFromLifts', () => {
  const row = (weight: string, reps = ''): LiftRow => ({ lift: 'Squat', weight, reps });

  it('needs at least one lift', () => {
    expect(canAdvanceFromLifts([], 'tm')).toBe(false);
  });

  it('needs a weight and reps for a set, and only a weight for a weight-only method', () => {
    expect(canAdvanceFromLifts([row('200')], 'estimate')).toBe(false);
    expect(canAdvanceFromLifts([row('200', '5')], 'estimate')).toBe(true);
    expect(canAdvanceFromLifts([row('200')], 'manual')).toBe(true);
    expect(canAdvanceFromLifts([row('0')], 'tm')).toBe(false);
    expect(canAdvanceFromLifts([row('200'), row('')], 'tm')).toBe(false);
  });
});

/** The array's first item, failing the test if it has none. */
function first<T>(items: T[]): T {
  const [item] = items;
  if (item === undefined) throw new Error('expected at least one item');
  return item;
}

describe('computeMaxes and the confirm step', () => {
  it('takes a tm or import value as the training max, with no 1RM', () => {
    const maxes = computeMaxes([{ lift: 'Squat', weight: '225', reps: '' }], 'tm');
    expect(maxes).toEqual([{ lift: 'Squat', oneRm: null, trainingMax: 225 }]);
    expect(confirmRowValue(first(maxes), 'tm')).toEqual({ value: 'TM 225 lb', tm: null });
  });

  it('floors an entered 1RM and sets the training max at 90%, rounded down', () => {
    const max = first(computeMaxes([{ lift: 'Bench Press', weight: '251', reps: '' }], 'manual'));
    expect(max).toEqual({ lift: 'Bench Press', oneRm: 250, trainingMax: 225 });
    expect(confirmRowValue(max, 'manual')).toEqual({ value: '250 lb', tm: '(TM 225 lb)' });
  });

  it.each(['estimate', 'test'] as const)('%s: estimates a 1RM from a set, training max 90% rounded down', (method) => {
    const max = first(computeMaxes([{ lift: 'Deadlift', weight: '300', reps: '5' }], method));
    expect(max).toEqual({ lift: 'Deadlift', oneRm: 337.5, trainingMax: 302.5 });
  });

  it('shows a dash for a 1RM that is not a number', () => {
    expect(confirmRowValue({ lift: 'Squat', oneRm: NaN, trainingMax: NaN }, 'estimate')).toEqual({ value: '—', tm: null });
  });

  it('shows a dash for a lift with no max, and saves only the lifts with one', () => {
    const maxes = computeMaxes(
      [
        { lift: 'Squat', weight: '0', reps: '' },
        { lift: 'Deadlift', weight: '315', reps: '' },
      ],
      'tm',
    );
    expect(confirmRowValue(first(maxes), 'tm').value).toBe('—');
    expect(maxesToSave(maxes)).toEqual([{ lift: 'Deadlift', trainingMax: 315 }]);
  });

  it('says where the maxes came from', () => {
    expect(confirmHint('tm')).toBe("Training maxes (TM) as entered — we'll use these as-is.");
    expect(confirmHint('manual')).toMatch(/^The 1-rep maxes you entered, rounded down/);
    expect(confirmHint('estimate')).toMatch(/^Estimated 1-rep maxes from the sets you entered/);
    expect(confirmHint('estimate')).toMatch(/Each training max \(TM\) is 90% of the 1RM/);
  });
});

describe('programs and lifts', () => {
  it('opens the program step on a tier that has a program to pick', () => {
    expect(PROGRAMS.some((p) => p.experience === FIRST_TIER && p.available)).toBe(true);
  });

  it('starts only an available built-in program', () => {
    const available = PROGRAMS.find((p) => p.available);
    const unavailable = PROGRAMS.find((p) => !p.available);
    expect(available && isStartableProgram(available.id)).toBe(true);
    expect(unavailable).toBeDefined();
    expect(isStartableProgram(unavailable?.id ?? '')).toBe(false);
    expect(isStartableProgram('custom:abc')).toBe(false);
  });

  it('marks a dumbbell lift by its name', () => {
    expect(isDumbbell('Dumbbell Bench Press')).toBe(true);
    expect(isDumbbell('DB Row')).toBe(true);
    expect(isDumbbell('Bench Press')).toBe(false);
  });
});
