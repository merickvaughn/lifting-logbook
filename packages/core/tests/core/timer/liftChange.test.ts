// spec: rule-326
import {
  activeTimerPhase,
  buildTimerQueue,
  comparePhaseKeys,
  defaultTimerSettings,
  normalizeTimerSettings,
  phaseKey,
  phaseRemaining,
  phaseSpeech,
  phaseSubLabel,
  primaryActionLabel,
  reanchorIndex,
  reduceTimerRun,
  TIMER_PRESET_DEFAULTS,
  workoutProgressLabel,
} from '@src/core';
import type { TimerLiftPlan, TimerMachineContext, TimerPhase, TimerSettings } from '@src/core';
import { pick, withPreset } from '../../support/timerFixtures';

/**
 * The lift-change setup time (#3064): a phase before each lift's first timed set, after the lift's
 * activation, so the lifter can load the bar. 60 s in every shipped preset; 0 turns it off; by
 * default it moves on by itself, and `behavior.liftChangeWaits` makes it count up until a tap.
 */

const work = (n: number, spec: string) =>
  Array.from({ length: n }, (_, k) => ({ type: 'work' as const, setLabel: `Set ${k + 1}`, spec }));

/** Squat with an activation and a warm-up, then Bench with neither. */
function plan(): TimerLiftPlan[] {
  return [
    {
      lift: 'Squat',
      activation: 'Hip Airplane',
      sets: [{ type: 'warmup', setLabel: 'Warm-up 1', spec: '135 lbs × 5' }, ...work(2, '225 lbs × 5')],
    },
    { lift: 'Bench Press', sets: work(2, '185 lbs × 5') },
  ];
}

const shape = (queue: readonly TimerPhase[]) => queue.map((p) => `${p.kind} ${p.lift} ${p.set.setLabel}`);

function withLiftChange(seconds: number, patch: Partial<TimerSettings['behavior']> = {}): TimerSettings {
  const base = withPreset(defaultTimerSettings(), { liftChange: seconds });
  return { ...base, behavior: { ...base.behavior, ...patch } };
}

describe('the setup time in the queue (#3064)', () => {
  it('runs after the activation and before the first set’s prep, and before every later lift', () => {
    const queue = buildTimerQueue(plan(), defaultTimerSettings());
    expect(shape(queue)).toEqual([
      'activation Squat Hip Airplane',
      'liftChange Squat Warm-up 1',
      'prep Squat Warm-up 1',
      'set Squat Warm-up 1',
      'rest Squat Warm-up 1',
      'prep Squat Set 1',
      'set Squat Set 1',
      'rest Squat Set 1',
      'prep Squat Set 2',
      'set Squat Set 2',
      'rest Squat Set 2',
      'liftChange Bench Press Set 1',
      'prep Bench Press Set 1',
      'set Bench Press Set 1',
      'rest Bench Press Set 1',
      'prep Bench Press Set 2',
      'set Bench Press Set 2',
    ]);
    const setup = queue.filter((p) => p.kind === 'liftChange');
    expect(setup.map((p) => [p.label, p.dur])).toEqual([
      ['Lift change', 60],
      ['Lift change', 60],
    ]);
    // It moves on by itself unless the lifter asked it to wait.
    expect(setup.every((p) => p.waitsForTap === undefined)).toBe(true);
  });

  it('opens on the lift’s first timed set when warm-ups are skipped', () => {
    const settings = defaultTimerSettings();
    settings.behavior.skipWarmups = true;
    const queue = buildTimerQueue(plan(), settings);
    expect(shape(queue).slice(0, 3)).toEqual(['activation Squat Hip Airplane', 'liftChange Squat Set 1', 'prep Squat Set 1']);
  });

  it('is left out at 0, and a per-lift override changes it for that lift only', () => {
    expect(buildTimerQueue(plan(), withLiftChange(0)).some((p) => p.kind === 'liftChange')).toBe(false);

    const settings = defaultTimerSettings();
    settings.overrides['Bench Press'] = { liftChange: 120 };
    const setup = buildTimerQueue(plan(), settings).filter((p) => p.kind === 'liftChange');
    expect(setup.map((p) => [p.lift, p.dur])).toEqual([
      ['Squat', 60],
      ['Bench Press', 120],
    ]);
  });

  it('marks the phase to wait for a tap when liftChangeWaits is on', () => {
    const setup = buildTimerQueue(plan(), withLiftChange(60, { liftChangeWaits: true })).filter((p) => p.kind === 'liftChange');
    expect(setup).toHaveLength(2);
    expect(setup.every((p) => p.waitsForTap === true)).toBe(true);
    expect(setup.every((p) => p.label === 'Lift change · waits for you')).toBe(true);
  });

  it('opens each member of a superset for its warm-ups, but never between the members of a round', () => {
    const grouped: TimerLiftPlan[] = [
      { lift: 'Bench Press', group: 'A', sets: [{ type: 'warmup', setLabel: 'Warm-up 1', spec: '95 lbs × 5' }, ...work(2, '185 lbs × 5')] },
      { lift: 'Barbell Row', group: 'A', sets: work(2, '135 lbs × 8') },
      { lift: 'Curl', group: 'B', sets: [{ type: 'warmup', setLabel: 'Warm-up 1', spec: '20 lbs × 10' }, ...work(1, '40 lbs × 10')] },
      { lift: 'Pushdown', group: 'B', sets: [{ type: 'warmup', setLabel: 'Warm-up 1', spec: '20 lbs × 10' }, ...work(1, '40 lbs × 10')] },
    ];
    const setups = (settings: TimerSettings) =>
      shape(buildTimerQueue(grouped, settings)).filter((s) => s.startsWith('liftChange'));
    // Row's first set is the second half of round 1, so a setup there would split the round.
    // Curl and Pushdown each warm up on their own first, so each gets one before its warm-up.
    expect(setups(defaultTimerSettings())).toEqual([
      'liftChange Bench Press Warm-up 1',
      'liftChange Curl Warm-up 1',
      'liftChange Pushdown Warm-up 1',
    ]);
    // With warm-ups skipped, each group opens once, on its first round.
    const skip = defaultTimerSettings();
    skip.behavior.skipWarmups = true;
    expect(setups(skip)).toEqual(['liftChange Bench Press Set 1', 'liftChange Curl Set 1']);
  });
});

