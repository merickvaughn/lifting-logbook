import {
  buildTimerQueue,
  defaultTimerSettings,
  normalizeTimerSettings,
  comparePhaseKeys,
  doneThroughIndex,
  flattenSets,
  groupPlaceLabel,
  isTimerPhaseKey,
  phaseKey,
  phaseSubject,
  queueRowDetail,
  reanchorIndex,
} from '@src/core';
import type { TimerLiftPlan, TimerPhase, TimerSettings } from '@src/core';
import { settingsWithoutLiftChange } from '../../support/timerFixtures';

/**
 * A group's lifts timed round by round (#1744): each member's set *k* right after the one before it
 * with no rest, one rest after each round (the longest work rest among its members), and a run
 * persisted in the middle of a group resumes where it was.
 */

const work = (n: number, spec: string) =>
  Array.from({ length: n }, (_, k) => ({ type: 'work' as const, setLabel: `Set ${k + 1}`, spec }));

/** Bench and Row as superset A, with Squat between them in the plan and Curl after. */
function plan(): TimerLiftPlan[] {
  return [
    {
      lift: 'Bench Press',
      group: 'A',
      sets: [{ type: 'warmup', setLabel: 'Warm-up 1', spec: '5 × 95 lbs' }, ...work(3, '5 × 185 lbs')],
    },
    { lift: 'Squat', sets: work(1, '5 × 225 lbs') },
    // Two sets to Bench's three: it drops out of round 3.
    { lift: 'Barbell Row', group: 'A', durations: { restWork: 150 }, sets: work(2, '8 × 135 lbs') },
    { lift: 'Curl', sets: work(1, '10 × 40 lbs') },
  ];
}

/** The default settings with no prep, so the queue reads set, rest, set, … */
function settings(prep = 0): TimerSettings {
  const base = settingsWithoutLiftChange();
  const active = base.presets[base.preset];
  if (!active) throw new Error(`no preset named ${base.preset}`);
  return { ...base, presets: { ...base.presets, [base.preset]: { ...active, prep, restWork: 90 } } };
}

const describePhase = (p: TimerPhase) => `${p.kind} ${p.lift} ${p.set.setLabel}${p.kind === 'rest' ? ` ${p.dur}` : ''}`;

describe('flattenSets with a group (#1744)', () => {
  it('puts the group where its first lift is: warm-ups first, then round by round', () => {
    const flat = flattenSets(plan(), false).map((s) => `${s.lift} ${s.set.setLabel} r${s.round ?? '-'}`);
    expect(flat).toEqual([
      'Bench Press Warm-up 1 r0',
      'Bench Press Set 1 r1',
      'Barbell Row Set 1 r1',
      'Bench Press Set 2 r2',
      'Barbell Row Set 2 r2',
      'Bench Press Set 3 r3',
      'Squat Set 1 r-',
      'Curl Set 1 r-',
    ]);
  });

  it('opens each member once, at its first timed set', () => {
    const flat = flattenSets(plan(), true);
    expect(flat.filter((s) => s.firstOfLift).map((s) => s.lift)).toEqual(['Bench Press', 'Barbell Row', 'Squat', 'Curl']);
  });

  it('groups nothing when only one lift has the label', () => {
    const lone = plan().map((l) => (l.lift === 'Barbell Row' ? { ...l, group: 'B' } : l));
    expect(flattenSets(lone, true).map((s) => s.lift)).toEqual([
      'Bench Press',
      'Bench Press',
      'Bench Press',
      'Squat',
      'Barbell Row',
      'Barbell Row',
      'Curl',
    ]);
  });
});

