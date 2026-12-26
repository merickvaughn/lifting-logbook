import {
  STALE_CUE_MS,
  activeTimerPhase,
  buildTimerQueue,
  defaultTimerSettings,
  doneFromIndex,
  doneThroughIndex,
  phaseKey,
  phaseRemaining,
  reduceTimerRun,
  restartableSetIndex,
  startedNewPhase,
  timerTickCue,
} from '@src/core';
import type {
  TimerEvent,
  TimerLiftPlan,
  TimerMachineContext,
  TimerPhase,
  TimerRunState,
  TimerWorkoutKey,
} from '@src/core';
import { pick } from '../../support/timerFixtures';

/** The timer's state machine (#1634): a run and an event in, the next run out. */

const WORKOUT: TimerWorkoutKey = { program: '531', macrocycleNum: 1, workoutNum: 1 };

const PLAN: TimerLiftPlan[] = [
  {
    lift: 'Bench Press',
    classification: 'compound',
    activation: 'Band Pull-Apart',
    sets: [
      { type: 'warmup', setLabel: 'Warm-up 1', spec: '5 × 135 lbs' },
      { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
      { type: 'work', setLabel: 'Set 2', spec: '3 × 230 lbs' },
    ],
  },
];

const T0 = 1_700_000_000_000;

function context(patch: Partial<TimerMachineContext> = {}): TimerMachineContext {
  const settings = defaultTimerSettings();
  return {
    queue: buildTimerQueue(PLAN, settings),
    lifts: PLAN,
    workout: WORKOUT,
    behavior: settings.behavior,
    now: T0,
    ...patch,
  };
}

function reduce(
  run: TimerRunState | null,
  events: TimerEvent[],
  ctx = context(),
): TimerRunState | null {
  return events.reduce<TimerRunState | null>((r, e) => reduceTimerRun(r, e, ctx), run);
}

function started(index = 0, ctx = context()): TimerRunState {
  const run = reduceTimerRun(null, { type: 'start', index }, ctx);
  if (!run) throw new Error('did not start');
  return run;
}

function indexOf(queue: readonly TimerPhase[], kind: TimerPhase['kind'], from = 0): number {
  const index = queue.findIndex((p, i) => i >= from && p.kind === kind);
  if (index < 0) throw new Error(`no ${kind}`);
  return index;
}

describe('reduceTimerRun', () => {
  it('starts at an index, anchored on that phase, and pins classifications', () => {
    const ctx = context();
    const run = started(1, ctx);
    expect(run).toMatchObject({
      idx: 1,
      startedAt: T0,
      pausedMs: 0,
      pausedAt: null,
      bonus: 0,
      workout: WORKOUT,
      classifications: { 'Bench Press': 'compound' },
    });
    expect(run.on).toEqual(phaseKey(pick(ctx.queue, 1)));
  });

  it('ends the session when started past the end', () => {
    const ctx = context();
    expect(reduceTimerRun(started(0, ctx), { type: 'start', index: ctx.queue.length }, ctx)).toBeNull();
  });

  it('carries the pinned classifications forward on every later start', () => {
    const run = { ...started(0), classifications: { 'Bench Press': null } };
    const next = reduceTimerRun(run, { type: 'next' }, context());
    expect(next?.classifications).toBe(run.classifications);
  });

  it('starts a set at its first timed phase, skipping the activation', () => {
    const ctx = context();
    const run = reduceTimerRun(null, { type: 'startAtSet', setIndex: 0 }, ctx);
    const phase = pick(ctx.queue, run?.idx ?? -1);
    expect(phase.setIndex).toBe(0);
    expect(phase.kind).not.toBe('activation');
  });

  it('moves forward and back, and does nothing stepping back from the start', () => {
    const run = started(0);
    expect(reduce(run, [{ type: 'previous' }])).toBe(run);
    expect(reduce(run, [{ type: 'next' }])?.idx).toBe(1);
    expect(reduce(run, [{ type: 'next' }, { type: 'next' }, { type: 'previous' }])?.idx).toBe(1);
  });

  it('folds a pause into pausedMs when it resumes', () => {
    const run = started(0);
    const paused = reduceTimerRun(run, { type: 'togglePause' }, context({ now: T0 + 1_000 }));
    expect(paused?.pausedAt).toBe(T0 + 1_000);
    const resumed = reduceTimerRun(paused, { type: 'togglePause' }, context({ now: T0 + 4_000 }));
    expect(resumed).toMatchObject({ pausedAt: null, pausedMs: 3_000 });
  });

  it('clamps a rest nudge at minus the rest, and returns the same run when nothing changes', () => {
    const ctx = context();
    const rest = indexOf(ctx.queue, 'rest');
    const run = started(rest, ctx);
    const dur = pick(ctx.queue, rest).dur;
    const floored = reduce(run, Array.from({ length: 40 }, () => ({ type: 'nudge', seconds: -30 }) as TimerEvent), ctx);
    expect(floored?.bonus).toBe(-dur);
    expect(reduceTimerRun(floored, { type: 'nudge', seconds: -30 }, ctx)).toBe(floored);
  });

  describe('where the lifter started the run (#2731)', () => {
    const setPhase = (ctx: TimerMachineContext, setIndex: number) =>
      ctx.queue.findIndex((p) => p.setIndex === setIndex && p.kind !== 'activation');

    it('is the phase a start or a set’s ▶ began at, and the sets before it are not done', () => {
      const ctx = context();
      const run = reduceTimerRun(null, { type: 'startAtSet', setIndex: 1 }, ctx);
      expect(run?.startedFrom).toEqual(phaseKey(pick(ctx.queue, setPhase(ctx, 1))));
      expect(doneFromIndex(ctx.queue, run)).toBe(1);
      expect(doneFromIndex(ctx.queue, started(0, ctx))).toBe(0);
    });

    it('stays put as the run moves on, and a later ▶ starts it again', () => {
      const ctx = context();
      const run = reduceTimerRun(null, { type: 'startAtSet', setIndex: 1 }, ctx);
      const on = reduce(run, [{ type: 'next' }, { type: 'next' }, { type: 'tick' }], ctx);
      expect(doneFromIndex(ctx.queue, on)).toBe(1);
      const jumped = reduceTimerRun(on, { type: 'startAtSet', setIndex: 2 }, ctx);
      expect(doneFromIndex(ctx.queue, jumped)).toBe(2);
    });

    it('moves back when Previous steps before it', () => {
      const ctx = context();
      const run = reduceTimerRun(null, { type: 'startAtSet', setIndex: 1 }, ctx);
      const back = reduce(run, [{ type: 'previous' }, { type: 'previous' }], ctx);
      expect(doneFromIndex(ctx.queue, back)).toBe(0);
    });

    // The usability test of PR #2731: Previous onto the rest after set 0 ticked set 0, which the
    // lifter hadn't run. A start on a set's rest is after that set.
    it('leaves a set not done while Previous is only on its rest', () => {
      const ctx = context();
      const run = reduceTimerRun(null, { type: 'startAtSet', setIndex: 1 }, ctx);
      const restBefore = ctx.queue.findIndex((p) => p.kind === 'rest' && p.setIndex === 0);
      let on = run;
      while (on && on.idx > restBefore) on = reduceTimerRun(on, { type: 'previous' }, ctx);
      expect(on?.idx).toBe(restBefore);
      expect(doneFromIndex(ctx.queue, on)).toBe(1);
      const onSet = reduceTimerRun(on, { type: 'previous' }, ctx);
      expect(pick(ctx.queue, onSet?.idx ?? -1).kind).toBe('set');
      expect(doneFromIndex(ctx.queue, onSet)).toBe(0);
    });

    it('is the first set for a run saved before it', () => {
      const ctx = context();
      const fresh = reduceTimerRun(null, { type: 'startAtSet', setIndex: 2 }, ctx);
      if (!fresh) throw new Error('did not start');
      const saved: TimerRunState = { ...fresh };
      delete saved.startedFrom;
      const next = reduceTimerRun(saved, { type: 'next' }, ctx);
      expect(next?.startedFrom).toBeUndefined();
      expect(doneFromIndex(ctx.queue, next)).toBe(0);
      expect(doneFromIndex(ctx.queue, null)).toBe(0);
    });
  });

  // spec: rule-329
  describe('restart this set (#3065)', () => {
    // The queue: 0 activation, 1 lift change, 2 prep 0, 3 set 0, 4 rest 0, 5 prep 1, 6 set 1,
    // 7 rest 1, 8 prep 2, 9 set 2.
    const kindAt = (ctx: TimerMachineContext, i: number | undefined) => pick(ctx.queue, i ?? -1).kind;
    const prepOf = (ctx: TimerMachineContext, setIndex: number) =>
      ctx.queue.findIndex((p) => p.kind === 'prep' && p.setIndex === setIndex);
    const setOf = (ctx: TimerMachineContext, setIndex: number) =>
      ctx.queue.findIndex((p) => p.kind === 'set' && p.setIndex === setIndex);
    const restAfter = (ctx: TimerMachineContext, setIndex: number) =>
      ctx.queue.findIndex((p) => p.kind === 'rest' && p.setIndex === setIndex);

    it('restarts the set the run is on from its prep, with a fresh clock', () => {
      const ctx = context();
      const run = started(setOf(ctx, 1), ctx);
      const later = context({ now: T0 + 20_000 });
      const restarted = reduceTimerRun(run, { type: 'restartSet' }, later);
      expect(restarted?.idx).toBe(prepOf(ctx, 1));
      expect(kindAt(ctx, restarted?.idx)).toBe('prep');
      expect(restarted).toMatchObject({ startedAt: T0 + 20_000, pausedMs: 0, pausedAt: null, bonus: 0 });
      expect(startedNewPhase(run, restarted)).toBe(true);
    });

    it('on a rest, restarts the set the rest follows, not the next one', () => {
      const ctx = context();
      const restarted = reduceTimerRun(started(restAfter(ctx, 1), ctx), { type: 'restartSet' }, ctx);
      expect(restarted?.idx).toBe(prepOf(ctx, 1));
    });

    it('on the set’s own prep, starts that prep again', () => {
      const ctx = context();
      const run = reduce(started(prepOf(ctx, 2), ctx), [{ type: 'nudge', seconds: 30 }], ctx);
      const restarted = reduceTimerRun(run, { type: 'restartSet' }, context({ now: T0 + 5_000 }));
      expect(restarted).toMatchObject({ idx: prepOf(ctx, 2), startedAt: T0 + 5_000, bonus: 0 });
    });

    it('keeps a pause', () => {
      const ctx = context();
      const paused = reduce(started(setOf(ctx, 2), ctx), [{ type: 'togglePause' }], ctx);
      const restarted = reduceTimerRun(paused, { type: 'restartSet' }, context({ now: T0 + 9_000 }));
      expect(restarted).toMatchObject({ idx: prepOf(ctx, 2), pausedAt: T0 + 9_000 });
    });

    it('does nothing on the activation or the lift change, before the set begins', () => {
      const ctx = context();
      for (const kind of ['activation', 'liftChange'] as const) {
        const run = started(indexOf(ctx.queue, kind), ctx);
        expect(reduceTimerRun(run, { type: 'restartSet' }, ctx)).toBe(run);
      }
      expect(reduceTimerRun(null, { type: 'restartSet' }, ctx)).toBeNull();
    });

    it('keeps the sets the run ticked before it, and unticks the set it restarts', () => {
      const ctx = context();
      const onRest = reduce(
        started(0, ctx),
        Array.from({ length: restAfter(ctx, 1) }, () => ({ type: 'next' }) as TimerEvent),
        ctx,
      );
      // On set 1's rest, sets 0 and 1 are ticked.
      expect(doneThroughIndex(activeTimerPhase(ctx.queue, onRest)?.phase)).toBe(1);
      const restarted = reduceTimerRun(onRest, { type: 'restartSet' }, ctx);
      // Set 0 stays ticked from where the run began; set 1, restarted, is no longer done.
      expect(doneFromIndex(ctx.queue, restarted)).toBe(0);
      expect(doneThroughIndex(activeTimerPhase(ctx.queue, restarted)?.phase)).toBe(0);
    });

    it('names the set the progress line names, or none before a set begins', () => {
      const ctx = context();
      expect(ctx.queue.map((p) => restartableSetIndex(p))).toEqual([null, null, 0, 0, 0, 1, 1, 1, 2, 2]);
      expect(restartableSetIndex(null)).toBeNull();
    });

    it('a set’s ▶ back to an earlier set keeps the sets ticked before that set', () => {
      const ctx = context();
      const run = started(0, ctx);
      const ahead = reduce(run, Array.from({ length: setOf(ctx, 2) }, () => ({ type: 'next' }) as TimerEvent), ctx);
      expect(ahead?.idx).toBe(setOf(ctx, 2));
      const back = reduceTimerRun(ahead, { type: 'startAtSet', setIndex: 1 }, ctx);
      expect(back?.idx).toBe(prepOf(ctx, 1));
      expect(doneFromIndex(ctx.queue, back)).toBe(0);
      // Ahead of the run, a ▶ is still where the lifter started (#2731).
      const forward = reduceTimerRun(back, { type: 'startAtSet', setIndex: 2 }, ctx);
      expect(doneFromIndex(ctx.queue, forward)).toBe(2);
    });
  });

  describe('reset (#2187)', () => {
    it('restarts the current phase at its full length, dropping a nudge', () => {
      const ctx = context();
      const rest = indexOf(ctx.queue, 'rest');
      const run = reduce(started(rest, ctx), [{ type: 'nudge', seconds: 30 }], ctx);
      const later = context({ now: T0 + 45_000 });
      const reset = reduceTimerRun(run, { type: 'reset' }, later);
      expect(reset).toMatchObject({ idx: rest, startedAt: T0 + 45_000, pausedMs: 0, pausedAt: null, bonus: 0 });
      expect(reset?.on).toEqual(run?.on);
      expect(startedNewPhase(run, reset)).toBe(true);
    });

    it('keeps a paused run paused, with the full length left', () => {
      const ctx = context();
      const paused = reduce(started(1, ctx), [{ type: 'togglePause' }], context({ now: T0 + 20_000 }));
      const reset = reduceTimerRun(paused, { type: 'reset' }, context({ now: T0 + 60_000 }));
      expect(reset).toMatchObject({ idx: 1, startedAt: T0 + 60_000, pausedAt: T0 + 60_000, pausedMs: 0 });
      if (!reset) throw new Error('reset ended the run');
      // Still paused a minute on, so the clock hasn't moved.
      expect(phaseRemaining(pick(ctx.queue, 1), reset, T0 + 120_000)).toBe(pick(ctx.queue, 1).dur);
    });

    it('does nothing without a run', () => {
      expect(reduceTimerRun(null, { type: 'reset' }, context())).toBeNull();
    });
  });

  describe('a pause across Skip and Previous (#2397)', () => {
    const pausedAt = (index: number, ctx = context()) =>
      reduce(started(index, ctx), [{ type: 'togglePause' }], context({ now: T0 + 20_000 }));

    it('Skip keeps a paused run paused, with the next phase whole', () => {
      const ctx = context();
      const skipped = reduceTimerRun(pausedAt(1, ctx), { type: 'next' }, context({ now: T0 + 30_000 }));
      expect(skipped).toMatchObject({ idx: 2, startedAt: T0 + 30_000, pausedAt: T0 + 30_000, pausedMs: 0 });
      if (!skipped) throw new Error('skip ended the run');
      expect(phaseRemaining(pick(ctx.queue, 2), skipped, T0 + 90_000)).toBe(pick(ctx.queue, 2).dur);
    });

    it('Skip and start runs the next phase', () => {
      const skipped = reduceTimerRun(pausedAt(1), { type: 'next', paused: false }, context({ now: T0 + 30_000 }));
      expect(skipped).toMatchObject({ idx: 2, startedAt: T0 + 30_000, pausedAt: null });
    });

    it('Skip on a running run keeps it running', () => {
      expect(reduce(started(1), [{ type: 'next' }])).toMatchObject({ idx: 2, pausedAt: null });
    });

    it('Previous keeps a paused run paused', () => {
      const back = reduceTimerRun(pausedAt(2), { type: 'previous' }, context({ now: T0 + 30_000 }));
      expect(back).toMatchObject({ idx: 1, startedAt: T0 + 30_000, pausedAt: T0 + 30_000 });
    });
  });

  describe('finishSet: logging the set the timer is on (#2709)', () => {
    // Set 1 is flat set 1, after the warm-up.
    const SET_1 = 1;
    const ctx = context();
    const work = ctx.queue.findIndex((p) => p.kind === 'set' && p.setIndex === SET_1);
    const ownRest = ctx.queue.findIndex((p) => p.kind === 'rest' && p.setIndex === SET_1);

    it('moves from the set to its rest', () => {
      const next = reduceTimerRun(started(work, ctx), { type: 'finishSet', setIndex: SET_1 }, ctx);
      expect(next).toMatchObject({ idx: ownRest, pausedAt: null });
      expect(ctx.queue[ownRest]?.kind).toBe('rest');
    });

    it('moves from its prep, and from the rest leading to it, to its rest', () => {
      const prep = ctx.queue.findIndex((p) => p.kind === 'prep' && p.setIndex === SET_1);
      const restBefore = ctx.queue.findIndex((p) => p.kind === 'rest' && p.setIndex === SET_1 - 1);
      for (const from of [prep, restBefore]) {
        expect(from).toBeGreaterThanOrEqual(0);
        expect(reduceTimerRun(started(from, ctx), { type: 'finishSet', setIndex: SET_1 }, ctx)?.idx).toBe(ownRest);
      }
    });

    it('keeps a pause', () => {
      const paused = reduceTimerRun(started(work, ctx), { type: 'togglePause' }, ctx);
      const next = reduceTimerRun(paused, { type: 'finishSet', setIndex: SET_1 }, context({ now: T0 + 5_000 }));
      expect(next).toMatchObject({ idx: ownRest, pausedAt: T0 + 5_000 });
    });

    it('leaves the run alone on another set, on the set’s own rest, on an activation and with no run', () => {
      const onWork = started(work, ctx);
      expect(reduceTimerRun(onWork, { type: 'finishSet', setIndex: SET_1 + 1 }, ctx)).toBe(onWork);
      const onRest = started(ownRest, ctx);
      expect(reduceTimerRun(onRest, { type: 'finishSet', setIndex: SET_1 }, ctx)).toBe(onRest);
      const onActivation = started(indexOf(ctx.queue, 'activation'), ctx);
      expect(reduceTimerRun(onActivation, { type: 'finishSet', setIndex: 0 }, ctx)).toBe(onActivation);
      expect(reduceTimerRun(null, { type: 'finishSet', setIndex: SET_1 }, ctx)).toBeNull();
    });

    it('ends the session on the last set', () => {
      const last = ctx.queue.length - 1;
      const lastPhase = ctx.queue[last];
      expect(lastPhase?.kind).toBe('set');
      const finished = reduceTimerRun(started(last, ctx), { type: 'finishSet', setIndex: lastPhase?.setIndex ?? -1 }, ctx);
      expect(finished).toBeNull();
    });

    it('leaves a round timed on a clock alone, at its work and at its rest', () => {
      const plan: TimerLiftPlan[] = [
        {
          lift: 'Bear',
          intervals: true,
          durations: { prep: 0, workSet: 60, restWork: 30 },
          sets: [
            { type: 'work', setLabel: 'Round 1', spec: '1 × 65 lbs' },
            { type: 'work', setLabel: 'Round 2', spec: '1 × 65 lbs' },
          ],
        },
      ];
      const timed = context({ queue: buildTimerQueue(plan, defaultTimerSettings()), lifts: plan });
      const work = timed.queue.findIndex((p) => p.kind === 'set' && p.setIndex === 0);
      const rest = timed.queue.findIndex((p) => p.kind === 'rest' && p.setIndex === 0);
      expect(timed.queue[rest]?.autoAdvance).toBe(true);
      const onWork = started(work, timed);
      expect(reduceTimerRun(onWork, { type: 'finishSet', setIndex: 0 }, timed)).toBe(onWork);
      const onRest = started(rest, timed);
      expect(reduceTimerRun(onRest, { type: 'finishSet', setIndex: 1 }, timed)).toBe(onRest);
    });

    it('moves from a rest-pause stage past the set’s other stages to its rest', () => {
      const plan: TimerLiftPlan[] = [
        {
          lift: 'Bench Press',
          sets: [
            { type: 'work', setLabel: 'Set 1', spec: '8 × 185 lbs', setStyle: 'rest_pause', stages: [{ spec: '3 × 185 lbs', restSeconds: 20 }, { spec: '2 × 185 lbs' }] },
            { type: 'work', setLabel: 'Set 2', spec: '5 × 200 lbs' },
          ],
        },
      ];
      const staged = context({ queue: buildTimerQueue(plan, defaultTimerSettings()), lifts: plan });
      const stageRest = staged.queue.findIndex((p) => p.kind === 'rest' && p.stageRest === true);
      const setRest = staged.queue.findIndex((p) => p.kind === 'rest' && p.setIndex === 0 && p.stageRest !== true);
      expect(stageRest).toBeLessThan(setRest);
      expect(reduceTimerRun(started(stageRest, staged), { type: 'finishSet', setIndex: 0 }, staged)?.idx).toBe(setRest);
    });
  });

  it('ends on end', () => {
    expect(reduce(started(0), [{ type: 'end' }])).toBeNull();
  });

  describe('reanchor', () => {
    it('re-points idx when the phase moved, keeping the clock', () => {
      const ctx = context();
      const run = started(3, ctx);
      const moved = { ...run, idx: 7 };
      const next = reduceTimerRun(moved, { type: 'reanchor' }, ctx);
      expect(next).toEqual({ ...run, idx: 3 });
      expect(next?.on).toBe(run.on);
    });

    it('returns the same run when it is already in place', () => {
      const run = started(2);
      expect(reduceTimerRun(run, { type: 'reanchor' }, context())).toBe(run);
    });

    it('starts the nearest surviving phase, still paused, when its phase is gone', () => {
      const full = context();
      const warmupSet = full.queue.findIndex((p) => p.kind === 'set' && p.set.type === 'warmup');
      const run = { ...started(warmupSet, full), pausedAt: T0 };
      const settings = defaultTimerSettings();
      settings.behavior.skipWarmups = true;
      const skipped = context({ queue: buildTimerQueue(PLAN, settings), now: T0 + 5_000 });
      const next = reduceTimerRun(run, { type: 'reanchor' }, skipped);
      expect(next?.startedAt).toBe(T0 + 5_000);
      expect(next?.pausedAt).toBe(T0 + 5_000);
      expect(next?.on).not.toEqual(run.on);
    });

    it('ends the session when the plan was reordered under the run', () => {
      const run = started(1);
      const other: TimerLiftPlan[] = [{ ...pick(PLAN, 0), lift: 'Squat' }];
      const ctx = context({ queue: buildTimerQueue(other, defaultTimerSettings()) });
      expect(reduceTimerRun(run, { type: 'reanchor' }, ctx)).toBeNull();
    });
  });

  describe('tick', () => {
    it('leaves a phase with time left alone', () => {
      const run = started(0);
      expect(reduceTimerRun(run, { type: 'tick' }, context({ now: T0 + 1_000 }))).toBe(run);
    });

    it('starts the next phase from the instant this one ended, not from now', () => {
      const ctx = context();
      const run = started(0, ctx);
      const endedAt = T0 + pick(ctx.queue, 0).dur * 1000;
      const next = reduceTimerRun(run, { type: 'tick' }, context({ now: endedAt + 300_000 }));
      expect(next).toMatchObject({ idx: 1, startedAt: endedAt });
    });

    it('lets rest count up when countUp is on', () => {
      const ctx = context();
      const rest = indexOf(ctx.queue, 'rest');
      const run = started(rest, ctx);
      const later = T0 + (pick(ctx.queue, rest).dur + 10) * 1000;
      const countUp = context({ now: later, behavior: { countUp: true } });
      expect(reduceTimerRun(run, { type: 'tick' }, countUp)).toBe(run);
      const autoAdvance = context({ now: later, behavior: { countUp: false } });
      expect(reduceTimerRun(run, { type: 'tick' }, autoAdvance)?.idx).toBe(rest + 1);
    });

    it('does nothing while paused', () => {
      const run = { ...started(0), pausedAt: T0 };
      expect(reduceTimerRun(run, { type: 'tick' }, context({ now: T0 + 3_600_000 }))).toBe(run);
    });
  });
});

describe('startedNewPhase', () => {
  it('is true for a start or an advance, false for a pause, a nudge or an idx re-point', () => {
    const run = started(0);
    expect(startedNewPhase(null, run)).toBe(true);
    expect(startedNewPhase(run, reduce(run, [{ type: 'next' }]))).toBe(true);
    expect(startedNewPhase(run, { ...run, pausedAt: T0 })).toBe(false);
    expect(startedNewPhase(run, { ...run, idx: 5 })).toBe(false);
    expect(startedNewPhase(run, null)).toBe(false);
  });
});

describe('activeTimerPhase', () => {
  it('reads the phase through the anchor, not the idx cache', () => {
    const ctx = context();
    const run = { ...started(2, ctx), idx: 0 };
    expect(activeTimerPhase(ctx.queue, run)?.index).toBe(2);
    expect(activeTimerPhase(ctx.queue, null)).toBeNull();
  });
});

describe('timerTickCue', () => {
  const behavior = defaultTimerSettings().behavior;
  const ctx = context();
  const setIndex = indexOf(ctx.queue, 'set');
  const phase = pick(ctx.queue, setIndex);
  const run = started(setIndex, ctx);
  const endAt = T0 + phase.dur * 1000;
  const cue = (now: number, alertedAt: number, isLast = false) =>
    timerTickCue({ phase, run, now, alertedAt, isLast, behavior });

  it('is quiet before the countdown', () => {
    expect(cue(T0, -1)).toEqual({ alertedAt: -1, sound: null, vibrate: null });
  });

  it('ticks once per whole second of the countdown', () => {
    const { countdown, tick } = behavior.sounds[phase.kind];
    expect(countdown).toBeGreaterThan(0);
    const first = cue(endAt - 1_500, -1);
    expect(first).toEqual({ alertedAt: 2, sound: tick, vibrate: null });
    expect(cue(endAt - 1_300, first.alertedAt).sound).toBeNull();
  });

  it('sounds the end once, with a vibration, and the session end on the last phase', () => {
    const end = cue(endAt + 100, 1);
    expect(end).toEqual({ alertedAt: 0, sound: behavior.sounds[phase.kind].end, vibrate: 200 });
    expect(cue(endAt + 300, 0).sound).toBeNull();
    expect(cue(endAt + 100, 1, true).sound).toBe(behavior.done);
  });

  it('settles a phase that ended long ago silently', () => {
    expect(cue(endAt + STALE_CUE_MS + 1, 1)).toEqual({ alertedAt: 0, sound: null, vibrate: null });
  });

  it('vibrates the rest pattern at the end of a rest', () => {
    const rest = indexOf(ctx.queue, 'rest');
    const restPhase = pick(ctx.queue, rest);
    const restRun = started(rest, ctx);
    const result = timerTickCue({
      phase: restPhase,
      run: restRun,
      now: T0 + restPhase.dur * 1000,
      alertedAt: -1,
      isLast: false,
      behavior,
    });
    expect(result.vibrate).toEqual([120, 80, 120]);
  });
});