describe('the setup time in the run (#3064)', () => {
  const T0 = 1_700_000_000_000;
  const WORKOUT = { program: '531', macrocycleNum: 1, workoutNum: 1 };

  function context(settings: TimerSettings, now = T0): TimerMachineContext {
    return { queue: buildTimerQueue(plan(), settings), lifts: plan(), workout: WORKOUT, behavior: settings.behavior, now };
  }

  function onSetupAt(settings: TimerSettings) {
    const ctx = context(settings);
    const index = ctx.queue.findIndex((p) => p.kind === 'liftChange');
    const run = reduceTimerRun(null, { type: 'start', index, startedAt: T0 }, ctx);
    if (!run) throw new Error('did not start');
    // 61 s later: a second past the setup's 60.
    const later = context(settings, T0 + 61_000);
    return { run: reduceTimerRun(run, { type: 'tick' }, later), later, index };
  }

  it('moves on to prep by itself at 0:00 by default', () => {
    const { run, later } = onSetupAt(defaultTimerSettings());
    expect(activeTimerPhase(later.queue, run)?.phase.kind).toBe('prep');
  });

  it('counts up past 0:00 when set to wait, until the lifter goes on', () => {
    const settings = withLiftChange(60, { liftChangeWaits: true });
    const { run, later, index } = onSetupAt(settings);
    expect(activeTimerPhase(later.queue, run)?.phase.kind).toBe('liftChange');
    expect(run?.idx).toBe(index);
    const next = reduceTimerRun(run, { type: 'next' }, later);
    expect(activeTimerPhase(later.queue, next)?.phase.kind).toBe('prep');
  });

  it('takes ±30s, as a rest does, for a lifter who needs longer to load the bar', () => {
    const settings = defaultTimerSettings();
    const ctx = context(settings);
    const index = ctx.queue.findIndex((p) => p.kind === 'liftChange');
    const run = reduceTimerRun(null, { type: 'start', index, startedAt: T0 }, ctx);
    const longer = reduceTimerRun(run, { type: 'nudge', seconds: 30 }, ctx);
    const phase = activeTimerPhase(ctx.queue, longer)?.phase;
    if (!phase || !longer) throw new Error('no setup phase');
    expect(phaseRemaining(phase, longer, T0)).toBe(90);
    // 61 s on, it is still running: the nudge moved its end to 90 s.
    const later = context(settings, T0 + 61_000);
    expect(activeTimerPhase(later.queue, reduceTimerRun(longer, { type: 'tick' }, later))?.phase.kind).toBe('liftChange');
  });

  it('is caught up through, as any phase is, after the phone was locked past its end', () => {
    // Moving on by itself, the lift change ran out at 1:00; the next tick comes five minutes in.
    const settings = defaultTimerSettings();
    const ctx = context(settings);
    const index = ctx.queue.findIndex((p) => p.kind === 'liftChange');
    const run = reduceTimerRun(null, { type: 'start', index, startedAt: T0 }, ctx);
    const later = context(settings, T0 + 300_000);
    const after = reduceTimerRun(run, { type: 'tick' }, later);
    // Prepare is dated from 1:00, when the lift change ran out, so it is long over too and the
    // next tick walks on through it, as the hook's catch-up does for every phase.
    expect(after?.idx).toBe(index + 1);
    expect(after?.startedAt).toBe(T0 + 60_000);
  });

  it('is skipped by a set’s ▶, which lands on the set’s prep', () => {
    const ctx = context(defaultTimerSettings());
    const run = reduceTimerRun(null, { type: 'startAtSet', setIndex: 0 }, ctx);
    expect(activeTimerPhase(ctx.queue, run)?.phase.kind).toBe('prep');
  });

  it('orders between the activation and the prep, so a rebuilt queue re-anchors onto it', () => {
    const queue = buildTimerQueue(plan(), defaultTimerSettings());
    const keys = queue.slice(0, 3).map(phaseKey);
    expect(keys.map((k) => k.kind)).toEqual(['activation', 'liftChange', 'prep']);
    expect(comparePhaseKeys(pick(keys, 0), pick(keys, 1))).toBeLessThan(0);
    expect(comparePhaseKeys(pick(keys, 1), pick(keys, 2))).toBeLessThan(0);
  });
});