describe('buildTimerQueue with a group (#1744)', () => {
  const queue = buildTimerQueue(plan(), settings());

  it('runs the members back to back with one rest per round, the longest member rest', () => {
    expect(queue.map(describePhase)).toEqual([
      'set Bench Press Warm-up 1',
      `rest Bench Press Warm-up 1 ${settingsWithoutLiftChange().presets[settingsWithoutLiftChange().preset]?.restWarmup}`,
      'set Bench Press Set 1',
      'set Barbell Row Set 1',
      // Row's own 150 s is longer than the preset's 90 s, so the round rests 150.
      'rest Barbell Row Set 1 150',
      'set Bench Press Set 2',
      'set Barbell Row Set 2',
      'rest Barbell Row Set 2 150',
      // Round 3 has only Bench, which rests its own 90.
      'set Bench Press Set 3',
      'rest Bench Press Set 3 90',
      'set Squat Set 1',
      'rest Squat Set 1 90',
      'set Curl Set 1',
    ]);
  });

  it('keeps each member’s prep between the members', () => {
    const withPrep = buildTimerQueue(plan(), settings(10)).map((p) => `${p.kind} ${p.lift} ${p.set.setLabel}`);
    const round1 = withPrep.indexOf('prep Bench Press Set 1');
    expect(withPrep.slice(round1, round1 + 5)).toEqual([
      'prep Bench Press Set 1',
      'set Bench Press Set 1',
      'prep Barbell Row Set 1',
      'set Barbell Row Set 1',
      'rest Barbell Row Set 1',
    ]);
  });

  it('marks a member’s set done once the next member starts', () => {
    const rowSet = queue.findIndex((p) => p.kind === 'set' && p.lift === 'Barbell Row' && p.set.setLabel === 'Set 1');
    const benchSet = queue.findIndex((p) => p.kind === 'set' && p.lift === 'Bench Press' && p.set.setLabel === 'Set 1');
    expect(doneThroughIndex(queue[rowSet])).toBe(queue[benchSet]?.setIndex);
  });
});

describe('the phase order and resume with a group (#1744)', () => {
  const queue = buildTimerQueue(plan(), settings(10));

  it('orders the keys as the queue emits them', () => {
    const keys = queue.map(phaseKey);
    const sorted = [...keys].sort(comparePhaseKeys);
    expect(sorted).toEqual(keys);
  });

  it('resumes on the same phase in the middle of a round', () => {
    const rowPrep = queue.findIndex((p) => p.kind === 'prep' && p.lift === 'Barbell Row' && p.set.setLabel === 'Set 2');
    const persisted = JSON.parse(JSON.stringify(phaseKey(queue[rowPrep] as TimerPhase))) as unknown;
    expect(isTimerPhaseKey(persisted)).toBe(true);
    const rebuilt = buildTimerQueue(plan(), settings(10));
    expect(reanchorIndex(rebuilt, persisted as ReturnType<typeof phaseKey>)).toEqual({ index: rowPrep, exact: true });
  });

  it('resumes a run persisted before the lifts were grouped on the same set', () => {
    const rowPrep = queue.findIndex((p) => p.kind === 'prep' && p.lift === 'Barbell Row' && p.set.setLabel === 'Set 2');
    const ungrouped = buildTimerQueue(
      plan().map(({ group: _group, ...lift }) => lift),
      settings(10),
    );
    const before = phaseKey(ungrouped.find((p) => p.kind === 'prep' && p.lift === 'Barbell Row' && p.set.setLabel === 'Set 2') as TimerPhase);
    expect(before).not.toHaveProperty('round');
    expect(reanchorIndex(queue, before)).toEqual({ index: rowPrep, exact: true });
  });

  it('advances to the next member, not to the next lift, when the phase it was on is gone', () => {
    const rowPrep = queue.findIndex((p) => p.kind === 'prep' && p.lift === 'Barbell Row' && p.set.setLabel === 'Set 1');
    const noPrep = buildTimerQueue(plan(), settings(0));
    const { index, exact } = reanchorIndex(noPrep, phaseKey(queue[rowPrep] as TimerPhase));
    expect(exact).toBe(false);
    expect(noPrep[index]).toMatchObject({ kind: 'set', lift: 'Barbell Row', set: { setLabel: 'Set 1' } });
  });

  it('resumes a run saved on a rest the grouping removed at the same set, not at round 1', () => {
    const ungrouped = buildTimerQueue(
      plan().map(({ group: _group, ...lift }) => lift),
      settings(10),
    );
    const benchRest = ungrouped.find((p) => p.kind === 'rest' && p.lift === 'Bench Press' && p.set.setLabel === 'Set 2') as TimerPhase;
    const saved = phaseKey(benchRest);
    expect(saved).not.toHaveProperty('lead');
    expect(queue.some((p) => p.kind === 'rest' && p.lift === 'Bench Press' && p.set.setLabel === 'Set 2')).toBe(false);
    const { index, exact } = reanchorIndex(queue, saved);
    expect(exact).toBe(false);
    expect(queue[index]).toMatchObject({ kind: 'prep', lift: 'Barbell Row', set: { setLabel: 'Set 2' } });
  });

  it('resumes a grouped key in an ungrouped queue on the same set, not past the lead’s later sets', () => {
    const rowPrep = queue.find((p) => p.kind === 'prep' && p.lift === 'Barbell Row' && p.set.setLabel === 'Set 1') as TimerPhase;
    const saved = phaseKey(rowPrep);
    expect(saved).toMatchObject({ lead: 0, round: 1 });
    // No prep now, so the saved phase is gone from the ungrouped queue.
    const ungrouped = buildTimerQueue(
      plan().map(({ group: _group, ...lift }) => lift),
      settings(0),
    );
    const { index, exact } = reanchorIndex(ungrouped, saved);
    expect(exact).toBe(false);
    expect(ungrouped[index]).toMatchObject({ kind: 'set', lift: 'Barbell Row', set: { setLabel: 'Set 1' } });
  });

  it('refuses a stored key with only half of a group’s place', () => {
    const key = phaseKey(queue[3] as TimerPhase);
    expect(isTimerPhaseKey({ ...key, round: undefined })).toBe(false);
    expect(isTimerPhaseKey({ ...key, lead: -1 })).toBe(false);
  });
});

