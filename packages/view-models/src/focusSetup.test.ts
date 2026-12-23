import { defaultFocusPool, defaultPoolEntry } from '@lifting-logbook/core';
import type { FocusBlock, FocusPoolEntry } from '@lifting-logbook/types';
import { DEFAULT_FOCUS_TIMER } from '@lifting-logbook/types/values';
import {
  RENEW_WINDOW_DAYS,
  activeBlocks,
  focusWavePreview,
  focusRuleLines,
  anchoredPatch,
  autoRollSuccessor,
  currentWeek,
  isUsableStart,
  endsIn,
  followOnBlock,
  focusAddLengths,
  newFocusBlock,
  nextMacrocycleStart,
  nextMonthName,
  prefilledFocusBlock,
  renewalPrompts,
  reorderedIds,
  runLabel,
  shortDate,
  FOCUS_PROGRESSION_LABELS,
  FOCUS_PROGRESSION_SHAPES,
  FOCUS_STYLE_SHAPES,
  suggestDeload,
  suggestedArea,
  upNext,
  withPriorities,
  type FocusWeekWorkout,
} from './focusSetup';

const TODAY = '2026-10-26';

function block(overrides: Partial<FocusBlock> & Pick<FocusBlock, 'id'>): FocusBlock {
  return {
    series: overrides.id,
    area: 'Shoulders',
    period: 'monthly',
    align: 'calendar',
    start: '2026-10-01',
    selection: 'rules',
    overlap: 'reduce',
    deload: 'none',
    progression: 'double',
    priority: 1,
    timer: { ...DEFAULT_FOCUS_TIMER },
    onEnd: 'prompt',
    nextArea: null,
    pool: [defaultPoolEntry('Lateral Raise')],
    ...overrides,
  };
}

describe('focusRuleLines (#2606)', () => {
  const name = (stored: string) => (stored === 'bench-press' ? 'Bench Press' : stored);
  const lift = (overrides: Partial<FocusPoolEntry> & Pick<FocusPoolEntry, 'lift'>) => ({ ...defaultPoolEntry(overrides.lift), ...overrides });

  it('says which lift sits out on which days, and what is done instead', () => {
    const pool = [
      lift({ lift: 'Lateral Raise', include: 'rule', ruleLift: 'bench-press', ruleInstead: 'Face Pull' }),
      lift({ lift: 'Face Pull', include: 'swap' }),
      lift({ lift: 'Rear Delt Fly', include: 'rule', ruleLift: 'Overhead Press' }),
    ];
    expect(focusRuleLines(block({ id: 'a', pool }), name)).toEqual([
      'Lateral Raise sits out on Bench Press days (Face Pull instead)',
      'Rear Delt Fly sits out on Overhead Press days',
    ]);
  });

  it('names no substitute that is Off or gone from the pool, which the rule then skips', () => {
    const pool = [
      lift({ lift: 'Lateral Raise', include: 'rule', ruleLift: 'bench-press', ruleInstead: 'Face Pull' }),
      lift({ lift: 'Face Pull', include: 'off' }),
      lift({ lift: 'Rear Delt Fly', include: 'rule', ruleLift: 'bench-press', ruleInstead: 'Gone Raise' }),
    ];
    expect(focusRuleLines(block({ id: 'a', pool }), name)).toEqual([
      'Lateral Raise sits out on Bench Press days',
      'Rear Delt Fly sits out on Bench Press days',
    ]);
  });

  it('lists no rule that has no lift chosen, or that Include has turned off', () => {
    const pool = [
      lift({ lift: 'Lateral Raise', include: 'rule', ruleLift: '' }),
      lift({ lift: 'Face Pull', include: 'auto', ruleLift: 'bench-press' }),
    ];
    expect(focusRuleLines(block({ id: 'a', pool }), name)).toEqual([]);
  });
});

describe('activeBlocks', () => {
  it('keeps the active blocks, highest priority first', () => {
    const blocks = [
      block({ id: 'b', priority: 2 }),
      block({ id: 'ended', start: '2026-09-01', priority: 1 }),
      block({ id: 'queued', start: '2026-11-01', priority: 3 }),
      block({ id: 'a', priority: 1 }),
    ];
    expect(activeBlocks(blocks, TODAY).map((b) => b.id)).toEqual(['a', 'b']);
  });
});

