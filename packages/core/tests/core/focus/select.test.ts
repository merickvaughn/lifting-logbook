import type { FocusPoolEntry, FocusSelection } from '@lifting-logbook/types';
import { FOCUS_AREAS, FOCUS_AREA_MUSCLES, MUSCLE_GROUPS } from '@lifting-logbook/types/values';
import { buildMuscleTargetResolver, defaultFocusPool, defaultPoolEntry, selectForDay, suitsFocusTarget } from '@src/core';
import { block, entry, resolveMuscles } from './focusFixtures';

const lifts = (items: { lift: string }[]) => items.map((item) => item.lift);

describe('focus areas', () => {
  it('maps every area onto MUSCLE_GROUPS', () => {
    const vocabulary = new Set<string>(MUSCLE_GROUPS);
    for (const area of FOCUS_AREAS) {
      expect(FOCUS_AREA_MUSCLES[area].length).toBeGreaterThan(0);
      for (const muscle of FOCUS_AREA_MUSCLES[area]) expect(vocabulary.has(muscle)).toBe(true);
    }
    expect(FOCUS_AREA_MUSCLES.Shoulders).toEqual(['Front Delts', 'Side Delts', 'Rear Delts']);
    expect(FOCUS_AREA_MUSCLES.Back).toEqual(['Lats', 'Upper Back', 'Traps', 'Lower Back']);
  });
});