describe('naming a group in the timer (#1876)', () => {
  it('names the group and round on grouped phases, and gives a round rest to the group', () => {
    const queue = buildTimerQueue(plan(), settings());
    const place = queue.map((p) => `${p.kind} ${phaseSubject(p)} | ${groupPlaceLabel(p) ?? '-'}`);
    expect(place.slice(0, 5)).toEqual([
      'set Bench Press | -',
      'rest Bench Press | -',
      'set Bench Press | Superset A · Round 1 of 3',
      'set Barbell Row | Superset A · Round 1 of 3',
      'rest Superset A (Bench Press + Barbell Row) | Superset A · Round 1 of 3',
    ]);
    expect(queue.find((p) => p.lift === 'Squat')?.groupTitle).toBeUndefined();
    const roundRest = queue.find((p) => p.kind === 'rest' && p.round === 2);
    expect(roundRest && queueRowDetail(roundRest)).toBe(' · Round 2 of 3');
  });

  it('calls a group of three or more a circuit', () => {
    const lifts: TimerLiftPlan[] = ['Bench Press', 'Barbell Row', 'Curl'].map((lift) => ({
      lift,
      group: 'B',
      sets: work(1, '5 × 100 lbs'),
    }));
    expect(buildTimerQueue(lifts, settings())[0]?.groupTitle).toBe('Circuit B');
  });
});

describe('the time between lifts in a group (#1886)', () => {
  const withGap = (seconds: number): TimerSettings => {
    const base = settings();
    return { ...base, behavior: { ...base.behavior, groupGap: seconds } };
  };

  it('defaults to none, leaving the queue as it was', () => {
    expect(defaultTimerSettings().behavior.groupGap).toBe(0);
    expect(normalizeTimerSettings({}).behavior.groupGap).toBe(0);
    expect(buildTimerQueue(plan(), withGap(0))).toEqual(buildTimerQueue(plan(), settings()));
  });

  it('times it between the lifts of a round, not after the round or between ungrouped lifts', () => {
    const queue = buildTimerQueue(plan(), withGap(20));
    expect(queue.map(describePhase)).toEqual([
      'set Bench Press Warm-up 1',
      'rest Bench Press Warm-up 1 90',
      'set Bench Press Set 1',
      'rest Bench Press Set 1 20',
      'set Barbell Row Set 1',
      'rest Barbell Row Set 1 150',
      'set Bench Press Set 2',
      'rest Bench Press Set 2 20',
      'set Barbell Row Set 2',
      'rest Barbell Row Set 2 150',
      'set Bench Press Set 3',
      // Round 3 holds only Bench Press, so its rest is Bench Press's.
      'rest Bench Press Set 3 90',
      'set Squat Set 1',
      'rest Squat Set 1 90',
      'set Curl Set 1',
    ]);
    const gap = queue[3] as TimerPhase;
    expect(gap).toMatchObject({ label: 'Between lifts', autoAdvance: true, groupGap: true });
    // The lift's own rest, not the round's: it names the lift and no round.
    expect(phaseSubject(gap)).toBe('Bench Press');
    expect(queueRowDetail(gap)).toBe(' → Barbell Row');
    // The set before it is done once it starts, as any rest after a set.
    expect(doneThroughIndex(gap)).toBe(gap.setIndex);
  });

  it('keeps a stored value, and refuses one that isn’t a duration', () => {
    expect(normalizeTimerSettings({ behavior: { groupGap: 30 } }).behavior.groupGap).toBe(30);
    expect(normalizeTimerSettings({ behavior: { groupGap: -5 } }).behavior.groupGap).toBe(0);
  });
});