describe('upNext', () => {
  it('lists queued blocks soonest first and marks the auto-roll successor', () => {
    const shoulders = block({ id: 'sh', series: 's1', period: 'quarterly', onEnd: 'autoroll', nextArea: 'Back' });
    const rolled = block({ id: 'roll', series: 's1', area: 'Back', start: '2027-01-01' });
    const queued = block({ id: 'q', series: 's2', area: 'Core', start: '2026-11-01' });
    const rows = upNext([shoulders, rolled, queued], TODAY);
    expect(rows.map((row) => row.block.id)).toEqual(['q', 'roll']);
    expect(rows[0]?.rolledFrom).toBeUndefined();
    expect(rows[1]?.rolledFrom?.id).toBe('sh');
  });

  it('does not call a same-area renewal an auto-roll into another area', () => {
    const shoulders = block({ id: 'sh', series: 's1', onEnd: 'autoroll', nextArea: 'Back' });
    const renewal = block({ id: 'renew', series: 's1', start: '2026-11-01' });
    expect(upNext([shoulders, renewal], TODAY)[0]?.rolledFrom).toBeUndefined();
  });

  it('does not call a renewal an auto-roll when its predecessor only prompts', () => {
    const biceps = block({ id: 'bi', series: 's2', area: 'Biceps' });
    const renewed = block({ id: 'next', series: 's2', area: 'Biceps', start: '2026-11-01' });
    expect(upNext([biceps, renewed], TODAY)[0]?.rolledFrom).toBeUndefined();
  });
});

describe('renewalPrompts', () => {
  const ending = block({ id: 'bi', area: 'Biceps' }); // October: 5 days left on Oct 26

  it('prompts for a block set to prompt that ends within 10 days', () => {
    expect(renewalPrompts([ending], TODAY, new Set()).map((b) => b.id)).toEqual(['bi']);
  });

  it(`waits until the block is within ${RENEW_WINDOW_DAYS} days of its end`, () => {
    // October ends on the 31st.
    const firstDay = `2026-10-${31 - RENEW_WINDOW_DAYS}`;
    expect(renewalPrompts([ending], `2026-10-${30 - RENEW_WINDOW_DAYS}`, new Set())).toEqual([]);
    expect(renewalPrompts([ending], firstDay, new Set())).toHaveLength(1);
  });

  it('skips auto-roll blocks, dismissed blocks, and series with something queued', () => {
    expect(renewalPrompts([{ ...ending, onEnd: 'autoroll', nextArea: 'Core' }], TODAY, new Set())).toEqual([]);
    expect(renewalPrompts([ending], TODAY, new Set(['bi']))).toEqual([]);
    const queued = block({ id: 'next', series: ending.series, start: '2026-11-01' });
    expect(renewalPrompts([ending, queued], TODAY, new Set())).toEqual([]);
  });

  it('never prompts for a macrocycle block, which ends with the program (#2672)', () => {
    const macro = { ...ending, period: 'macrocycle' as const, align: 'custom' as const, macrocycleStart: '2026-10-01', end: '2026-10-31' };
    expect(renewalPrompts([macro], TODAY, new Set())).toEqual([]);
    // The same dates as a custom month do prompt, so the period is what stops it.
    expect(renewalPrompts([{ ...macro, period: 'monthly' }], TODAY, new Set())).toHaveLength(1);
  });
});

describe('reorderedIds', () => {
  const a = block({ id: 'a', priority: 1 });
  const queued = block({ id: 'q', start: '2026-11-01', priority: 2 });
  const b = block({ id: 'b', priority: 3 });
  const ended = block({ id: 'old', start: '2026-09-01', priority: 4 });

  it('swaps a block with the next active one and keeps queued blocks in place', () => {
    expect(reorderedIds([a, queued, b, ended], TODAY, 'b', -1)).toEqual(['b', 'q', 'a']);
    expect(reorderedIds([a, queued, b, ended], TODAY, 'a', 1)).toEqual(['b', 'q', 'a']);
  });

  it('lists every block that has not ended and leaves ended ones out', () => {
    expect(reorderedIds([a, queued, b, ended], TODAY, 'a', 1)).not.toContain('old');
  });

  it('is null at either end', () => {
    expect(reorderedIds([a, b], TODAY, 'a', -1)).toBeNull();
    expect(reorderedIds([a, b], TODAY, 'b', 1)).toBeNull();
  });

  it('applies the new order as 1-based priorities', () => {
    const ids = ['b', 'q', 'a'];
    expect(withPriorities([a, queued, b, ended], ids).map((x) => [x.id, x.priority])).toEqual([
      ['a', 3],
      ['q', 2],
      ['b', 1],
      ['old', 4],
    ]);
  });
});

