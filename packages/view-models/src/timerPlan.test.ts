import { buildTimerQueue, defaultTimerSettings, flattenSets } from '@lifting-logbook/core';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import { emptyFocusDayState } from '@lifting-logbook/types/values';
import type { WorkoutLiftResponse } from '@lifting-logbook/types';
import { NO_DAY_EDITS, type WorkoutDayEdits } from './workoutLogger';
import { focusRowIds, plannedRowIds } from './focusWorkout';
import { timerGrouping, timerPlanForWorkout, timerPositions, toTimerLiftPlans, withDayGroups } from './timerPlan';
import type { TimerPlanInput } from './timerPlan';
import { focusBlock, focusPlan, planGroup, planItem } from './focusPlanFixture.test-support';

function detail(lift: string, overrides: Partial<TimerPlanInput> = {}): TimerPlanInput {
  return {
    lift,
    tm: 200,
    // Required-but-nullable, so the default is explicit rather than inherited.
    activationMovement: undefined,
    plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 150, reps: 5 }],
    ...overrides,
  };
}

describe('toTimerLiftPlans', () => {
  it('formats weights and the training-max caption in the requested unit', () => {
    const [plan] = toTimerLiftPlans([detail('Bench Press')], 'lbs', [], null);

    expect(plan?.lift).toBe('Bench Press');
    expect(plan?.tm).toBe('Training max: 200 lbs');
    expect(plan?.sets).toEqual([{ type: 'work', setLabel: 'Set 1', spec: '150 lbs × 5' }]);
  });

  it('names a complex slot by the complex, not by its complex:<id> key (#1495)', () => {
    const [plan] = toTimerLiftPlans([detail('complex:c-bear', { complex: { name: 'Bear' } })], 'lbs', [], null);
    expect(plan?.lift).toBe('Bear');
  });

  describe('a lift stored under an id (#1811)', () => {
    const CUSTOM = [{ id: 'custom-lift-7f3a', name: 'Landmine Press', classification: 'compound' as const }];

    it('names a custom lift and a catalog lift, keeping the stored lift as the key', () => {
      const plans = toTimerLiftPlans([detail('custom-lift-7f3a'), detail('barbell-row')], 'lbs', CUSTOM, null);
      expect(plans.map(({ lift, name }) => ({ lift, name }))).toEqual([
        { lift: 'custom-lift-7f3a', name: 'Landmine Press' },
        { lift: 'barbell-row', name: 'Barbell Row' },
      ]);
    });

    it('names a focus lift stored under an id', () => {
      const plans = toTimerLiftPlans(
        [detail('Squat')],
        'lbs',
        CUSTOM,
        focusPlan({ groups: [planGroup({ items: [planItem('custom-lift-7f3a')] })] }),
      );
      expect(plans.map((plan) => plan.name)).toEqual(['Squat', 'Landmine Press']);
    });

    it('carries the name onto every phase and up next, and applies an override saved under the stored lift', () => {
      const settings = defaultTimerSettings();
      settings.overrides['custom-lift-7f3a'] = { workSet: 90 };
      const queue = buildTimerQueue(toTimerLiftPlans([detail('custom-lift-7f3a')], 'lbs', CUSTOM, null), settings);

      expect(queue.map((phase) => phase.name)).toEqual(queue.map(() => 'Landmine Press'));
      expect(queue.find((phase) => phase.kind === 'set')?.dur).toBe(90);
      expect(queue.find((phase) => phase.kind === 'prep')?.next).toMatchObject({
        lift: 'custom-lift-7f3a',
        name: 'Landmine Press',
      });
    });
  });

  it('keeps a lift with no planned sets as an empty plan, so positions stay aligned', () => {
    // Position is a lift occurrence's identity for the timer (issue #980): a
    // dropped entry would shift every later lift's `liftIndex` away from the
    // page's own list. An empty plan contributes no phases either way.
    const plans = toTimerLiftPlans(
      [detail('Deadlift', { plannedSets: [] }), detail('Bench Press')],
      'lbs',
      [],
      null,
    );

    expect(plans.map((plan) => [plan.lift, plan.sets.length])).toEqual([
      ['Deadlift', 0],
      ['Bench Press', 1],
    ]);
  });

  // #1741: a planned rest-pause set's mini-sets reach the queue, which times them on their stage rest.
  it("hands the queue a planned staged set's style and stages", () => {
    const plannedSets: TimerPlanInput['plannedSets'] = [
      {
        type: 'work',
        setLabel: 'Set 1',
        weight: 185,
        reps: 8,
        stagePlan: {
          setStyle: 'rest_pause',
          stages: [
            { weight: 185, reps: 3, restSeconds: 20 },
            { weight: 185, reps: null, restSeconds: 20 },
          ],
        },
      },
    ];
    const plans = toTimerLiftPlans([detail('Bench Press', { plannedSets })], 'lbs', [], null);
    expect(plans[0]?.sets[0]).toEqual({
      type: 'work',
      setLabel: 'Set 1',
      spec: '185 lbs × 8',
      setStyle: 'rest_pause',
      stages: [
        { spec: '185 lbs × 3', restSeconds: 20 },
        { spec: '185 lbs × AMRAP', restSeconds: 20 },
      ],
    });
    const queue = buildTimerQueue(plans, defaultTimerSettings());
    expect(queue.filter((p) => p.kind === 'rest' && p.autoAdvance).map((p) => p.dur)).toEqual([20, 20]);
  });

  // A drop set's drops follow with no rest, so the queue times it as one set and needs no stages.
  it("hands the queue none of a planned drop set's stages", () => {
    const plannedSets: TimerPlanInput['plannedSets'] = [
      {
        type: 'work',
        setLabel: 'Set 1',
        weight: 185,
        reps: 8,
        stagePlan: { setStyle: 'drop', stages: [{ weight: 145, reps: null }] },
      },
    ];
    const plans = toTimerLiftPlans([detail('Bench Press', { plannedSets })], 'lbs', [], null);
    expect(plans[0]?.sets[0]).toEqual({ type: 'work', setLabel: 'Set 1', spec: '185 lbs × 8' });
  });

  it('hands the queue a planned group, which it runs round by round (#1744)', () => {
    const sets = [1, 2].map((n) => ({ type: 'work' as const, setLabel: `Set ${n}`, weight: 150, reps: 5 }));
    const plans = toTimerLiftPlans(
      [detail('Bench Press', { group: 'A', plannedSets: sets }), detail('Barbell Row', { group: 'A', plannedSets: sets })],
      'lbs',
      [],
      null,
    );
    expect(plans.map((p) => p.group)).toEqual(['A', 'A']);
    const order = buildTimerQueue(plans, defaultTimerSettings())
      .filter((p) => p.kind === 'set')
      .map((p) => `${p.lift} ${p.set.setLabel}`);
    expect(order).toEqual(['Bench Press Set 1', 'Barbell Row Set 1', 'Bench Press Set 2', 'Barbell Row Set 2']);
  });

  it('starts an interval group’s rounds every interval, and leaves a capped group’s alone (#2066)', () => {
    const sets = [1, 2].map((n) => ({ type: 'work' as const, setLabel: `Set ${n}`, weight: 150, reps: 5 }));
    const every = { kind: 'interval' as const, seconds: 90, rounds: 2 };
    const cap = { kind: 'cap' as const, seconds: 600 };
    const plans = toTimerLiftPlans(
      [
        detail('Bench Press', { group: 'A', groupTiming: every, plannedSets: sets }),
        detail('Barbell Row', { group: 'A', groupTiming: every, plannedSets: sets }),
        detail('Curl', { group: 'B', groupTiming: cap, plannedSets: sets }),
      ],
      'lbs',
      [],
      null,
    );
    expect(plans.map((p) => p.groupInterval)).toEqual([90, 90, undefined]);
  });

  it('runs a work/rest lift on its timing’s work and rest, with no prep, ahead of the presets (#2150)', () => {
    const rounds = [1, 2].map((n) => ({ type: 'work' as const, setLabel: `Round ${n}`, weight: 65, reps: 10 }));
    const tabata = { kind: 'workrest' as const, workSeconds: 20, restSeconds: 10, rounds: 2 };
    const plans = toTimerLiftPlans([detail('Thruster', { group: 'A', groupTiming: tabata, plannedSets: rounds })], 'lbs', [], null);
    expect(plans[0]).toMatchObject({ durations: { prep: 0, workSet: 20, restWork: 10 }, intervals: true, workRest: true });
    const phases = buildTimerQueue(plans, defaultTimerSettings()).map((p) => [p.kind, p.dur]);
    // The lift-change setup time (#3064) still opens it, from the lifter's preset.
    expect(phases).toEqual([
      ['liftChange', 60],
      ['set', 20],
      ['rest', 10],
      ['set', 20],
    ]);
  });

  describe('a pairing kept on the device (#1744)', () => {
    const sets = [1, 2].map((n) => ({ type: 'work' as const, setLabel: `Set ${n}`, weight: 150, reps: 5 }));
    const lifts: WorkoutLiftResponse[] = ['Squat', 'Bench Press', 'Barbell Row'].map((lift) => ({
      lift,
      planned: true,
      sets: [],
    }));
    const pairing: WorkoutDayEdits = {
      ...NO_DAY_EDITS,
      pairings: [{ label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] }],
    };
    const setOrder = (plans: readonly TimerLiftPlan[]) =>
      buildTimerQueue(plans, defaultTimerSettings())
        .filter((p) => p.kind === 'set')
        .map((p) => `${p.lift} ${p.set.setLabel}`);

    it('groups the paired lifts, so the timer runs them round by round', () => {
      const plans = toTimerLiftPlans(lifts.map((l) => detail(l.lift, { plannedSets: sets })), 'lbs', [], null);
      const grouped = withDayGroups(plans, timerGrouping(lifts, null), pairing);

      expect(grouped.map((p) => p.group)).toEqual([undefined, 'A', 'A']);
      expect(setOrder(grouped).slice(2)).toEqual([
        'Bench Press Set 1',
        'Barbell Row Set 1',
        'Bench Press Set 2',
        'Barbell Row Set 2',
      ]);
      // With no pairing the lifts run one after another.
      expect(withDayGroups(plans, timerGrouping(lifts, null), NO_DAY_EDITS).map((p) => p.group)).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    });

    it('finds the paired lifts where focus work moved them', () => {
      const focus = focusPlan({ dayState: { ...emptyFocusDayState(), placement: 'before' } });
      const plans = toTimerLiftPlans(lifts.map((l) => detail(l.lift, { plannedSets: sets })), 'lbs', [], focus);
      const grouped = withDayGroups(plans, timerGrouping(lifts, focus), pairing);

      expect(grouped.map((p) => [p.lift, p.group])).toEqual([
        ['Lateral Raise', undefined],
        ['Face Pull', undefined],
        ['Squat', undefined],
        ['Bench Press', 'A'],
        ['Barbell Row', 'A'],
      ]);
    });
  });

  // The logger's ▶ starts the timer at a set by the lift's place in this plan (#2709).
  describe('timerPositions', () => {
    const lifts: WorkoutLiftResponse[] = [
      { lift: 'Squat', planned: true, sets: [] },
      { lift: 'Bench Press', planned: true, sets: [] },
      { lift: 'Squat', occurrence: 1, planned: true, sets: [] },
    ];
    // Each position names the plan entry for its lift, whatever the order.
    const placed = (positions: Record<string, number>, plans: readonly TimerLiftPlan[]) =>
      Object.entries(positions).map(([key, index]) => [key, plans[index]?.lift]);

    it('places each occurrence of a lift at its own entry', () => {
      const positions = timerPositions(lifts, null);
      expect(positions).toEqual({ '0:Squat': 0, '0:Bench Press': 1, '1:Squat': 2 });
    });

    it('places the planned lifts after focus work moved ahead of them, and the focus lifts by name', () => {
      const focus = focusPlan({ dayState: { ...emptyFocusDayState(), placement: 'before' } });
      const plans = toTimerLiftPlans(lifts.map((l) => detail(l.lift)), 'lbs', [], focus);
      const positions = timerPositions(lifts, focus);

      expect(positions).toMatchObject({ '0:Lateral Raise': 0, '0:Face Pull': 1, '0:Squat': 2, '1:Squat': 4 });
      expect(placed(positions, plans)).toEqual([
        ['0:Squat', 'Squat'],
        ['0:Bench Press', 'Bench Press'],
        ['1:Squat', 'Squat'],
        ['0:Lateral Raise', 'Lateral Raise'],
        ['0:Face Pull', 'Face Pull'],
      ]);
    });
  });

  it('omits the training-max caption when there is no training max', () => {
    const [plan] = toTimerLiftPlans([detail('Bench Press', { tm: 0 })], 'lbs', [], null);
    expect(plan?.tm).toBeUndefined();
  });

  describe('classification', () => {
    it('classifies built-in lifts with no custom-lift list at all', () => {
      // The two roles side by side, from one call: a mapper that hard-coded
      // either answer would satisfy half of this and fail the other half.
      const plans = toTimerLiftPlans([detail('Squat'), detail('Cable Curls')], 'lbs', [], null);

      expect(plans.map((plan) => [plan.lift, plan.classification])).toEqual([
        ['Squat', 'compound'],
        ['Cable Curls', 'accessory'],
      ]);
    });

    it('classifies a lift named the way a custom program names it', () => {
      // ProgramEditor's exercise picker is built from `LIFT_CATALOG.map(l => l.name)`
      // and stores the selection verbatim, so a custom program's lifts arrive here
      // as catalog display names — a different vocabulary from the built-in
      // templates' slot names, and the one the first implementation missed
      // entirely for 15 of 23 lifts.
      const plans = toTimerLiftPlans(
        [detail('Cable Curl'), detail('Lateral Raise'), detail('Back Squat')],
        'lbs',
        [],
        null,
      );

      expect(plans.map((plan) => [plan.lift, plan.classification])).toEqual([
        ['Cable Curl', 'accessory'],
        ['Lateral Raise', 'accessory'],
        ['Back Squat', 'compound'],
      ]);
    });

    it('classifies a custom lift from the list it is given', () => {
      const plans = toTimerLiftPlans([detail('Sissy Squat')], 'lbs', [
        { name: 'Sissy Squat', classification: 'accessory' },
      ], null);

      expect(plans[0]?.classification).toBe('accessory');
    });

    it('leaves an unknown lift unclassified rather than dropping it', () => {
      // `undefined` is "no opinion" — the timer falls through to its preset.
      // Dropping the lift instead would silently remove it from the session.
      const plans = toTimerLiftPlans([detail('Zercher Good Morning')], 'lbs', [], null);

      expect(plans).toHaveLength(1);
      expect(plans[0]?.classification).toBeUndefined();
    });

    it('still classifies built-ins when the custom-lift list is empty', () => {
      // The shape the pages fall back to when their /lifts/custom fetch fails.
      // Paired with the success-path assertions above so this cannot be the only
      // covered branch — a fallback that quietly disabled classification
      // altogether would pass a test that asserted structure alone.
      const plans = toTimerLiftPlans([detail('Cable Curls')], 'lbs', [], null);

      expect(plans[0]?.classification).toBe('accessory');
    });
  });

  describe('focus work (#1060)', () => {
    const planned = [detail('Squat'), detail('Bench Press')];

    function order(plans: readonly TimerLiftPlan[]): string[] {
      return plans.map((plan) => plan.lift);
    }

    it('queues focus lifts after the planned lifts by default', () => {
      const plans = toTimerLiftPlans(planned, 'lbs', [], focusPlan());
      expect(order(plans)).toEqual(['Squat', 'Bench Press', 'Lateral Raise', 'Face Pull']);
    });

    it('queues them first when focus work goes before', () => {
      const plans = toTimerLiftPlans(
        planned,
        'lbs',
        [],
        focusPlan({ dayState: { ...emptyFocusDayState(), placement: 'before' } }),
      );
      expect(order(plans)).toEqual(['Lateral Raise', 'Face Pull', 'Squat', 'Bench Press']);
    });

    it('interleaves them, and follows a saved order', () => {
      const interleaved = toTimerLiftPlans(
        planned,
        'lbs',
        [],
        focusPlan({ dayState: { ...emptyFocusDayState(), placement: 'interleave' } }),
      );
      expect(order(interleaved)).toEqual(['Squat', 'Lateral Raise', 'Bench Press', 'Face Pull']);

      const [squat, bench] = plannedRowIds(['Squat', 'Bench Press']);
      const [raise, pull] = focusRowIds('b-shoulders', ['Lateral Raise', 'Face Pull']);
      const saved = toTimerLiftPlans(
        planned,
        'lbs',
        [],
        focusPlan({
          dayState: { ...emptyFocusDayState(), placement: 'interleave', order: [pull ?? '', squat ?? '', raise ?? '', bench ?? ''] },
        }),
      );
      expect(order(saved)).toEqual(['Face Pull', 'Squat', 'Lateral Raise', 'Bench Press']);
    });

    it('keeps a superset together when interleaving, in the plan and in the sets it runs (#2462)', () => {
      const sets = [1, 2].map((n) => ({ type: 'work' as const, setLabel: `Set ${n}`, weight: 150, reps: 5 }));
      const superset = ['Squat', 'Deadlift'].map((lift) => detail(lift, { group: 'A', plannedSets: sets }));
      const plans = toTimerLiftPlans(
        superset,
        'lbs',
        [],
        focusPlan({ dayState: { ...emptyFocusDayState(), placement: 'interleave' } }),
      );
      expect(order(plans)).toEqual(['Squat', 'Deadlift', 'Lateral Raise', 'Face Pull']);
      expect(flattenSets(plans, false).slice(0, 5).map((set) => set.lift)).toEqual([
        'Squat',
        'Deadlift',
        'Squat',
        'Deadlift',
        'Lateral Raise',
      ]);
    });

    it('keeps the order of each focus block and of its lifts', () => {
      const plans = toTimerLiftPlans(
        planned,
        'lbs',
        [],
        focusPlan({
          groups: [
            planGroup({ items: [planItem('Lateral Raise'), planItem('Face Pull')] }),
            planGroup({ block: focusBlock({ id: 'b-biceps', area: 'Biceps' }), items: [planItem('Hammer Curl', 2)] }),
          ],
        }),
      );
      expect(order(plans)).toEqual(['Squat', 'Bench Press', 'Lateral Raise', 'Face Pull', 'Hammer Curl']);
    });

    it('gives a focus lift its focus block’s timer, its sets and its prescription', () => {
      const plans = toTimerLiftPlans(
        planned,
        'lbs',
        [],
        focusPlan({
          groups: [planGroup({ block: focusBlock({ timer: { prep: 5, set: 40, rest: 75 } }), items: [planItem('Lateral Raise', 2)] })],
        }),
      );
      expect(plans[2]).toEqual({
        lift: 'Lateral Raise',
        name: 'Lateral Raise',
        classification: 'accessory',
        durations: { prep: 5, workSet: 40, restWork: 75 },
        sets: [
          { type: 'work', setLabel: 'Set 1', spec: '10–12 reps @ 25 lbs' },
          { type: 'work', setLabel: 'Set 2', spec: '10–12 reps @ 25 lbs' },
        ],
      });
      // Planned lifts bring no durations of their own: they stay on the lifter's settings.
      expect(plans[0]?.durations).toBeUndefined();
    });

    it('times each focus lift with its own focus block’s timer in the built queue', () => {
      const plans = toTimerLiftPlans(
        [detail('Squat')],
        'lbs',
        [],
        focusPlan({
          groups: [
            planGroup({ block: focusBlock({ timer: { prep: 5, set: 40, rest: 75 } }), items: [planItem('Lateral Raise', 2)] }),
            planGroup({
              block: focusBlock({ id: 'b-biceps', area: 'Biceps', timer: { prep: 0, set: 30, rest: 45 } }),
              items: [planItem('Hammer Curl', 1)],
            }),
          ],
        }),
      );
      const queue = buildTimerQueue(plans, defaultTimerSettings());
      const phases = (lift: string) => queue.filter((p) => p.lift === lift).map((p) => [p.kind, p.dur]);

      // Each focus lift is a lift change, so the preset's setup time (#3064) opens it.
      expect(phases('Lateral Raise')).toEqual([
        ['liftChange', 60],
        ['prep', 5],
        ['set', 40],
        ['rest', 75],
        ['prep', 5],
        ['set', 40],
        ['rest', 75],
      ]);
      // A zero prep omits the Prepare phase; the lift change still opens the lift, and the session ends
      // on the last set.
      expect(phases('Hammer Curl')).toEqual([
        ['liftChange', 60],
        ['set', 30],
      ]);
      // Each phase carries the lift's place in the plan, so the details page's rows find it.
      expect(queue.filter((p) => p.lift === 'Hammer Curl').map((p) => p.liftIndex)).toEqual([2, 2]);
    });

    it('is the planned lifts alone for a day with no focus work', () => {
      expect(order(toTimerLiftPlans(planned, 'lbs', [], null))).toEqual(['Squat', 'Bench Press']);
    });
  });
});

