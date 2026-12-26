import {
  STANDARD_DURATIONS,
  applyClassifications,
  buildTimerQueue,
  comparePhaseKeys,
  currentSetOf,
  doneThroughIndex,
  flattenSets,
  phaseKey,
  queueSummary,
  reanchorIndex,
  setProgress,
  snapshotClassifications,
} from '@src/core';
import type { TimerLiftPlan, TimerPhase, TimerSettings } from '@src/core';
import { pick as at, settingsWithoutLiftChange } from '../../support/timerFixtures';

/**
 * A stored classification (what `snapshotClassifications`/`applyClassifications`
 * traffic in), spelled without importing `LiftClassification` directly — it is
 * not re-exported from `@src/core` (only ever `import type`-ed within the
 * package, never re-exported), so every consumer here derives it from
 * `TimerLiftPlan['classification']` instead.
 */
type StoredClassification = Exclude<TimerLiftPlan['classification'], undefined> | null;

function plan(): TimerLiftPlan[] {
  return [
    {
      lift: 'Bench Press',
      tm: 'TM: 285 lbs',
      sets: [
        { type: 'warmup', setLabel: 'Warm-up 1', spec: '5 × 135 lbs' },
        { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
        { type: 'work', setLabel: 'Set 2', spec: '3 × 230 lbs' },
      ],
    },
    {
      lift: 'Barbell Rows',
      sets: [{ type: 'work', setLabel: 'Set 1', spec: '5 × 185 lbs' }],
    },
  ];
}

function settings(overrides: Partial<TimerSettings> = {}): TimerSettings {
  return { ...settingsWithoutLiftChange(), ...overrides };
}

describe('buildTimerQueue — accessory durations', () => {
  /**
   * One compound lift and one accessory lift.
   *
   * Two working sets each, deliberately: `buildTimerQueue` drops the *trailing*
   * rest, so a one-set-per-lift plan would leave the final lift with no rest
   * phase to assert on at all.
   */
  function mixedPlan(): TimerLiftPlan[] {
    return [
      {
        lift: 'Bench Press',
        classification: 'compound',
        sets: [
          { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
          { type: 'work', setLabel: 'Set 2', spec: '3 × 230 lbs' },
        ],
      },
      {
        lift: 'Cable Curls',
        classification: 'accessory',
        sets: [
          { type: 'work', setLabel: 'Set 1', spec: '10 × 40 lbs' },
          { type: 'work', setLabel: 'Set 2', spec: '10 × 40 lbs' },
        ],
      },
    ];
  }

  function restAfter(queue: readonly TimerPhase[], lift: string): number {
    const rest = queue.find((phase) => phase.kind === 'rest' && phase.lift === lift);
    if (!rest) throw new Error(`no rest phase found for ${lift}`);
    return rest.dur;
  }

  it('shortens the accessory lift and leaves the compound one alone, in one queue', () => {
    // Both lifts, one queue, one settings object. Asserting on an
    // accessory-only plan would pass equally well against a rung that fires for
    // every lift; asserting on a compound-only plan would pass against a rung
    // that never fires at all. The contrast is what has to hold.
    const queue = buildTimerQueue(mixedPlan(), settings());

    expect(restAfter(queue, 'Cable Curls')).toBe(90);
    expect(restAfter(queue, 'Bench Press')).toBe(240);

    const curlSet = queue.find((p) => p.kind === 'set' && p.lift === 'Cable Curls');
    const benchSet = queue.find((p) => p.kind === 'set' && p.lift === 'Bench Press');
    expect(curlSet?.dur).toBe(45);
    expect(benchSet?.dur).toBe(60);
  });

  it('reverts both lifts to the preset when the accessory toggle is off', () => {
    const s = settingsWithoutLiftChange();
    s.context.accessoryOn = false;

    const queue = buildTimerQueue(mixedPlan(), s);

    expect(restAfter(queue, 'Cable Curls')).toBe(240);
    expect(restAfter(queue, 'Bench Press')).toBe(240);
  });

  it('carries the classification through flattenSets', () => {
    // The flatten is where the lift object stops being available. If it drops
    // `classification`, buildTimerQueue silently resolves every lift as
    // unclassified — a failure with no type error and no visible symptom beyond
    // durations that look plausible.
    // One entry per set, so two per lift.
    const flat = flattenSets(mixedPlan(), false);

    expect(flat.map((entry) => entry.classification)).toEqual([
      'compound',
      'compound',
      'accessory',
      'accessory',
    ]);
  });

  it('leaves an unclassified lift on the preset', () => {
    const queue = buildTimerQueue(
      [
        {
          lift: 'Zercher Good Morning',
          sets: [
            { type: 'work', setLabel: 'Set 1', spec: '8 × 95 lbs' },
            { type: 'work', setLabel: 'Set 2', spec: '8 × 95 lbs' },
          ],
        },
      ],
      settings(),
    );

    expect(restAfter(queue, 'Zercher Good Morning')).toBe(240);
  });
});

describe('buildTimerQueue — durations a lift carries (#1060)', () => {
  /** A focus lift with its focus block's timer, after a planned compound lift. */
  function focusPlan(): TimerLiftPlan[] {
    return [
      {
        lift: 'Bench Press',
        classification: 'compound',
        sets: [
          { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
          { type: 'work', setLabel: 'Set 2', spec: '3 × 230 lbs' },
        ],
      },
      {
        lift: 'Lateral Raise',
        classification: 'accessory',
        durations: { prep: 10, workSet: 45, restWork: 60 },
        sets: [
          { type: 'work', setLabel: 'Set 1', spec: '12 reps @ 25 lbs' },
          { type: 'work', setLabel: 'Set 2', spec: '12 reps @ 25 lbs' },
        ],
      },
    ];
  }

  function phasesOf(queue: readonly TimerPhase[], lift: string): [string, number][] {
    return queue.filter((phase) => phase.lift === lift).map((phase) => [phase.kind, phase.dur]);
  }

  it('times the lift with its own durations and leaves the planned lift on the settings chain', () => {
    const queue = buildTimerQueue(focusPlan(), settings());

    // Not the accessory context's 45 s set / 90 s rest: the lift's own durations win.
    expect(phasesOf(queue, 'Lateral Raise')).toEqual([
      ['prep', 10],
      ['set', 45],
      ['rest', 60],
      ['prep', 10],
      ['set', 45],
    ]);
    expect(phasesOf(queue, 'Bench Press')).toEqual([
      ['prep', STANDARD_DURATIONS.prep],
      ['set', STANDARD_DURATIONS.workSet],
      ['rest', STANDARD_DURATIONS.restWork],
      ['prep', STANDARD_DURATIONS.prep],
      ['set', STANDARD_DURATIONS.workSet],
      ['rest', STANDARD_DURATIONS.restWork],
    ]);
  });

  it('outranks a per-lift override and the deload context', () => {
    const s = settingsWithoutLiftChange();
    s.overrides['Lateral Raise'] = { restWork: 300 };
    s.context.deloadOn = true;
    s.context.deload = { workSet: 20, prep: 0 };

    const queue = buildTimerQueue(focusPlan(), s);

    expect(phasesOf(queue, 'Lateral Raise').slice(0, 3)).toEqual([
      ['prep', 10],
      ['set', 45],
      ['rest', 60],
    ]);
  });

  it('falls through to the settings chain for a field the lift does not carry', () => {
    const [bench, raise] = focusPlan();
    if (!bench || !raise) throw new Error('fixture changed');
    const queue = buildTimerQueue([bench, { ...raise, durations: { workSet: 45 } }], settings());

    // Prep and rest come from the chain: the accessory context's rest, the preset's prep.
    expect(phasesOf(queue, 'Lateral Raise').slice(0, 3)).toEqual([
      ['prep', STANDARD_DURATIONS.prep],
      ['set', 45],
      ['rest', 90],
    ]);
  });

  it('carries the durations through flattenSets', () => {
    expect(flattenSets(focusPlan(), false).map((entry) => entry.durations)).toEqual([
      undefined,
      undefined,
      { prep: 10, workSet: 45, restWork: 60 },
      { prep: 10, workSet: 45, restWork: 60 },
    ]);
  });
});

describe('buildTimerQueue — intervals (#1556)', () => {
  /** A timed complex with a warm-up and three rounds, then a planned lift. */
  function intervalPlan(): TimerLiftPlan[] {
    return [
      {
        lift: 'Bear',
        intervals: true,
        durations: { prep: 0, workSet: 60, restWork: 30 },
        sets: [
          { type: 'warmup', setLabel: 'Warm-up 1', spec: '5 × 45 lbs' },
          { type: 'work', setLabel: 'Round 1', spec: '1 × 65 lbs' },
          { type: 'work', setLabel: 'Round 2', spec: '1 × 65 lbs' },
          { type: 'work', setLabel: 'Round 3', spec: '1 × 65 lbs' },
        ],
      },
      {
        lift: 'Bench Press',
        sets: [
          { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
          { type: 'work', setLabel: 'Set 2', spec: '3 × 230 lbs' },
        ],
      },
    ];
  }

  function restsOf(queue: readonly TimerPhase[]): [string, string, boolean][] {
    return queue
      .filter((phase) => phase.kind === 'rest')
      .map((phase) => [phase.lift, phase.set.setLabel, phase.autoAdvance === true]);
  }

  it('marks only the rests between rounds to move on by themselves', () => {
    expect(restsOf(buildTimerQueue(intervalPlan(), settings()))).toEqual([
      ['Bear', 'Warm-up 1', false],
      ['Bear', 'Round 1', true],
      ['Bear', 'Round 2', true],
      // Leads into the bench press, so it counts up like any other rest.
      ['Bear', 'Round 3', false],
      ['Bench Press', 'Set 1', false],
    ]);
  });

  it('marks no rest of a lift that is not done as intervals', () => {
    expect(buildTimerQueue(plan(), settings()).some((phase) => phase.autoAdvance)).toBe(false);
  });
});

// A work/rest timing (#2150): the web gives each member its own durations and `intervals`, as a
// timed complex has, so the queue runs work then rest for each round on the program's clock.
describe('buildTimerQueue — a work/rest timing (#2150)', () => {
  const workRest = { prep: 0, workSet: 20, restWork: 10 };
  const rounds = (n: number, spec: string) =>
    Array.from({ length: n }, (_, k) => ({ type: 'work' as const, setLabel: `Round ${k + 1}`, spec }));
  /** The lifter's own presets, which a work/rest lift must not use: a long prep, work and rest. */
  const own = (): TimerSettings => {
    const base = settings();
    const active = base.presets[base.preset];
    if (!active) throw new Error('no preset');
    return { ...base, presets: { ...base.presets, [base.preset]: { ...active, prep: 15, workSet: 45, restWork: 120 } } };
  };
  const phasesOf = (queue: readonly TimerPhase[]) =>
    queue.map((p) => [p.kind, p.lift, p.set.setLabel, p.dur, p.autoAdvance === true]);

  it('runs one lift as rounds of work then rest on its own clock, ignoring the lifter’s prep and rest', () => {
    const queue = buildTimerQueue(
      [
        { lift: 'Thruster', group: 'A', intervals: true, workRest: true, durations: workRest, sets: rounds(3, '10 × 65 lbs') },
        { lift: 'Bench Press', sets: [{ type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' }] },
      ],
      own(),
    );
    expect(phasesOf(queue)).toEqual([
      ['set', 'Thruster', 'Round 1', 20, false],
      ['rest', 'Thruster', 'Round 1', 10, true],
      ['set', 'Thruster', 'Round 2', 20, false],
      ['rest', 'Thruster', 'Round 2', 10, true],
      ['set', 'Thruster', 'Round 3', 20, false],
      // Leads into the bench press, which keeps the lifter's prep and work.
      ['rest', 'Thruster', 'Round 3', 10, false],
      ['prep', 'Bench Press', 'Set 1', 15, false],
      ['set', 'Bench Press', 'Set 1', 45, false],
    ]);
  });

  it('rests after every member’s work in a group, and moves on by itself until the last round', () => {
    const queue = buildTimerQueue(
      [
        { lift: 'Thruster', group: 'A', intervals: true, workRest: true, durations: workRest, sets: rounds(2, '10 × 65 lbs') },
        { lift: 'Burpee', group: 'A', intervals: true, workRest: true, durations: workRest, sets: rounds(2, '10 × 0 lbs') },
      ],
      own(),
    );
    expect(phasesOf(queue)).toEqual([
      ['set', 'Thruster', 'Round 1', 20, false],
      ['rest', 'Thruster', 'Round 1', 10, true],
      ['set', 'Burpee', 'Round 1', 20, false],
      ['rest', 'Burpee', 'Round 1', 10, true],
      ['set', 'Thruster', 'Round 2', 20, false],
      ['rest', 'Thruster', 'Round 2', 10, true],
      ['set', 'Burpee', 'Round 2', 20, false],
    ]);
  });

  it('leaves a timed complex in an untimed group as it was: the gap between lifts, and a rest that counts', () => {
    const gapped = own();
    const queue = buildTimerQueue(
      [
        { lift: 'Complex', group: 'A', intervals: true, durations: workRest, sets: rounds(2, '1 × 95 lbs') },
        { lift: 'Burpee', group: 'A', sets: rounds(2, '10 × 0 lbs') },
      ],
      { ...gapped, behavior: { ...gapped.behavior, groupGap: 30 } },
    );
    expect(phasesOf(queue).slice(0, 4)).toEqual([
      ['set', 'Complex', 'Round 1', 20, false],
      ['rest', 'Complex', 'Round 1', 30, true],
      ['prep', 'Burpee', 'Round 1', 15, false],
      ['set', 'Burpee', 'Round 1', 45, false],
    ]);
    expect(queue.filter((p) => p.kind === 'rest' && p.label === 'Between lifts')).toHaveLength(2);
  });
});

describe('buildTimerQueue — staged sets (#1741)', () => {
  /** Bench Press whose last set is staged as `setStyle`, then a set of rows. */
  function stagedPlan(setStyle: 'drop' | 'rest_pause', stages: TimerLiftPlan['sets'][number]['stages']): TimerLiftPlan[] {
    return [
      {
        lift: 'Bench Press',
        sets: [
          { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
          { type: 'work', setLabel: 'Set 2', spec: '8 × 185 lbs', setStyle, stages },
        ],
      },
      { lift: 'Barbell Rows', sets: [{ type: 'work', setLabel: 'Set 1', spec: '5 × 185 lbs' }] },
    ];
  }

  function phasesOf(queue: readonly TimerPhase[]): [string, string, number, boolean][] {
    return queue.map((p) => [p.kind, p.set.setLabel, p.dur, p.autoAdvance === true]);
  }

  it("queues a rest-pause set's mini-sets as sets after their stage rest, which moves on by itself", () => {
    const queue = buildTimerQueue(
      stagedPlan('rest_pause', [{ spec: '3 × 185 lbs', restSeconds: 20 }, { spec: '2 × 185 lbs' }]),
      settings(),
    );
    const { prep, workSet, restWork } = STANDARD_DURATIONS;
    expect(phasesOf(queue)).toEqual([
      ['prep', 'Set 1', prep, false],
      ['set', 'Set 1', workSet, false],
      ['rest', 'Set 1', restWork, false],
      ['prep', 'Set 2', prep, false],
      ['set', 'Set 2', workSet, false],
      // The plan's stage rest, not the preset's, with the default for a stage that names none.
      ['rest', 'Set 2', 20, true],
      ['set', 'Set 2, rest-pause 1', workSet, false],
      ['rest', 'Set 2', 15, true],
      ['set', 'Set 2, rest-pause 2', workSet, false],
      // The set's own rest, into the next lift, counts up as any other.
      ['rest', 'Set 2', restWork, false],
      ['prep', 'Set 1', prep, false],
      ['set', 'Set 1', workSet, false],
    ]);
    expect(at(queue, 6).set.spec).toBe('3 × 185 lbs');
    // "Up next" from a stage rest names the mini-set it leads to.
    expect(at(queue, 5).next).toEqual({
      lift: 'Bench Press',
      setLabel: 'Set 2, rest-pause 1',
      spec: '3 × 185 lbs',
      setIndex: 1,
      liftIndex: 0,
    });
  });

  it("keeps a drop set's drops inside its one set phase", () => {
    const staged = buildTimerQueue(stagedPlan('drop', [{ spec: '6 × 145 lbs' }, { spec: '8 × 115 lbs' }]), settings());
    const plain = buildTimerQueue(stagedPlan('drop', undefined), settings());
    expect(phasesOf(staged)).toEqual(phasesOf(plain));
    expect(staged.some((p) => p.stage !== undefined)).toBe(false);
  });

  it('counts a rest-pause set once in the summary and progress, and keeps its phases in key order', () => {
    const queue = buildTimerQueue(stagedPlan('rest_pause', [{ spec: '3 × 185 lbs', restSeconds: 15 }]), settings());
    expect(queueSummary(queue).sets).toBe(3);
    const mini = queue.findIndex((p) => p.stage === 1 && p.kind === 'set');
    expect(setProgress(queue, mini)).toEqual({ current: 2, total: 3 });
    const keys = queue.map(phaseKey);
    expect(new Set(keys.map((k) => JSON.stringify(k))).size).toBe(keys.length);
    for (let i = 1; i < keys.length; i++) expect(comparePhaseKeys(at(keys, i - 1), at(keys, i))).toBeLessThan(0);
    // A run anchored on the mini-set resumes on it.
    expect(reanchorIndex(queue, at(keys, mini))).toEqual({ index: mini, exact: true });
  });

  // A set row reads as done from its own rest, not from a stage rest it goes on after.
  it("counts a rest-pause set done only at its own rest, not at its stage rests", () => {
    const queue = buildTimerQueue(
      stagedPlan('rest_pause', [{ spec: '3 × 185 lbs', restSeconds: 20 }, { spec: '2 × 185 lbs' }]),
      settings(),
    );
    // Set 2 of Bench Press is the second set in the flat order: index 1.
    const ofSet2 = queue.filter((p) => p.setIndex === 1);
    expect(ofSet2.map((p) => [p.kind, p.stageRest === true, doneThroughIndex(p)])).toEqual([
      ['prep', false, 0],
      ['set', false, 0],
      ['rest', true, 0],
      ['set', false, 0],
      ['rest', true, 0],
      ['set', false, 0],
      ['rest', false, 1],
    ]);
    expect(doneThroughIndex(null)).toBe(-1);
  });

  // During a set's rest the current set is the one the rest leads to; a stage rest keeps its set (#1921).
  it('marks the set a rest leads to as current, and keeps a stage rest on its own set', () => {
    const queue = buildTimerQueue(
      stagedPlan('rest_pause', [{ spec: '3 × 185 lbs', restSeconds: 20 }]),
      settings(),
    );
    const ofSet2 = queue.filter((p) => p.setIndex === 1);
    expect(ofSet2.map((p) => [p.kind, p.stageRest === true, currentSetOf(p)?.setIndex])).toEqual([
      ['prep', false, 1],
      ['set', false, 1],
      ['rest', true, 1],
      ['set', false, 1],
      ['rest', false, 2],
    ]);
    expect(currentSetOf(null)).toBeNull();
  });
});

describe('currentSetOf', () => {
  it("names the next lift's set after a lift's last rest, and nothing after the last set", () => {
    const queue = buildTimerQueue(plan(), settings());
    const restBeforeRows = queue.findIndex((p) => p.kind === 'rest' && p.next?.lift === 'Barbell Rows');
    expect(currentSetOf(at(queue, restBeforeRows))).toEqual({ setIndex: 3, liftIndex: 1 });
    // The queue ends on the last set, with no rest after it.
    expect(currentSetOf(at(queue, queue.length - 1))).toEqual({ setIndex: 3, liftIndex: 1 });
  });
});

describe('buildTimerQueue', () => {
  it('expands each set to prep -> set -> rest in performance order', () => {
    const queue = buildTimerQueue(plan(), settings());

    // 4 sets x 3 phases, minus the trailing rest.
    expect(queue).toHaveLength(11);
    expect(queue.slice(0, 3).map((p) => p.kind)).toEqual(['prep', 'set', 'rest']);
    expect(at(queue, 0).lift).toBe('Bench Press');
    expect(at(queue, 1).label).toBe('Warm-up set');
    expect(at(queue, 4).label).toBe('Working set');
  });

  it('drops the trailing rest so a session ends on a set', () => {
    const queue = buildTimerQueue(plan(), settings());
    expect(at(queue, queue.length - 1).kind).toBe('set');
    expect(queue.filter((p) => p.kind === 'rest')).toHaveLength(3);
  });

  it('omits the prep phase when the prep duration is zero', () => {
    const base = settingsWithoutLiftChange();
    base.presets[base.preset] = {
      warmupSet: 30,
      workSet: 60,
      restWarmup: 90,
      restWork: 240,
      prep: 0,
      activation: 60,
      liftChange: 0,
    };

    const queue = buildTimerQueue(plan(), base);

    expect(queue.some((p) => p.kind === 'prep')).toBe(false);
    expect(at(queue, 0).kind).toBe('set');
  });

  it('skips warm-ups entirely when skipWarmups is on', () => {
    const base = settingsWithoutLiftChange();
    base.behavior.skipWarmups = true;

    const queue = buildTimerQueue(plan(), base);

    expect(queue.filter((p) => p.kind === 'set')).toHaveLength(3);
    expect(queue.some((p) => p.set.type === 'warmup')).toBe(false);
  });

  it('keeps setIndex addressing the timed set list when warm-ups are skipped', () => {
    const base = settingsWithoutLiftChange();
    base.behavior.skipWarmups = true;

    const queue = buildTimerQueue(plan(), base);
    const timedSets = flattenSets(plan(), true);

    for (const phase of queue) {
      expect(at(timedSets, phase.setIndex).set.setLabel).toBe(phase.set.setLabel);
    }
  });

  it('annotates each phase with the next set, and null after the last one', () => {
    const queue = buildTimerQueue(plan(), settings());

    const firstRest = queue.find((p) => p.kind === 'rest');
    expect(firstRest?.next).toEqual({
      lift: 'Bench Press',
      setLabel: 'Set 1',
      spec: '5 × 200 lbs',
      setIndex: 1,
      liftIndex: 0,
    });

    expect(at(queue, queue.length - 1).next).toBeNull();
  });

  it('returns an empty queue for an empty plan', () => {
    expect(buildTimerQueue([], settings())).toEqual([]);
  });

  it('returns an empty queue when every set is a skipped warm-up', () => {
    const warmupsOnly: TimerLiftPlan[] = [
      { lift: 'Bench Press', sets: [{ type: 'warmup', setLabel: 'Warm-up 1', spec: '5 × 135' }] },
    ];
    const base = settingsWithoutLiftChange();
    base.behavior.skipWarmups = true;

    expect(buildTimerQueue(warmupsOnly, base)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Activation (#960)
// ---------------------------------------------------------------------------

/** The same plan, with an activation movement on the first lift only. */
function planWithActivation(): TimerLiftPlan[] {
  const [bench, rows] = [at(plan(), 0), at(plan(), 1)];
  return [{ ...bench, activation: 'Hip Airplane' }, rows];
}

describe('buildTimerQueue — activation', () => {
  it('opens a lift that has one with a single activation phase', () => {
    const queue = buildTimerQueue(planWithActivation(), settings());

    expect(at(queue, 0).kind).toBe('activation');
    expect(at(queue, 0).lift).toBe('Bench Press');
    expect(at(queue, 0).dur).toBe(STANDARD_DURATIONS.activation);
    // One per lift, not one per set — Bench Press has three sets.
    expect(queue.filter((p) => p.kind === 'activation')).toHaveLength(1);
    // …and it precedes that lift's first prep rather than replacing it.
    expect(at(queue, 1).kind).toBe('prep');
  });

  it('names the movement on its own set rather than borrowing the next one', () => {
    const queue = buildTimerQueue(planWithActivation(), settings());
    const activation = at(queue, 0);

    expect(activation.label).toBe('Activation');
    expect(activation.set).toEqual({ type: 'activation', setLabel: 'Hip Airplane', spec: '' });
    // The set it precedes is a warm-up; borrowing that label would announce
    // "Warm-up 1 · 5 × 135 lbs" while the lifter is doing hip airplanes.
    expect(at(queue, 2).set.setLabel).toBe('Warm-up 1');
  });

  it('emits nothing for a lift with no activation movement', () => {
    const queue = buildTimerQueue(planWithActivation(), settings());
    expect(queue.some((p) => p.kind === 'activation' && p.lift === 'Barbell Rows')).toBe(false);
  });

  it('omits the phase when the resolved duration is zero', () => {
    const base = settingsWithoutLiftChange();
    base.presets[base.preset] = { ...STANDARD_DURATIONS, activation: 0, liftChange: 0 };

    const queue = buildTimerQueue(planWithActivation(), base);

    expect(queue.some((p) => p.kind === 'activation')).toBe(false);
    expect(at(queue, 0).kind).toBe('prep');
  });

  it('honours a per-lift override of the activation duration', () => {
    const base = settingsWithoutLiftChange();
    base.overrides['Bench Press'] = { activation: 90 };

    const queue = buildTimerQueue(planWithActivation(), base);

    expect(at(queue, 0).kind).toBe('activation');
    expect(at(queue, 0).dur).toBe(90);
  });

  it('carries the setIndex of the first timed set it opens', () => {
    const queue = buildTimerQueue(planWithActivation(), settings());
    expect(at(queue, 0).setIndex).toBe(0);
  });

  it('opens the first TIMED set when warm-ups are skipped', () => {
    const base = settingsWithoutLiftChange();
    base.behavior.skipWarmups = true;

    const queue = buildTimerQueue(planWithActivation(), base);
    const timedSets = flattenSets(planWithActivation(), true);

    expect(at(queue, 0).kind).toBe('activation');
    expect(at(queue, 0).setIndex).toBe(0);
    // setIndex 0 is now the first *work* set, since the warm-up is gone.
    expect(at(timedSets, 0).set.setLabel).toBe('Set 1');
  });

  it('emits nothing for a lift left with no timed sets by skipWarmups', () => {
    const warmupsOnly: TimerLiftPlan[] = [
      {
        lift: 'Bench Press',
        activation: 'Hip Airplane',
        sets: [{ type: 'warmup', setLabel: 'Warm-up 1', spec: '5 × 135' }],
      },
    ];
    const base = settingsWithoutLiftChange();
    base.behavior.skipWarmups = true;

    // An activation with nothing left to open would be a phase for a lift that
    // is not being timed at all.
    expect(buildTimerQueue(warmupsOnly, base)).toEqual([]);
  });

  it('gives each occurrence of a repeated lift its own activation', () => {
    // The program editor keys an instance by position, not by name, so the same
    // lift can legitimately appear twice in one workout.
    const twice: TimerLiftPlan[] = [
      {
        lift: 'Bench Press',
        activation: 'Band Pull-Apart',
        sets: [{ type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' }],
      },
      {
        lift: 'Bench Press',
        activation: 'Band Pull-Apart',
        sets: [{ type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' }],
      },
    ];

    const queue = buildTimerQueue(twice, settingsWithoutLiftChange());
    const activations = queue.filter((p) => p.kind === 'activation');

    expect(activations).toHaveLength(2);
    expect(at(activations, 0).setIndex).toBe(0);
    expect(at(activations, 1).setIndex).toBe(1);
    // Each occurrence is its own lift index — the identity everything keys on (#971).
    expect(at(activations, 0).liftIndex).toBe(0);
    expect(at(activations, 1).liftIndex).toBe(1);
  });
});

describe('positional identity (issue #980)', () => {
  const [bench, rows] = plan();
  if (!bench || !rows) throw new Error('plan() fixture must hold two lifts');
  const withActivation: TimerLiftPlan[] = [{ ...bench, activation: 'Band Pull-Apart' }, rows];

  it('carries liftIndex and setOrdinal on every phase, with the activation at ordinal -1', () => {
    const queue = buildTimerQueue(withActivation, settingsWithoutLiftChange());
    expect(queue.map((p) => [p.kind, p.liftIndex, p.setOrdinal])).toEqual([
      ['activation', 0, -1],
      ['prep', 0, 0], ['set', 0, 0], ['rest', 0, 0],
      ['prep', 0, 1], ['set', 0, 1], ['rest', 0, 1],
      ['prep', 0, 2], ['set', 0, 2], ['rest', 0, 2],
      ['prep', 1, 0], ['set', 1, 0],
    ]);
  });

  it('keeps setOrdinal stable when warm-ups are skipped, while setIndex renumbers', () => {
    const skip = settingsWithoutLiftChange();
    skip.behavior.skipWarmups = true;
    const queue = buildTimerQueue(withActivation, skip);
    const set1 = queue.find((p) => p.kind === 'set' && p.set.setLabel === 'Set 1');
    expect(set1).toMatchObject({ setIndex: 0, setOrdinal: 1, liftIndex: 0 });
  });

  it('flags the first surviving set of each lift in flattenSets, under both skipWarmups values', () => {
    const kept = flattenSets(withActivation, false).map((s) => [s.set.setLabel, s.firstOfLift]);
    expect(kept).toEqual([
      ['Warm-up 1', true], ['Set 1', false], ['Set 2', false],
      ['Set 1', true],
    ]);
    const skipped = flattenSets(withActivation, true).map((s) => [s.set.setLabel, s.firstOfLift]);
    expect(skipped).toEqual([['Set 1', true], ['Set 2', false], ['Set 1', true]]);
  });

  it('emits exactly one activation per lift with no reliance on grouping order', () => {
    // The boundary is `firstOfLift`, computed in flattenSets — not a comparison
    // against the previous set's lift, so it holds for any survivor list.
    const queue = buildTimerQueue(withActivation, settingsWithoutLiftChange());
    expect(queue.filter((p) => p.kind === 'activation')).toHaveLength(1);
  });
});

describe('queueSummary', () => {
  it('counts timed sets and total seconds including rest', () => {
    const queue = buildTimerQueue(plan(), settings());
    const summary = queueSummary(queue);

    expect(summary.sets).toBe(4);
    // 4 prep (10) + 1 warm-up set (30) + 3 work sets (60) + 1 warm-up rest (90)
    // + 2 work rests (240) = 40 + 30 + 180 + 90 + 480.
    expect(summary.totalSeconds).toBe(820);
  });

  it('is zero for an empty queue', () => {
    expect(queueSummary([])).toEqual({ sets: 0, totalSeconds: 0 });
  });

  it('counts an activation in the time but not in the set count', () => {
    const base = queueSummary(buildTimerQueue(plan(), settings()));
    const withActivation = queueSummary(buildTimerQueue(planWithActivation(), settings()));

    // An activation is not a set — "Set 3 of 4" must not become "of 5".
    expect(withActivation.sets).toBe(base.sets);
    expect(withActivation.totalSeconds).toBe(base.totalSeconds + STANDARD_DURATIONS.activation);
  });
});

describe('setProgress', () => {
  it('reports the set a prep phase is preparing for, never zero', () => {
    const queue = buildTimerQueue(plan(), settings());
    expect(at(queue, 0).kind).toBe('prep');
    expect(setProgress(queue, 0)).toEqual({ current: 1, total: 4 });
  });

  it('advances as sets are passed', () => {
    const queue = buildTimerQueue(plan(), settings());
    const setIndexes = queue.reduce<number[]>(
      (acc, p, i) => (p.kind === 'set' ? [...acc, i] : acc),
      [],
    );

    expect(setProgress(queue, at(setIndexes, 1))).toEqual({ current: 2, total: 4 });
  });

  // The original implementation counted `set` phases in 0..idx. A prep precedes
  // the set it belongs to, so that reported the PREVIOUS set's ordinal at every
  // prep but the first — where a `Math.max(1, …)` floor happened to produce the
  // right answer, which is the only index the two tests above cover. Assert
  // every prep, so the general contract is actually exercised.
  it('reports the upcoming set at EVERY prep phase, not just the first', () => {
    const queue = buildTimerQueue(plan(), settings());
    const preps = queue.reduce<number[]>(
      (acc, p, i) => (p.kind === 'prep' ? [...acc, i] : acc),
      [],
    );
    expect(preps.length).toBeGreaterThan(1);

    for (const idx of preps) {
      const expected = at(queue, idx).setIndex + 1;
      expect(setProgress(queue, idx)).toEqual({ current: expected, total: 4 });
    }
  });

  it('reports the set just completed during its rest phase', () => {
    const queue = buildTimerQueue(plan(), settings());
    const rests = queue.reduce<number[]>(
      (acc, p, i) => (p.kind === 'rest' ? [...acc, i] : acc),
      [],
    );

    for (const idx of rests) {
      const expected = at(queue, idx).setIndex + 1;
      expect(setProgress(queue, idx).current).toBe(expected);
    }
  });

  it('does not report a set past the end when the queue is empty', () => {
    expect(setProgress([], -1)).toEqual({ current: 0, total: 0 });
  });
});

// Issue #966: the timer page and the workout-detail dock each resolve a custom
// lift's classification independently, so a fetch failure or a mid-session
// reclassification on one route — and not the other — could change the same
// in-flight rest's duration depending on which surface you looked at. These two
// functions are the fix: `snapshotClassifications` pins the answer once when a
// run starts, and `applyClassifications` reapplies it on every later rebuild.
describe('snapshotClassifications', () => {
  it('keys each lift by name, storing null (not undefined) for one with no opinion', () => {
    // `null`, never `undefined`: `undefined`-valued keys don't survive the
    // `JSON.stringify` a snapshot is persisted through, so `undefined` here
    // would make a "no opinion" pin indistinguishable from "never pinned" the
    // moment a different route reads it back — see the field doc on
    // `TimerRunState.classifications`.
    const snapshot = snapshotClassifications(mixedPlanWithUnclassified());
    expect(snapshot).toEqual({
      'Bench Press': 'compound',
      'Cable Curls': 'accessory',
      'Zercher Good Morning': null,
    });
  });

  it('returns an empty map for an empty plan', () => {
    expect(snapshotClassifications([])).toEqual({});
  });

  // Same hazard `settings.test.ts` covers for `overrides`/`presets`: a lift name
  // is arbitrary user input (a custom lift's own name). A plain `{}`
  // accumulator would silently drop this entry instead of storing it — the
  // `__proto__` setter no-ops for a non-object value rather than throwing — so
  // the assertion that actually catches a regression here is that the entry
  // comes back at all, as an own property.
  it('stores a lift literally named __proto__ as its own entry', () => {
    const lifts: TimerLiftPlan[] = [
      { lift: '__proto__', classification: 'accessory', sets: [] },
    ];

    const snapshot = snapshotClassifications(lifts);

    expect(Object.prototype.hasOwnProperty.call(snapshot, '__proto__')).toBe(true);
    expect(snapshot['__proto__']).toBe('accessory');
  });
});

describe('applyClassifications', () => {
  it('overrides a pinned lift and leaves an unpinned one as this call resolved it', () => {
    const overridden = applyClassifications(mixedPlanWithUnclassified(), {
      'Cable Curls': null, // pinned by a route whose fetch failed: no opinion
    });

    expect(overridden.find((l) => l.lift === 'Cable Curls')?.classification).toBeUndefined();
    // Bench Press has no entry in the map at all — keeps its own resolution.
    expect(overridden.find((l) => l.lift === 'Bench Press')?.classification).toBe('compound');
  });

  it('is a no-op for an empty classifications map', () => {
    const lifts = mixedPlanWithUnclassified();
    expect(applyClassifications(lifts, {})).toEqual(lifts);
  });

  it('produces a queue whose durations match the route that pinned them, not the route reapplying them', () => {
    // The load-bearing case: two lifts, identical shape, that would resolve
    // Cable Curls differently — one classifies it an accessory, the other has
    // no opinion (a degraded fetch). Applying the first route's pinned snapshot
    // to the second route's lifts must produce the first route's durations.
    const pinnedElsewhere = snapshotClassifications(mixedPlanWithUnclassified());
    const thisRoutesOwnResolution: TimerLiftPlan[] = mixedPlanWithUnclassified().map((l) =>
      l.lift === 'Cable Curls' ? { ...l, classification: undefined } : l,
    );

    const reconciled = applyClassifications(thisRoutesOwnResolution, pinnedElsewhere);
    const queue = buildTimerQueue(reconciled, settings());
    const curlRest = queue.find((p) => p.kind === 'rest' && p.lift === 'Cable Curls');

    expect(curlRest?.dur).toBe(90); // the accessory rest, not the 240s preset
  });

  it('forces a pinned "no opinion" onto a lift the reapplying call resolved differently', () => {
    // The mirror image of the test above, and the case that motivated storing
    // `null` instead of `undefined`: the PINNING route's own fetch degraded (no
    // opinion for Cable Curls), and the REAPPLYING route's own fetch succeeded
    // (resolves it an accessory). The pin must still win — the first route to
    // start a run is not privileged just because it started first, and neither
    // route's own resolution should ever get the last word once a pin exists.
    const pinnedNoOpinion = snapshotClassifications(
      mixedPlanWithUnclassified().map((l) =>
        l.lift === 'Cable Curls' ? { ...l, classification: undefined } : l,
      ),
    );
    const reapplyingRoutesOwnResolution = mixedPlanWithUnclassified(); // Cable Curls: 'accessory'

    const reconciled = applyClassifications(reapplyingRoutesOwnResolution, pinnedNoOpinion);
    const queue = buildTimerQueue(reconciled, settings());
    const curlRest = queue.find((p) => p.kind === 'rest' && p.lift === 'Cable Curls');

    expect(curlRest?.dur).toBe(240); // the preset, not the 90s accessory rest
  });

  it('reads a lift literally named __proto__ as its own entry, not the inherited member', () => {
    const lifts: TimerLiftPlan[] = [{ lift: '__proto__', sets: [] }];

    // Built via JSON.parse, not an object literal — `{ __proto__: … }` in a
    // literal sets the prototype instead of creating an own key, so a literal
    // could not reproduce what a persisted (and re-normalized) run actually
    // carries.
    const classifications = JSON.parse('{"__proto__":"accessory"}') as Record<
      string,
      StoredClassification
    >;

    const overridden = applyClassifications(lifts, classifications);
    expect(overridden[0]?.classification).toBe('accessory');
  });
});

/**
 * Two sets per lift, deliberately, same reason as `mixedPlan()` above:
 * `buildTimerQueue` drops the trailing rest, so one set would leave the last
 * lift with no rest phase to assert on.
 */
function mixedPlanWithUnclassified(): TimerLiftPlan[] {
  return [
    {
      lift: 'Bench Press',
      classification: 'compound',
      sets: [
        { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
        { type: 'work', setLabel: 'Set 2', spec: '3 × 230 lbs' },
      ],
    },
    {
      lift: 'Cable Curls',
      classification: 'accessory',
      sets: [
        { type: 'work', setLabel: 'Set 1', spec: '10 × 40 lbs' },
        { type: 'work', setLabel: 'Set 2', spec: '10 × 40 lbs' },
      ],
    },
    {
      lift: 'Zercher Good Morning',
      sets: [
        { type: 'work', setLabel: 'Set 1', spec: '8 × 95 lbs' },
        { type: 'work', setLabel: 'Set 2', spec: '8 × 95 lbs' },
      ],
    },
  ];
}