describe('anchoredPatch', () => {
  const quarterly = block({ id: 'q', period: 'quarterly', start: '2026-10-01' });

  it('keeps start when the block still covers today', () => {
    expect(anchoredPatch(quarterly, { period: 'monthly' }, '2026-10-26')).toEqual({ period: 'monthly' });
  });

  it('restarts a calendar block in this month when the change would end it', () => {
    // Monthly from Oct 1 would be October only, already over on Nov 15.
    expect(anchoredPatch(quarterly, { period: 'monthly' }, '2026-11-15')).toEqual({
      period: 'monthly',
      start: '2026-11-01',
    });
  });

  it('restarts a custom block today when the change would end it', () => {
    expect(anchoredPatch(quarterly, { align: 'custom', period: 'monthly' }, '2026-11-15')).toEqual({
      align: 'custom',
      period: 'monthly',
      start: '2026-11-15',
    });
  });

  it('leaves an explicit start and other fields alone', () => {
    expect(anchoredPatch(quarterly, { start: '2026-12-01' }, '2026-11-15')).toEqual({ start: '2026-12-01' });
    expect(anchoredPatch(quarterly, { overlap: 'skip' }, '2026-11-15')).toEqual({ overlap: 'skip' });
  });
});

describe('autoRollSuccessor', () => {
  it("is the queued block the API rolled the block into, if any", () => {
    const shoulders = block({ id: 'sh', series: 's1', onEnd: 'autoroll', nextArea: 'Back' });
    const back = block({ id: 'back', series: 's1', area: 'Back', start: '2026-11-01' });
    expect(autoRollSuccessor([shoulders, back], shoulders, TODAY)?.id).toBe('back');
    expect(autoRollSuccessor([shoulders], shoulders, TODAY)).toBeUndefined();
  });
});

describe('isUsableStart', () => {
  const custom = block({ id: 'c', align: 'custom', start: '2026-10-12' });

  it('accepts a real date the block can run from', () => {
    expect(isUsableStart(custom, '2026-10-20', TODAY)).toBe(true);
    expect(isUsableStart(custom, '2026-12-01', TODAY)).toBe(true);
  });

  it('rejects the partial years a date input reports while typing', () => {
    expect(isUsableStart(custom, '0002-10-26', TODAY)).toBe(false);
    expect(isUsableStart(custom, '0202-10-26', TODAY)).toBe(false);
  });

  it('rejects a start after a macrocycle block’s end (#2672)', () => {
    const macro = block({ id: 'm', period: 'macrocycle', align: 'custom', start: '2026-10-12', macrocycleStart: '2026-10-12', end: '2026-12-25' });
    expect(isUsableStart(macro, '2026-12-25', TODAY)).toBe(true);
    expect(isUsableStart(macro, '2026-12-26', TODAY)).toBe(false);
  });

  it('rejects a date that would end the block, and a non-date', () => {
    expect(isUsableStart(custom, '2026-08-01', TODAY)).toBe(false);
    expect(isUsableStart(custom, '2026-02-30', TODAY)).toBe(false);
  });
});

describe('suggestedArea', () => {
  it('is the first area with no active block', () => {
    expect(suggestedArea([block({ id: 'a' }), block({ id: 'b', area: 'Biceps' })], TODAY)).toBe('Triceps');
  });
});

describe('focusAddLengths (#2814)', () => {
  const macrocycle = { start: '2026-09-14', lastWorkout: '2026-12-04' };

  it('offers a month from today, the end of the quarter and the end of the macrocycle, naming each end', () => {
    expect(focusAddLengths(TODAY, macrocycle)).toEqual([
      { key: 'month', label: 'A month, to Wed, Nov 25', dates: { period: 'monthly', align: 'custom', start: TODAY } },
      { key: 'quarter', label: 'To the end of the quarter, Thu, Dec 31', dates: { period: 'quarterly', align: 'calendar', start: TODAY } },
      {
        key: 'macrocycle',
        label: 'To the end of this macrocycle, Fri, Dec 4',
        dates: { period: 'macrocycle', align: 'custom', start: TODAY, macrocycleStart: '2026-09-14', end: '2026-12-04' },
      },
    ]);
  });

  it('leaves the macrocycle out with none, or none with a workout after today', () => {
    expect(focusAddLengths(TODAY, null).map((length) => length.key)).toEqual(['month', 'quarter']);
    expect(focusAddLengths(TODAY, { ...macrocycle, lastWorkout: TODAY }).map((length) => length.key)).toEqual(['month', 'quarter']);
  });

  it('runs a month added on the 31st to the last day of a shorter month', () => {
    expect(focusAddLengths('2027-01-31', null)[0].label).toBe('A month, to Sun, Feb 28');
  });
});