describe('a run on the setup time when the queue is rebuilt (#3064)', () => {
  const onSetup = () => {
    const queue = buildTimerQueue(plan(), defaultTimerSettings());
    const phase = queue.find((p) => p.kind === 'liftChange');
    if (!phase) throw new Error('no setup phase');
    return phaseKey(phase);
  };

  it('stays on it when only the wait toggle changes', () => {
    const queue = buildTimerQueue(plan(), withLiftChange(60, { liftChangeWaits: true }));
    const { index, exact } = reanchorIndex(queue, onSetup());
    expect(exact).toBe(true);
    expect(pick(queue, index).kind).toBe('liftChange');
  });

  it('moves on to the set’s prep when the setup time is set to 0', () => {
    const queue = buildTimerQueue(plan(), withLiftChange(0));
    const { index } = reanchorIndex(queue, onSetup());
    expect([pick(queue, index).kind, pick(queue, index).set.setLabel]).toEqual(['prep', 'Warm-up 1']);
  });

  it('moves to the lift change before the first work set when warm-ups are skipped', () => {
    const settings = defaultTimerSettings();
    const queue = buildTimerQueue(plan(), { ...settings, behavior: { ...settings.behavior, skipWarmups: true } });
    const { index } = reanchorIndex(queue, onSetup());
    const phase = pick(queue, index);
    expect([phase.kind, phase.lift, phase.set.setLabel]).toEqual(['liftChange', 'Squat', 'Set 1']);
  });
});

describe('the setup time in an interval group (#3064)', () => {
  it('leaves the first round’s rest as the interval less the work, not less the setup time', () => {
    const p: TimerLiftPlan[] = [
      { lift: 'Bench Press', group: 'A', groupInterval: 120, sets: work(2, '185 lbs × 5') },
      { lift: 'Barbell Row', group: 'A', groupInterval: 120, sets: work(2, '135 lbs × 8') },
    ];
    // 30 s sets, as in groups.test.ts, so the round leaves some of its 120 s to rest.
    const firstRest = (settings: TimerSettings) =>
      buildTimerQueue(p, withPreset(settings, { workSet: 30 })).find((phase) => phase.kind === 'rest')?.dur;
    const without = firstRest(withLiftChange(0));
    expect(without).toBeGreaterThan(0);
    expect(firstRest(withLiftChange(60))).toBe(without);
  });
});

describe('the setup time’s words (#3064)', () => {
  const queue = buildTimerQueue(plan(), defaultTimerSettings());
  const setup = pick(
    queue.filter((p) => p.kind === 'liftChange'),
    0,
  );

  it('names the lift and the set to load for', () => {
    expect(phaseSubLabel(setup)).toBe('Load the bar for Squat: Warm-up\xa01\xa0·\xa0135\xa0lbs\xa0×\xa05');
    expect(phaseSpeech(setup, 'name')).toBe('Lift change');
    expect(phaseSpeech(setup, 'full')).toBe('Lift change: load the bar for Squat, Warm-up 1, 135 lbs for 5');
    expect(workoutProgressLabel(setup, { current: 1, total: 5 })).toBe('Before workout set 1 of 5');
  });

  it('offers Skip lift change, and Lift change done once it has run past 0:00', () => {
    expect(primaryActionLabel(true, setup, false)).toBe('Skip lift change');
    expect(primaryActionLabel(true, setup, true)).toBe('Lift change done');
  });
});

describe('the setup time’s settings (#3064)', () => {
  it('is 60 s in every shipped preset and moves on by itself', () => {
    for (const preset of Object.values(TIMER_PRESET_DEFAULTS)) expect(preset.liftChange).toBe(60);
    expect(defaultTimerSettings().behavior.liftChangeWaits).toBe(false);
  });

  it('reads a stored blob from before it existed as 60 s, moving on by itself', () => {
    const stored = {
      preset: 'Standard',
      presets: { Standard: { warmupSet: 30, workSet: 60, restWarmup: 90, restWork: 240, prep: 10, activation: 60 } },
      behavior: { countUp: true },
    };
    const settings = normalizeTimerSettings(stored);
    expect(settings.presets.Standard?.liftChange).toBe(60);
    expect(settings.behavior.liftChangeWaits).toBe(false);
  });

  it('keeps a saved setup time and the wait toggle', () => {
    const saved = withLiftChange(90, { liftChangeWaits: true });
    const settings = normalizeTimerSettings(JSON.parse(JSON.stringify(saved)) as Record<string, unknown>);
    expect(settings.presets[settings.preset]?.liftChange).toBe(90);
    expect(settings.behavior.liftChangeWaits).toBe(true);
  });
});