describe('selectForDay', () => {
  it('Rules selects every eligible lift, never off or swap-only lifts', () => {
    const b = block({
      pool: [entry('A'), entry('B', { include: 'off' }), entry('C', { include: 'swap' }), entry('D', { include: 'always' })],
    });
    const result = selectForDay(b, ['Fixture Squat'], 0, undefined, resolveMuscles);
    expect(lifts(result.items)).toEqual(['A', 'D']);
    expect(result).toMatchObject({ skipped: [], suggestions: [], overlap: null, mode: 'rules' });
  });

  it('applies a rule lift only when its rule lift is planned', () => {
    const b = block({ pool: [entry('A', { include: 'rule', ruleLift: 'Fixture Squat' }), entry('B')] });
    const planned = selectForDay(b, ['Fixture Squat'], 0, undefined, resolveMuscles);
    expect(lifts(planned.items)).toEqual(['B']);
    expect(planned.skipped).toEqual([{ lift: 'A', reason: 'rule', detail: 'Fixture Squat' }]);
    expect(lifts(selectForDay(b, ['Fixture Chin-up'], 0, undefined, resolveMuscles).items)).toEqual(['A', 'B']);
  });

  describe('a rule lift with a substitute (ruleInstead)', () => {
    // The substitute is its own argument, so a test can leave the key off (undefined is not a string).
    const rule = (overrides: Partial<FocusPoolEntry> = {}, ruleInstead: string | null = 'Front Squat') =>
      entry('Back Squat', { include: 'rule', ruleLift: 'Fixture Squat', ...(ruleInstead ? { ruleInstead } : {}), ...overrides });
    const on = (b: ReturnType<typeof block>, planned = ['Fixture Squat'], index = 0, day?: Parameters<typeof selectForDay>[3]) =>
      selectForDay(b, planned, index, day, resolveMuscles);

    it('selects the substitute in place, and nothing without one', () => {
      const withSub = block({ pool: [rule(), entry('Front Squat', { include: 'swap', sets: 5 })] });
      const result = on(withSub);
      expect(result.items).toEqual([
        // A squat in a shoulder block trains none of its muscles, which is said (#2702).
        { entry: entry('Front Squat', { include: 'swap', sets: 5 }), lift: 'Front Squat', sets: 5, insteadOf: 'Back Squat', offTarget: true },
      ]);
      expect(result.skipped).toEqual([]);
      // On a day the rule lift is not planned, the original is done as usual.
      expect(lifts(on(withSub, ['Fixture Chin-up']).items)).toEqual(['Back Squat']);

      const without = block({ pool: [rule({}, null), entry('Front Squat', { include: 'swap' })] });
      expect(on(without).items).toEqual([]);
      expect(on(without).skipped).toEqual([{ lift: 'Back Squat', reason: 'rule', detail: 'Fixture Squat' }]);
    });

    it.each([
      ['off', { include: 'off' as const }],
      ['kept out by its own rule', { include: 'rule' as const, ruleLift: 'Fixture Squat' }],
    ])('falls back to skipping when the substitute is %s', (_label, override) => {
      const b = block({ pool: [rule(), entry('Front Squat', override)] });
      expect(on(b).items).toEqual([]);
      expect(on(b).skipped).toContainEqual({ lift: 'Back Squat', reason: 'rule', detail: 'Fixture Squat' });
    });

    it('falls back to skipping when the substitute is missing from the pool or is the lift itself', () => {
      for (const ruleInstead of ['Nowhere', 'Back Squat']) {
        const b = block({ pool: [rule({}, ruleInstead), entry('Front Squat')] });
        expect(lifts(on(b).items)).toEqual(['Front Squat']);
        expect(on(b).skipped).toEqual([{ lift: 'Back Squat', reason: 'rule', detail: 'Fixture Squat' }]);
      }
    });

    it('leaves the rotation turn unchanged, with or without a substitute', () => {
      const pool = (ruleInstead?: string) => [rule({}, ruleInstead ?? null), entry('Curl'), entry('Row'), entry('Front Squat', { include: 'swap' })];
      const day = (ruleInstead: string | undefined, planned: string[], index: number) =>
        selectForDay(block({ selection: 'rotate', pool: pool(ruleInstead) }), planned, index, undefined, resolveMuscles);
      for (const index of [0, 1, 2, 3, 4, 5]) {
        // The turn is the one the rule would leave alone: the substitute stands in for the lift whose turn it is.
        const turn = day(undefined, [], index).items.map((item) => item.lift);
        expect(day('Front Squat', ['Fixture Squat'], index).items.map((item) => item.insteadOf ?? item.lift)).toEqual(turn);
        // With no substitute, the days the rule keeps out are the same days a lift's turn was lost.
        const without = day(undefined, ['Fixture Squat'], index).items.map((item) => item.lift);
        expect(without.length).toBe(1);
        if (!turn.includes('Back Squat')) expect(without).toEqual(turn);
      }
      const turn = selectForDay(block({ selection: 'rotate', pool: pool('Front Squat') }), ['Fixture Squat'], 0, undefined, resolveMuscles);
      expect(turn.items).toMatchObject([{ lift: 'Front Squat', insteadOf: 'Back Squat' }]);
    });

    it('reads a pool saved without the field as Skip', () => {
      const legacy = block({ pool: [entry('Back Squat', { include: 'rule', ruleLift: 'Fixture Squat' }), entry('Front Squat')] });
      expect('ruleInstead' in legacy.pool[0]!).toBe(false);
      expect(lifts(on(legacy).items)).toEqual(['Front Squat']);
      expect(on(legacy).skipped).toEqual([{ lift: 'Back Squat', reason: 'rule', detail: 'Fixture Squat' }]);
    });

    it('falls back to skipping when the substitute is already on today\'s list', () => {
      const b = block({ pool: [rule(), entry('Front Squat', { include: 'always' })] });
      expect(lifts(on(b).items)).toEqual(['Front Squat']);
      expect(on(b).items[0]?.insteadOf).toBeUndefined();
      expect(on(b).skipped).toEqual([{ lift: 'Back Squat', reason: 'rule', detail: 'Fixture Squat', standIn: 'Front Squat' }]);
      // Two lifts naming one substitute: it appears once.
      const twice = block({ pool: [rule(), entry('Hip Thrust', { include: 'rule', ruleLift: 'Fixture Squat', ruleInstead: 'Front Squat' }), entry('Front Squat', { include: 'swap' })] });
      expect(on(twice).items.map((item) => [item.lift, item.insteadOf])).toEqual([['Front Squat', 'Back Squat']]);
      expect(on(twice).skipped).toEqual([{ lift: 'Hip Thrust', reason: 'rule', detail: 'Fixture Squat', standIn: 'Front Squat' }]);
    });

    it('leaves the turn to the next flex lift when the substitute is an Always lift', () => {
      const pool = [rule(), entry('Front Squat', { include: 'always' }), entry('Curl')];
      for (const selection of ['rotate', 'fixed'] as const) {
        const result = on(block({ selection, pool }));
        expect(lifts(result.items)).toEqual(['Front Squat', 'Curl']);
        expect(result.skipped).toEqual([{ lift: 'Back Squat', reason: 'rule', detail: 'Fixture Squat', standIn: 'Front Squat' }]);
      }
      // Pick mode offers no suggestion that would do nothing.
      expect(lifts(on(block({ selection: 'pick', pool })).suggestions)).toEqual(['Curl']);
    });

    it('in pick mode suggests the substitute, and a pick of either name selects it', () => {
      const b = block({ selection: 'pick', pool: [rule(), entry('Curl'), entry('Front Squat', { include: 'swap' })] });
      expect(lifts(on(b).suggestions)).toEqual(['Front Squat', 'Curl']);
      for (const name of ['Back Squat', 'Front Squat']) {
        const picked = on(b, ['Fixture Squat'], 0, { modes: {}, picks: { sh: [name] } });
        expect(picked.items).toMatchObject([{ lift: 'Front Squat', insteadOf: 'Back Squat' }]);
      }
    });

    it('lets the overlap stage run on the substituted lift', () => {
      const b = block({ area: 'Quads', overlap: 'skip', pool: [rule(), entry('Front Squat', { include: 'swap' })] });
      const resolve = buildMuscleTargetResolver([
        { lift: 'Fixture Squat', muscleGroups: ['Quads'] },
        { lift: 'Front Squat', muscleGroups: ['Quads'] },
      ]);
      const result = selectForDay(b, ['Fixture Squat'], 0, undefined, resolve);
      expect(result.items).toEqual([]);
      // The rule lift is still accounted for, so it doesn't vanish from the day.
      expect(result.skipped).toEqual([
        { lift: 'Back Squat', reason: 'rule', detail: 'Fixture Squat' },
        { lift: 'Front Squat', reason: 'overlap', detail: 'Fixture Squat' },
      ]);
    });

    it('keeps "instead of" on a substitute the overlap stage swaps', () => {
      const b = block({
        area: 'Quads',
        overlap: 'swap',
        pool: [rule(), entry('Front Squat', { include: 'swap', swapTo: 'Leg Curl' }), entry('Leg Curl', { include: 'swap' })],
      });
      const resolve = buildMuscleTargetResolver([
        { lift: 'Fixture Squat', muscleGroups: ['Quads'] },
        { lift: 'Front Squat', muscleGroups: ['Quads'] },
      ]);
      expect(selectForDay(b, ['Fixture Squat'], 0, undefined, resolve).items).toMatchObject([
        { lift: 'Leg Curl', swappedFrom: 'Front Squat', insteadOf: 'Back Squat' },
      ]);
    });
  });

  it('treats a rule lift with no rule lift set as eligible', () => {
    const b = block({ pool: [entry('A', { include: 'rule' })] });
    expect(lifts(selectForDay(b, [], 0, undefined, resolveMuscles).items)).toEqual(['A']);
  });

  it('Rotate cycles one flex lift by rotation index, with Always lifts on top', () => {
    const b = block({ selection: 'rotate', pool: [entry('A'), entry('B'), entry('C', { include: 'always' })] });
    const on = (index: number) => selectForDay(b, [], index, undefined, resolveMuscles);
    expect(lifts(on(0).items)).toEqual(['C', 'A']);
    expect(lifts(on(1).items)).toEqual(['C', 'B']);
    expect(lifts(on(2).items)).toEqual(['C', 'A']);
    expect(lifts(on(-1).items)).toEqual(['C', 'B']);
    expect(on(1).skipped).toEqual([{ lift: 'A', reason: 'rotation', detail: '' }]);
  });

  it('Rotate reaches every lift of a pool larger than a week when the index keeps counting', () => {
    const b = block({ selection: 'rotate', pool: [entry('A'), entry('B'), entry('C'), entry('D')] });
    // Three workouts a week: workouts 0–5 of the block.
    const picked = [0, 1, 2, 3, 4, 5].map((index) => lifts(selectForDay(b, [], index, undefined, resolveMuscles).items));
    expect(picked).toEqual([['A'], ['B'], ['C'], ['D'], ['A'], ['B']]);
  });

  it('Rotate takes the next lift when the one whose turn it is sits out, and keeps the others even (#2477)', () => {
    const b = block({ area: 'Maximal strength', selection: 'rotate', pool: defaultFocusPool('Maximal strength') });
    const week = ['Back Squat', 'Bench Press', 'Deadlift', 'Overhead Press'];
    const picked = Array.from({ length: 12 }, (_, index) =>
      lifts(selectForDay(b, [week[index % 4] as string], index, undefined, buildMuscleTargetResolver([]), 4).items),
    );
    // Back Squat's turn, which the program plans; then Deadlift's, Overhead Press's and so on. Four
    // workouts and three lifts don't line up until the twelfth, so the order is plain until then.
    expect(picked.slice(0, 6)).toEqual(
      [['Deadlift'], ['Deadlift'], ['Overhead Press'], ['Back Squat'], ['Deadlift'], ['Overhead Press']],
    );
    for (const { lift } of b.pool) expect(picked.filter(([pick]) => pick === lift)).toHaveLength(4);
  });

  it('Rotate reaches a lift whose turn would always fall on the day that plans it (#2477)', () => {
    const week = ['Back Squat', 'Bench Press', 'Overhead Press'];
    const times = (pool: FocusPoolEntry[], perWeek: number) => {
      const b = block({ area: 'Maximal strength', selection: 'rotate', pool });
      const picked = Array.from({ length: 36 }, (_, index) =>
        lifts(selectForDay(b, [week[index % 3] as string], index, undefined, buildMuscleTargetResolver([]), perWeek).items)[0],
      );
      return pool.map(({ lift }) => picked.filter((pick) => pick === lift).length);
    };
    const ruled = defaultFocusPool('Maximal strength');
    // Without the shift, Overhead Press's turn is always the third day, which plans it.
    expect(times(ruled, 0)[2]).toBe(0);
    for (const count of times(ruled, 3)) expect(count).toBeGreaterThanOrEqual(8);
    // Two lifts over a four-day week line up every week too.
    const two = [entry('A', { include: 'rule', ruleLift: 'Squat' }), entry('B')];
    const onDay = (index: number) => lifts(selectForDay(block({ selection: 'rotate', pool: two }), [], index, undefined, resolveMuscles, 4).items);
    expect([0, 4, 8].map(onDay)).toEqual([['A'], ['B'], ['A']]);
    // A pool with no rule keeps its plain order.
    const plain = block({ selection: 'rotate', pool: [entry('A'), entry('B'), entry('C')] });
    expect(lifts(selectForDay(plain, [], 3, undefined, resolveMuscles, 3).items)).toEqual(['A']);
  });

  it('Rotate with only Always lifts selects just those', () => {
    const b = block({ selection: 'rotate', pool: [entry('C', { include: 'always' })] });
    const result = selectForDay(b, [], 1, undefined, resolveMuscles);
    expect(lifts(result.items)).toEqual(['C']);
    expect(result.skipped).toEqual([]);
  });

  it('Fixed uses the first flex lift every workout', () => {
    const b = block({ selection: 'fixed', pool: [entry('A'), entry('B'), entry('C', { include: 'always' })] });
    const result = selectForDay(b, [], 2, undefined, resolveMuscles);
    expect(lifts(result.items)).toEqual(['C', 'A']);
    expect(result.skipped).toEqual([{ lift: 'B', reason: 'fixed', detail: 'A' }]);
    const alwaysOnly = block({ selection: 'fixed', pool: [entry('C', { include: 'always' })] });
    expect(lifts(selectForDay(alwaysOnly, [], 0, undefined, resolveMuscles).items)).toEqual(['C']);
  });

  it('I pick offers the flex lifts and selects the picks plus Always lifts', () => {
    const b = block({ selection: 'pick', pool: [entry('A'), entry('B'), entry('C', { include: 'always' })] });
    const unpicked = selectForDay(b, [], 0, undefined, resolveMuscles);
    expect(lifts(unpicked.items)).toEqual(['C']);
    expect(lifts(unpicked.suggestions)).toEqual(['A', 'B']);
    const picked = selectForDay(b, [], 0, { modes: {}, picks: { sh: ['B'] } }, resolveMuscles);
    expect(lifts(picked.items)).toEqual(['B', 'C']);
  });

  // Any lift can be picked, not just the suggestions (#2702).
  describe('I pick a lift outside the suggestions', () => {
    const pool = [entry('A'), entry('B', { include: 'off', sets: 5 }), entry('C', { include: 'swap', sets: 2 })];
    const pick = (picks: string[], overrides: Parameters<typeof block>[0] = {}) =>
      selectForDay(block({ selection: 'pick', pool, ...overrides }), [], 0, { modes: {}, picks: { sh: picks } }, resolveMuscles);

    it('plans a lift the pool doesn’t have with a new pool lift’s prescription', () => {
      const result = pick(['Fixture Arnold Press']);
      expect(result.items).toEqual([{ entry: defaultPoolEntry('Fixture Arnold Press'), lift: 'Fixture Arnold Press', sets: 3 }]);
      expect(lifts(result.suggestions)).toEqual(['A']);
    });

    it('plans it with a strength quality’s reps in a quality block', () => {
      const result = pick(['Bench Press'], { area: 'Maximal strength' });
      expect(result.items.map((item) => [item.lift, item.entry.repsLow, item.entry.repsHigh])).toEqual([['Bench Press', 3, 5]]);
    });

    it('plans an Off or “Only in its place” pool lift with its own entry', () => {
      const result = pick(['B', 'C', 'A']);
      expect(result.items.map((item) => [item.lift, item.sets])).toEqual([
        ['A', 3],
        ['B', 5],
        ['C', 2],
      ]);
    });

    it('keeps a rule lift out on a day its rule does, and plans a pick once', () => {
      const ruled = [entry('R', { include: 'rule', ruleLift: 'Fixture Squat' })];
      const result = selectForDay(
        block({ selection: 'pick', pool: ruled }),
        ['Fixture Squat'],
        0,
        { modes: {}, picks: { sh: ['R', 'Fixture Dips', 'Fixture Dips'] } },
        resolveMuscles,
      );
      expect(lifts(result.items)).toEqual(['Fixture Dips']);
      expect(result.skipped).toEqual([{ lift: 'R', reason: 'rule', detail: 'Fixture Squat' }]);
    });
  });

  // An off-area lift is said, not refused (#2702).
  describe('a lift that doesn’t suit the block', () => {
    it('is flagged when none of its primary muscles are in the area', () => {
      const result = selectForDay(
        block({ pool: [entry('Fixture Bench'), entry('Fixture Arnold Press'), entry('A')] }),
        [],
        0,
        undefined,
        resolveMuscles,
      );
      expect(result.items.map((item) => [item.lift, item.offTarget])).toEqual([
        ['Fixture Bench', true],
        ['Fixture Arnold Press', undefined],
        // Its muscles aren't known, so nothing is said.
        ['A', undefined],
      ]);
    });

    it('is flagged in a quality block when the catalog doesn’t tag it with the quality', () => {
      const catalog = buildMuscleTargetResolver([]);
      const result = selectForDay(
        block({ area: 'Maximal strength', pool: [entry('Cable Curl'), entry('Squat'), entry('My Own Lift')] }),
        [],
        0,
        undefined,
        catalog,
      );
      expect(result.items.map((item) => [item.lift, item.offTarget])).toEqual([
        ['Cable Curl', true],
        ['Squat', undefined],
        ['My Own Lift', undefined],
      ]);
    });

    it('uses the catalog’s muscles: Bench Press in a Biceps block, not Cable Curl', () => {
      expect(suitsFocusTarget('Bench Press', 'Biceps', buildMuscleTargetResolver([]))).toBe(false);
      expect(suitsFocusTarget('Cable Curl', 'Biceps', buildMuscleTargetResolver([]))).toBe(true);
    });
  });

  it('a day mode override replaces the block selection', () => {
    const b = block({ selection: 'rules', pool: [entry('A'), entry('B')] });
    const result = selectForDay(b, [], 0, { modes: { sh: 'fixed' }, picks: {} }, resolveMuscles);
    expect(result.mode).toBe('fixed');
    expect(lifts(result.items)).toEqual(['A']);
  });

  it('ignores day-state keys inherited from Object.prototype', () => {
    const b = block({ id: 'constructor', selection: 'pick', pool: [entry('A')] });
    const result = selectForDay(b, [], 0, { modes: {}, picks: {} }, resolveMuscles);
    expect(result.mode).toBe('pick');
    expect(result.items).toEqual([]);
  });

  it('throws on a selection mode it does not know', () => {
    const b = block({ selection: 'bogus' as FocusSelection });
    expect(() => selectForDay(b, [], 0, undefined, resolveMuscles)).toThrow('Unknown focus selection mode: bogus');
  });

  it('detects overlap from primary muscles only', () => {
    const triceps = block({ area: 'Triceps', overlap: 'skip', pool: [entry('Pushdown')] });
    expect(selectForDay(triceps, ['Fixture Bench'], 0, undefined, resolveMuscles).overlap).toBeNull();
    expect(selectForDay(triceps, ['Fixture Bench', 'Fixture Dips'], 0, undefined, resolveMuscles).overlap).toEqual({
      lifts: ['Fixture Dips'],
      mode: 'skip',
    });
  });

  it('detects overlap through a user override', () => {
    const calves = block({ area: 'Calves', overlap: 'skip', pool: [entry('Calf Raise')] });
    const overridden = buildMuscleTargetResolver([{ lift: 'Fixture Squat', muscleGroups: ['Quads', 'Calves'] }]);
    expect(selectForDay(calves, ['Fixture Squat'], 0, undefined, resolveMuscles).items).toHaveLength(1);
    expect(selectForDay(calves, ['Fixture Squat'], 0, undefined, overridden).items).toEqual([]);
  });

  it('Skip drops every lift and names each overlapping planned lift once', () => {
    const b = block({ overlap: 'skip', pool: [entry('A'), entry('B')] });
    const planned = ['Fixture Overhead Press', 'Fixture Squat', 'Fixture Arnold Press', 'Fixture Overhead Press'];
    const result = selectForDay(b, planned, 0, undefined, resolveMuscles);
    const who = 'Fixture Overhead Press & Fixture Arnold Press';
    expect(result.items).toEqual([]);
    expect(result.overlap).toEqual({ lifts: ['Fixture Overhead Press', 'Fixture Arnold Press'], mode: 'skip' });
    expect(result.skipped).toEqual([
      { lift: 'A', reason: 'overlap', detail: who },
      { lift: 'B', reason: 'overlap', detail: who },
    ]);
  });

  it('Reduce takes one set off each lift, never below one', () => {
    const b = block({ overlap: 'reduce', pool: [entry('A', { sets: 3 }), entry('B', { sets: 1 })] });
    const result = selectForDay(b, ['Fixture Overhead Press'], 0, undefined, resolveMuscles);
    expect(result.items.map(({ lift, sets, reducedFrom }) => ({ lift, sets, reducedFrom }))).toEqual([
      { lift: 'A', sets: 2, reducedFrom: 3 },
      { lift: 'B', sets: 1, reducedFrom: undefined },
    ]);
  });

  it('Swap replaces lifts with their swap targets and de-duplicates', () => {
    const b = block({
      overlap: 'swap',
      pool: [
        entry('A', { swapTo: 'Face Pull' }),
        entry('B', { swapTo: 'Face Pull' }),
        entry('C'),
        entry('D', { swapTo: 'Missing' }),
        entry('Face Pull', { include: 'swap', sets: 4 }),
      ],
    });
    const result = selectForDay(b, ['Fixture Overhead Press'], 0, undefined, resolveMuscles);
    expect(result.items.map(({ lift, sets, swappedFrom }) => ({ lift, sets, swappedFrom }))).toEqual([
      { lift: 'Face Pull', sets: 4, swappedFrom: 'A' },
      { lift: 'C', sets: 3, swappedFrom: undefined },
      { lift: 'D', sets: 3, swappedFrom: undefined },
    ]);
  });

  it('Swap keeps the original when the target is off or excluded by its own rule', () => {
    const b = block({
      overlap: 'swap',
      pool: [
        entry('A', { swapTo: 'Upright Row' }),
        entry('B', { swapTo: 'Retired' }),
        entry('Upright Row', { include: 'rule', ruleLift: 'Fixture Overhead Press' }),
        entry('Retired', { include: 'off' }),
      ],
    });
    const result = selectForDay(b, ['Fixture Overhead Press'], 0, undefined, resolveMuscles);
    expect(lifts(result.items)).toEqual(['A', 'B']);
    expect(result.items.every((item) => item.swappedFrom === undefined)).toBe(true);
  });

  it('Do it anyway keeps the full prescription but reports the overlap', () => {
    const b = block({ overlap: 'anyway', pool: [entry('A')] });
    const result = selectForDay(b, ['Fixture Overhead Press'], 0, undefined, resolveMuscles);
    expect(result.items).toEqual([{ entry: entry('A'), lift: 'A', sets: 3 }]);
    expect(result.overlap).toEqual({ lifts: ['Fixture Overhead Press'], mode: 'anyway' });
  });
});