describe('newFocusBlock', () => {
  it("runs a month from today with the area's default pool", () => {
    expect(newFocusBlock('Calves', TODAY)).toEqual({
      area: 'Calves',
      period: 'monthly',
      align: 'custom',
      start: TODAY,
      selection: 'rules',
      overlap: 'reduce',
      progression: 'double',
      timer: DEFAULT_FOCUS_TIMER,
      onEnd: 'prompt',
      nextArea: null,
      pool: defaultFocusPool('Calves'),
    });
  });
});

describe('prefilledFocusBlock (#2276)', () => {
  it('is a new block for the area with its default pool, custom-aligned from the start given', () => {
    expect(prefilledFocusBlock('Quads', '2026-11-03', TODAY)).toEqual({
      ...newFocusBlock('Quads', TODAY),
      align: 'custom',
      start: '2026-11-03',
      pool: defaultFocusPool('Quads'),
    });
  });
});

describe('nextMacrocycleStart (#2276)', () => {
  const w = (workoutNum: number, date: string): FocusWeekWorkout => ({ workoutNum, week: 1, date, done: false });

  it('is the day after the latest scheduled workout, in any order, across a month end', () => {
    expect(nextMacrocycleStart([w(2, '2026-10-31'), w(1, '2026-10-28')], TODAY)).toBe('2026-11-01');
  });

  it('is null with no workouts, or when that day is not after today', () => {
    expect(nextMacrocycleStart([], TODAY)).toBeNull();
    expect(nextMacrocycleStart([w(1, '2026-10-25')], TODAY)).toBeNull();
    expect(nextMacrocycleStart([w(1, '2026-10-26')], TODAY)).toBe('2026-10-27');
  });
});

describe('followOnBlock', () => {
  const shoulders = block({
    id: 'sh',
    series: 's1',
    period: 'quarterly',
    pool: [{ ...defaultPoolEntry('Face Pull'), sets: 4 }],
  });

  it('keeps the deload choice (#2234)', () => {
    expect(followOnBlock({ ...shoulders, deload: 'skip' }, 'Core').deload).toBe('skip');
  });

  it('renews in the same series the day after the block ends, keeping the pool', () => {
    const next = followOnBlock(shoulders, 'Shoulders');
    expect(next).toMatchObject({ series: 's1', area: 'Shoulders', start: '2027-01-01', period: 'quarterly' });
    expect(next.pool).toEqual(shoulders.pool);
    expect(next.pool[0]).not.toBe(shoulders.pool[0]);
  });

  it("gives a different area that area's default pool", () => {
    expect(followOnBlock(shoulders, 'Core').pool).toEqual(defaultFocusPool('Core'));
  });

  it('follows a macrocycle block with a month from the day after its end (#2672)', () => {
    const macro = { ...shoulders, period: 'macrocycle' as const, align: 'custom' as const, start: '2026-10-05', macrocycleStart: '2026-10-05', end: '2026-12-25' };
    const next = followOnBlock(macro, 'Shoulders');
    expect(next).toMatchObject({ period: 'monthly', align: 'custom', start: '2026-12-26' });
    expect(next).not.toHaveProperty('end');
    expect(next).not.toHaveProperty('macrocycleStart');
  });

  it('follows with a strength quality on its own selection and progression, and renews it as it is (#2306)', () => {
    const grip = followOnBlock(shoulders, 'Grip');
    expect(grip).toMatchObject({ area: 'Grip', selection: 'rotate', progression: 'manual', pool: defaultFocusPool('Grip') });
    const edited = block({ id: 'g', area: 'Grip', selection: 'fixed', progression: 'rpe' });
    expect(followOnBlock(edited, 'Grip')).toMatchObject({ selection: 'fixed', progression: 'rpe', pool: edited.pool });
  });
});