describe('timerPlanForWorkout (#3110)', () => {
  const reads = {
    workout: { week: 1, lifts: [] as WorkoutLiftResponse[] },
    specs: [],
    maxes: [{ lift: 'Bench Press', weight: 135, dateUpdated: '2026-10-01' }],
    progressions: [],
    complexes: [],
    unit: 'lbs' as const,
    customLifts: [],
    bodyWeight: null,
    focus: null,
  };
  const work = (plan: TimerLiftPlan | undefined) =>
    plan?.sets.filter((s) => s.type === 'work').map((s) => s.spec);

  it('folds a logged focus lift back out, taking its progression with it', () => {
    // The focus lift's logged sets come first, as an extra lift; Bench Press plans by the double
    // progression at index 1, which must stay with it once the extra lift is folded out.
    const focus = focusPlan({ plannedLifts: ['Bench Press'] });
    const loggedFocus = focus.groups[0]?.items[0]?.lift;
    if (loggedFocus === undefined) throw new Error('the fixture has no focus lift');
    const kept = [{ lift: 'Bench Press', planned: true, sets: [] }] as WorkoutLiftResponse[];
    const { lifts, positions, grouping } = timerPlanForWorkout({
      ...reads,
      workout: {
        week: 1,
        lifts: [{ lift: loggedFocus, planned: false, sets: [{ setNum: 1, weight: 20, reps: 12 }] }, ...kept] as WorkoutLiftResponse[],
      },
      progressions: [
        undefined,
        {
          rule: { type: 'double', repsLow: 8, repsHigh: 12, increment: 5 },
          lastSession: { date: '2026-10-20', reps: [10, 9] },
        },
      ],
      focus,
    });

    expect(lifts.filter((plan) => plan.lift === loggedFocus)).toHaveLength(1);
    expect(work(lifts.find((plan) => plan.lift === 'Bench Press'))).toEqual(['135 lbs × 10', '135 lbs × 9']);
    expect(positions['0:Bench Press']).toBe(lifts.findIndex((plan) => plan.lift === 'Bench Press'));
    // Grouped from the lifts it kept, not the folded-out one.
    expect(grouping).toEqual(timerGrouping(kept, focus));
  });

  it('gives a bodyweight lift the day’s weigh-in', () => {
    const { lifts } = timerPlanForWorkout({
      ...reads,
      workout: { week: 1, lifts: [{ lift: 'Dip', planned: true, sets: [] }] as WorkoutLiftResponse[] },
      maxes: [{ lift: 'Dip', weight: 225, dateUpdated: '2026-10-01' }],
      progressions: [{ rule: { type: 'double', repsLow: 8, repsHigh: 12, increment: 5 } }],
      bodyWeight: 180,
    });
    // 225 total on a 180 lb lifter is 45 added, which a lift without the weigh-in can't say.
    expect(work(lifts[0])?.[0]).toContain('45');
  });
});