// A quality isn't a muscle, so each lift is judged by the muscles it shares with planned ones (#2306).
describe("a strength quality's overlap", () => {
  // Dips shares Chest with the planned bench; Chin-up shares nothing with it.
  const quality = (overrides: Parameters<typeof block>[0]) =>
    block({
      area: 'Unilateral and stability',
      pool: [entry('Fixture Dips', { swapTo: 'Fixture Overhead Press' }), entry('Fixture Chin-up', { swapTo: 'Fixture Dips' }), entry('Fixture Overhead Press', { include: 'swap' })],
      ...overrides,
    });
  const on = (overrides: Parameters<typeof block>[0], planned = ['Fixture Bench']) =>
    selectForDay(quality(overrides), planned, 0, undefined, resolveMuscles);

  it('reduces only the lifts that overlap', () => {
    const result = on({ overlap: 'reduce' });
    expect(result.overlap).toEqual({ lifts: ['Fixture Bench'], mode: 'reduce' });
    expect(result.items.map((item) => [item.lift, item.sets, item.reducedFrom])).toEqual([
      ['Fixture Dips', 2, 3],
      ['Fixture Chin-up', 3, undefined],
    ]);
  });

  it('skips only the lifts that overlap, each naming the planned lifts it shares muscles with', () => {
    const result = on({ overlap: 'skip' }, ['Fixture Bench', 'Fixture Squat']);
    expect(lifts(result.items)).toEqual(['Fixture Chin-up']);
    expect(result.skipped).toEqual([{ lift: 'Fixture Dips', reason: 'overlap', detail: 'Fixture Bench' }]);
    expect(result.overlap?.lifts).toEqual(['Fixture Bench']);
  });

  it('swaps only the lifts that overlap', () => {
    expect(lifts(on({ overlap: 'swap' }).items)).toEqual(['Fixture Overhead Press', 'Fixture Chin-up']);
  });

  it('has no overlap when no lift in today’s work shares a muscle', () => {
    expect(on({}, ['Fixture Squat']).overlap).toBeNull();
    // Rotated to Chin-up today, so the bench overlaps nothing.
    const rotated = selectForDay(quality({ selection: 'rotate' }), ['Fixture Bench'], 1, undefined, resolveMuscles);
    expect(lifts(rotated.items)).toEqual(['Fixture Chin-up']);
    expect(rotated.overlap).toBeNull();
  });
});