describe('buildTimerQueue with an interval group (#2066)', () => {
  /** Bench and Row as superset A, a round every 120 s, each set 30 s, then Curl. */
  function intervalPlan(gap = 0): { plan: TimerLiftPlan[]; settings: TimerSettings } {
    const s = settings();
    const base = s.presets[s.preset];
    if (!base) throw new Error('no preset');
    return {
      plan: [
        { lift: 'Bench Press', group: 'A', groupInterval: 120, sets: work(2, '5 × 185 lbs') },
        { lift: 'Barbell Row', group: 'A', groupInterval: 120, sets: work(2, '8 × 135 lbs') },
        { lift: 'Curl', sets: work(1, '10 × 40 lbs') },
      ],
      settings: {
        ...s,
        presets: { ...s.presets, [s.preset]: { ...base, workSet: 30 } },
        behavior: { ...s.behavior, groupGap: gap },
      },
    };
  }

  it('rests each round for what its sets leave of the interval, and moves on by itself', () => {
    const { plan: p, settings: st } = intervalPlan();
    const rests = buildTimerQueue(p, st)
      .filter((phase) => phase.kind === 'rest')
      .map((phase) => [phase.label, phase.lift, phase.set.setLabel, phase.dur, phase.autoAdvance === true]);
    expect(rests).toEqual([
      // Two 30 s sets leave 60 s of the 120 s interval, and the next round starts on its own.
      ['Every 120 seconds: next round starts by itself', 'Barbell Row', 'Set 1', 60, true],
      // The last round leads into Curl, so it rests as any other group's last round does.
      ['Rest', 'Barbell Row', 'Set 2', st.presets[st.preset]?.restWork, false],
    ]);
  });

  it('leaves a lift’s activation out of its round', () => {
    const { plan: p, settings: st } = intervalPlan();
    // An activation with no warm-ups opens on the lift's first work set, inside round 1.
    const withActivation = p.map((lift) => (lift.lift === 'Bench Press' ? { ...lift, activation: 'Band Pull-Apart' } : lift));
    const queue = buildTimerQueue(withActivation, st);
    expect(queue.some((phase) => phase.kind === 'activation')).toBe(true);
    const roundRest = queue.find((phase) => phase.label === 'Every 120 seconds: next round starts by itself');
    expect(roundRest?.dur).toBe(120 - 30 - 30);
  });

  it('counts the time between lifts as part of the round', () => {
    const { plan: p, settings: st } = intervalPlan(15);
    const roundRest = buildTimerQueue(p, st).find((phase) => phase.label === 'Every 120 seconds: next round starts by itself');
    expect(roundRest?.dur).toBe(120 - 30 - 15 - 30);
  });

  it('rests nothing when the sets take the whole interval', () => {
    const { plan: p, settings: st } = intervalPlan();
    const long = p.map((lift) => (lift.group ? { ...lift, groupInterval: 50 } : lift));
    const roundRest = buildTimerQueue(long, st).find((phase) => phase.label === 'Every 50 seconds: next round starts now');
    expect(roundRest).toMatchObject({ dur: 0, autoAdvance: true });
  });
});