// #2289: a new pool is picked from the lifts the lifter's equipment can do; a kept pool isn't touched.
describe('a new block for the equipment the lifter has', () => {
  const owned = ['barbell', 'rack', 'pull-up-bar'] as const;

  it('starts a new block from it', () => {
    expect(newFocusBlock('Chest', TODAY, owned).pool).toEqual(defaultFocusPool('Chest', owned));
    expect(newFocusBlock('Chest', TODAY, owned).pool).not.toEqual(defaultFocusPool('Chest'));
    expect(newFocusBlock('Chest', TODAY).pool).toEqual(defaultFocusPool('Chest'));
  });

  it('starts a prefilled block from it', () => {
    expect(prefilledFocusBlock('Back', '2026-11-03', TODAY, owned).pool).toEqual(defaultFocusPool('Back', owned));
  });

  it('starts a renewal into another area from it, and keeps the pool of one into the same area', () => {
    const shoulders = block({ id: 'b1', area: 'Shoulders' });
    expect(followOnBlock(shoulders, 'Chest', owned).pool).toEqual(defaultFocusPool('Chest', owned));
    expect(followOnBlock(shoulders, 'Shoulders', owned).pool).toEqual(shoulders.pool);
  });
});

describe('suggestDeload (#2234)', () => {
  const lift = (name: string, lastReps?: number[], overrides: Partial<FocusBlock['pool'][number]> = {}) => ({
    ...defaultPoolEntry(name),
    repsLow: 10,
    repsHigh: 12,
    ...(lastReps ? { lastReps } : {}),
    ...overrides,
  });

  it('suggests Skip, naming the lift, when a last session fell below the rep range', () => {
    const suggestion = suggestDeload({ pool: [lift('Face Pull', [12, 12, 12]), lift('Lateral Raise', [11, 10, 8])] });
    expect(suggestion.choice).toBe('skip');
    expect(suggestion.reason).toBe(
      'Last session, Lateral Raise fell short of 10 reps (11, 10, 8). A week without focus work gives it time to recover.',
    );
  });

  // Review of #2572: a 10x10's last sets fall short by design.
  it('leaves a lift running a program style out of the fatigue test', () => {
    const gvt = lift('Lateral Raise', [10, 10, 9, 8, 8, 7, 7, 6, 6, 6], { style: 'ten_by_ten', repsLow: 10, repsHigh: 10 });
    expect(suggestDeload({ pool: [gvt] })).toMatchObject({ choice: 'reduce', reason: expect.stringMatching(/^No focus session recorded yet/) });
  });

  it('describes each style from its program row', () => {
    expect(FOCUS_STYLE_SHAPES).toEqual({
      reverse_pyramid:
        '3 sets of 6: the top set first and all-out, at the training max, then each set about 10% lighter, rounded to your plates',
      ten_by_ten: '10 sets of 10, every set at 67% of the training max',
      wave_531:
        '4 weeks of 3 sets, heaviest last: sets of 5 up to 85%, sets of 3 up to 90%, then 5, 3 and 1 reps up to 95% of the ' +
        'training max, the last set all-out; then a deload week, sets of 5 up to 60%; each set rounded to your plates. The max rises by the lift’s raise per wave ' +
        'after week 3 of each wave',
    });
  });

  it('suggests Reduce when every recorded lift reached its rep range', () => {
    const suggestion = suggestDeload({ pool: [lift('Face Pull', [10, 10, 10]), lift('Lateral Raise')] });
    expect(suggestion.choice).toBe('reduce');
    expect(suggestion.reason).toMatch(/^Every recorded lift reached its rep range last session\. Coaches cut/);
  });

  it('suggests Reduce, saying so, when no session is recorded', () => {
    const suggestion = suggestDeload({ pool: [lift('Face Pull'), lift('Lateral Raise', [])] });
    expect(suggestion.choice).toBe('reduce');
    expect(suggestion.reason).toMatch(/^No focus session recorded yet to judge from\./);
  });

  it('ignores a lift that is off', () => {
    expect(suggestDeload({ pool: [lift('Face Pull', [4], { include: 'off' })] }).choice).toBe('reduce');
  });

  it('never suggests No change', () => {
    const pools = [[], [lift('Face Pull', [12, 12])], [lift('Face Pull', [1])]];
    expect(pools.map((pool) => suggestDeload({ pool }).choice)).not.toContain('none');
  });
});

describe('currentWeek', () => {
  const workouts: FocusWeekWorkout[] = [
    { workoutNum: 1, week: 1, date: '2026-10-19', done: true },
    { workoutNum: 2, week: 1, date: '2026-10-21', done: true },
    { workoutNum: 3, week: 2, date: '2026-10-26', done: false },
    { workoutNum: 4, week: 2, date: '2026-10-28', done: false },
  ];

  it('is the week of the next workout not yet done', () => {
    expect(currentWeek(workouts, TODAY).map((w) => w.workoutNum)).toEqual([3, 4]);
  });

  it('is the last week once every workout is behind', () => {
    expect(currentWeek(workouts, '2026-12-01').map((w) => w.workoutNum)).toEqual([3, 4]);
  });

  it('is empty without workouts', () => {
    expect(currentWeek([], TODAY)).toEqual([]);
  });
});

describe('labels', () => {
  it('formats dates, runs, months and countdowns', () => {
    expect(shortDate('2026-10-26')).toBe('Mon, Oct 26');
    expect(runLabel('2026-10-01', '2026-12-31')).toBe('Oct 1 – Dec 31, 2026');
    expect(nextMonthName(block({ id: 'a' }))).toBe('November');
    expect(endsIn(0)).toBe('today');
    expect(endsIn(1)).toBe('in 1 day');
    expect(endsIn(6)).toBe('in 6 days');
  });
});

describe('FOCUS_PROGRESSION_SHAPES (#2582)', () => {
  it('says what each block progression does, for every progression', () => {
    for (const progression of Object.keys(FOCUS_PROGRESSION_LABELS) as (keyof typeof FOCUS_PROGRESSION_LABELS)[]) {
      expect(FOCUS_PROGRESSION_SHAPES[progression]).toMatch(/^The sets/);
    }
    expect(FOCUS_PROGRESSION_SHAPES.double).toContain('once every set reaches the top of the range');
  });
});

describe('focusWavePreview (#2582)', () => {
  const TODAY = '2026-10-14';
  const wave = { ...defaultPoolEntry('Lateral Raise'), style: 'wave_531' as const, trainingMax: 200 };

  it("lists each week's sets from the training max, as 5/3/1 plans them", () => {
    expect(focusWavePreview(wave, 5, 'lbs', TODAY).weeks).toEqual([
      'Week 1: 5 reps @ 130 lbs, 5 reps @ 150 lbs, 5 reps @ 170 lbs, last set all-out',
      'Week 2: 3 reps @ 140 lbs, 3 reps @ 160 lbs, 3 reps @ 180 lbs, last set all-out',
      'Week 3: 5 reps @ 150 lbs, 3 reps @ 170 lbs, 1 rep @ 190 lbs, last set all-out',
      'Week 4, deload: 5 reps @ 80 lbs, 5 reps @ 100 lbs, 5 reps @ 120 lbs',
    ]);
  });

  it('says what the max rises by, and to what, in the unit shown', () => {
    expect(focusWavePreview(wave, 5, 'lbs', TODAY).raise).toBe(
      'Once week 3 is logged, the max rises by 5 lbs, to 205 lbs, for the next wave.',
    );
    expect(focusWavePreview({ ...wave, trainingMax: 40, waveRaise: 2.5 }, 2.5, 'lbs', TODAY).raise).toBe(
      'Once week 3 is logged, the max rises by 2.5 lbs, to 42.5 lbs, for the next wave.',
    );
  });

  // The review of #2582: once week 3 is logged, the stored max already holds the next wave's
  // raise, and the rest of this wave still plans from the max before it, as the workout does.
  describe('after week 3 of the wave is logged, raising the stored max to 205', () => {
    const raised = { ...wave, trainingMax: 205, waveStart: '2026-10-05', lastDate: '2026-10-21', lastReps: [5, 3, 1] };

    it('plans the rest of this wave from the max before the raise, and says it is in', () => {
      const preview = focusWavePreview(raised, 5, 'lbs', '2026-10-28');
      expect(preview.weeks).toEqual(focusWavePreview(wave, 5, 'lbs', TODAY).weeks);
      expect(preview.raise).toBe('Week 3 is logged, so the max rises by 5 lbs, to 205 lbs, for the next wave.');
    });

    it('plans the next wave from the raised max', () => {
      const preview = focusWavePreview(raised, 5, 'lbs', '2026-11-02');
      expect(preview.weeks[0]).toBe('Week 1: 5 reps @ 135 lbs, 5 reps @ 155 lbs, 5 reps @ 175 lbs, last set all-out');
      expect(preview.raise).toBe('Once week 3 is logged, the max rises by 5 lbs, to 210 lbs, for the next wave.');
    });
  });
});
