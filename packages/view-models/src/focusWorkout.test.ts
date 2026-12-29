import { STANDARD_DURATIONS } from '@lifting-logbook/core';
import type { FocusPlacement, FocusPlanGroupResponse } from '@lifting-logbook/types';
import { focusBlock, planGroup, planItem, poolEntry } from './focusPlanFixture.test-support';
import {
  deloadGroupNote,
  deloadNote,
  describePrescription,
  focusRowIds,
  groupOverlapNote,
  formatClock,
  interleavedOrder,
  moveRow,
  plannedRowGroups,
  insteadNote,
  overlapNote,
  plannedRowIds,
  plannedSeconds,
  prescribedSet,
  setSpec,
  skipReason,
  timerHint,
  workoutOrder,
} from './focusWorkout';

describe('describePrescription', () => {
  it('words a double-progression range, with the last session when there is one', () => {
    expect(
      describePrescription(
        { progression: 'double', sets: 3, repsLow: 10, repsHigh: 12, weight: 25, lastReps: [12, 11, 10], progressed: false },
        'lbs',
      ),
    ).toEqual({
      summary: '3 × 10–12',
      perSet: '10–12 reps @ 25 lbs',
      hint: 'Last time: 12, 11, 10. Hit 12 on every set and the weight goes up next time.',
    });
  });

  it('says the weight went up once every last rep reached the top (#1213)', () => {
    expect(
      describePrescription(
        { progression: 'double', sets: 3, repsLow: 10, repsHigh: 12, weight: 27.5, lastReps: [12, 12, 12], progressed: true },
        'lbs',
      ).hint,
    ).toBe('Last time: 12, 12, 12. Every set hit 12, so the weight is up: start at 10.');
  });

  it('collapses a one-number range and drops the last-time note without history', () => {
    const text = describePrescription(
      { progression: 'double', sets: 2, repsLow: 15, repsHigh: 15, weight: 20, lastReps: null, progressed: false },
      'lbs',
    );
    expect(text.summary).toBe('2 × 15');
    expect(text.hint).toBe('Hit 15 on every set and the weight goes up next time.');
  });

  it('words manual, percent-of-training-max and RPE prescriptions', () => {
    expect(describePrescription({ progression: 'manual', sets: 3, reps: 12, weight: 30 }, 'lbs').summary).toBe('3 × 12');
    expect(
      describePrescription({ progression: 'percent_wave', sets: 3, reps: 10, weight: 25, percent: 65, trainingMax: 40 }, 'lbs'),
    ).toEqual({ summary: '3 × 10 @ 65%', perSet: '10 reps @ 25 lbs', hint: '65% of a 40 lbs training max.' });
    expect(describePrescription({ progression: 'rpe', sets: 3, reps: 12, rpe: 9, repsInReserve: 1 }, 'lbs')).toEqual({
      summary: '3 × 12 @ RPE 9',
      perSet: '12 reps @ RPE 9',
      hint: 'Pick a weight that leaves about 1 rep in reserve.',
    });
    expect(describePrescription({ progression: 'rpe', sets: 3, reps: 12, rpe: 8, repsInReserve: 2 }, 'lbs').hint).toBe(
      'Pick a weight that leaves about 2 reps in reserve.',
    );
  });

  it('shows weights in the lifter’s unit', () => {
    expect(describePrescription({ progression: 'manual', sets: 1, reps: 10, weight: 22.05, }, 'kg').perSet).toBe('10 reps @ 10 kg');
    // A hold has no weight until the lifter sets one (#2306).
    expect(describePrescription({ progression: 'manual', sets: 3, reps: 1, weight: 0 }, 'lbs')).toEqual({
      summary: '3 × 1 rep',
      perSet: '1 rep',
      hint: 'Fixed prescription. For a hold or a carry, 1 rep is one timed effort.',
    });
    expect(describePrescription({ progression: 'manual', sets: 3, reps: 8, weight: 0 }, 'lbs')).toMatchObject({ summary: '3 × 8', perSet: '8 reps' });
    const pushUps = { progression: 'double', sets: 3, repsLow: 15, repsHigh: 20, weight: 0, lastReps: null, progressed: false } as const;
    expect(describePrescription(pushUps, 'lbs')).toMatchObject({ summary: '3 × 15–20', perSet: '15–20 reps' });
  });
});

describe('timer copy', () => {
  it('formats m:ss and the focus block’s timer', () => {
    expect(formatClock(5)).toBe('0:05');
    expect(formatClock(90)).toBe('1:30');
    expect(timerHint({ prep: 10, set: 45, rest: 60 })).toBe('Timer: 0:10 setup · 0:45 set · 1:00 rest.');
  });
});

describe('plannedSeconds', () => {
  it('counts prep, the set and its rest on the Standard preset', () => {
    const d = STANDARD_DURATIONS;
    expect(plannedSeconds([{ type: 'warmup' }, { type: 'work' }])).toBe(
      d.prep + d.warmupSet + d.restWarmup + d.prep + d.workSet + d.restWork,
    );
    expect(plannedSeconds([])).toBe(0);
  });
});

function group(overrides: Partial<FocusPlanGroupResponse> = {}): FocusPlanGroupResponse {
  return planGroup({ overlap: { lifts: ['Overhead Press', 'Dips'], mode: 'reduce' }, ...overrides });
}

describe('skipReason and overlapNote', () => {
  const asStored = (lift: string) => lift;

  it('words each skip reason', () => {
    expect(skipReason({ lift: 'A', reason: 'rule', detail: 'Overhead Press' }, 'Shoulders', asStored)).toBe(
      'your rule: Overhead Press is planned',
    );
    expect(skipReason({ lift: 'A', reason: 'rotation', detail: '' }, 'Shoulders', asStored)).toBe(
      'rotation, up on another day',
    );
    expect(skipReason({ lift: 'A', reason: 'fixed', detail: 'Lateral Raise' }, 'Shoulders', asStored)).toBe(
      'fixed mode uses Lateral Raise',
    );
    expect(skipReason({ lift: 'A', reason: 'overlap', detail: 'Overhead Press' }, 'Shoulders', asStored)).toBe(
      'Overhead Press already trains shoulders',
    );
    expect(skipReason({ lift: 'A', reason: 'deload', detail: '' }, 'Shoulders', asStored)).toBe('deload week');
  });

  it('words a reason this build does not know, rather than throwing (#2234)', () => {
    // As a newer API's response reaches an older bundle: parsed JSON, not a typed value.
    const fromNewerApi = JSON.parse('{"lift":"A","reason":"later","detail":""}');
    expect(skipReason(fromNewerApi, 'Shoulders', asStored)).toBe('not planned today');
  });

  it('notes what a deload week did, and nothing under No change or in another week (#2234)', () => {
    expect(deloadGroupNote({ deload: 'reduce' })).toBe('Deload week, so half the sets per lift, rounded up.');
    expect(deloadGroupNote({ deload: 'skip' })).toBe('Deload week, so focus work is skipped to give the week to recovery.');
    expect(deloadGroupNote({ deload: 'none' })).toBeNull();
    expect(deloadGroupNote({ deload: null })).toBeNull();
    // An API revision from before #2234 sends no field while a deploy rolls out.
    expect(deloadGroupNote({} as Pick<FocusPlanGroupResponse, 'deload'>)).toBeNull();
    expect(deloadNote({ sets: 3, deloadFrom: 5 })).toBe('Deload week: 5 → 3 sets');
    expect(deloadNote({ sets: 3 })).toBeNull();
  });

  it('notes a reduced or swapped lift, and nothing for one run as planned', () => {
    const item = planItem('Lateral Raise', 2);
    expect(overlapNote({ ...item, reducedFrom: 3 }, group(), asStored)).toBe(
      'Reduced 3 → 2 sets: Overhead Press & Dips train shoulders today',
    );
    expect(overlapNote({ ...item, swappedFrom: 'Arnold Press' }, group(), asStored)).toBe(
      'Swapped from Arnold Press: Overhead Press & Dips train shoulders today',
    );
    expect(overlapNote(item, group(), asStored)).toBeNull();
    expect(overlapNote({ ...item, reducedFrom: 3 }, group({ overlap: null }), asStored)).toBeNull();
  });

  it('says "Instead of" for a rule substitute, with or without an overlap (#2539)', () => {
    const block = focusBlock({
      pool: [poolEntry('Back Squat', { include: 'rule', ruleLift: 'Overhead Press', ruleInstead: 'Lateral Raise' }), poolEntry('Lateral Raise')],
    });
    const item = planItem('Lateral Raise', 2, { insteadOf: 'Back Squat' });
    expect(insteadNote(item, group({ block, overlap: null }), asStored)).toBe('Instead of Back Squat: Overhead Press is planned');
    expect(insteadNote(item, group({ block }), asStored)).toBe('Instead of Back Squat: Overhead Press is planned');
    expect(insteadNote({ insteadOf: 'Gone' }, group({ block }), asStored)).toBe('Instead of Gone: your rule');
    expect(insteadNote(planItem('Lateral Raise'), group({ block }), asStored)).toBeNull();
  });

  it('says why a rule lift has no stand-in when its substitute is already on the list (#2539)', () => {
    const skip = { lift: 'Back Squat', reason: 'rule' as const, detail: 'Overhead Press' };
    expect(skipReason({ ...skip, standIn: 'Lateral Raise' }, 'Shoulders', asStored)).toBe(
      'your rule: Overhead Press is planned, and Lateral Raise is already in today’s focus work',
    );
    expect(skipReason(skip, 'Shoulders', asStored)).toBe('your rule: Overhead Press is planned');
  });

  it('names every lift it words through `name` (#1780)', () => {
    const name = (lift: string) => `<${lift}>`;
    expect(skipReason({ lift: 'A', reason: 'rule', detail: 'p1' }, 'Shoulders', name)).toBe('your rule: <p1> is planned');
    expect(skipReason({ lift: 'A', reason: 'fixed', detail: 'p2' }, 'Shoulders', name)).toBe('fixed mode uses <p2>');
    expect(skipReason({ lift: 'A', reason: 'overlap', detail: 'p3' }, 'Shoulders', name)).toBe(
      '<p3> already trains shoulders',
    );
    expect(overlapNote({ ...planItem('Lateral Raise', 2), swappedFrom: 'p4' }, group(), name)).toBe(
      'Swapped from <p4>: <Overhead Press> & <Dips> train shoulders today',
    );
  });
});

describe('row ids and order', () => {
  it('gives a lift listed twice two ids, and the same lift the same id on every call', () => {
    const [squat, bench, squatAgain] = plannedRowIds(['Squat', 'Bench Press', 'Squat']);
    expect(squat).toMatch(/^p:[0-9a-f]{8}#0$/);
    expect(squatAgain).toBe(squat?.replace(/#0$/, '#1'));
    expect(bench).not.toBe(squat);
    expect(plannedRowIds(['Squat'])).toEqual([squat]);

    const [first, second] = focusRowIds('b1', ['Lateral Raise', 'Lateral Raise']);
    expect(first).toMatch(/^f:b1:[0-9a-f]{8}#0$/);
    expect(second).toMatch(/#1$/);
  });

  it('keeps ids inside the API’s 100-character limit for the longest names', () => {
    const longName = 'x'.repeat(100);
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    for (const id of [...plannedRowIds([longName]), ...focusRowIds(uuid, [longName])]) {
      expect(id.length).toBeLessThanOrEqual(100);
    }
  });

  it('puts a focus lift after each planned lift by default', () => {
    expect(interleavedOrder(['p1', 'p2'], ['f1', 'f2', 'f3'], null)).toEqual(['p1', 'f1', 'p2', 'f2', 'f3']);
    expect(interleavedOrder(['p1', 'p2', 'p3'], ['f1'], null)).toEqual(['p1', 'f1', 'p2', 'p3']);
  });

  it('follows a saved order, dropping ids that are gone and appending new ones', () => {
    expect(interleavedOrder(['p1', 'p2'], ['f1', 'f2'], ['f2', 'gone', 'p2', 'p1', 'p2'])).toEqual([
      'f2',
      'p2',
      'p1',
      'f1',
    ]);
  });

  it('moves one row and ignores moves off the ends', () => {
    expect(moveRow(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveRow(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b']);
    expect(moveRow(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveRow(['a', 'b'], 1, 2)).toEqual(['a', 'b']);
  });

  describe('with a superset of p1 and p2 (#2462)', () => {
    const groupOf = new Map([
      ['p1', 'A'],
      ['p2', 'A'],
    ]);

    it('puts a focus lift after the whole group, not between its lifts', () => {
      expect(interleavedOrder(['p1', 'p2', 'p3'], ['f1', 'f2'], null, groupOf)).toEqual(['p1', 'p2', 'f1', 'p3', 'f2']);
    });

    it('closes up a group a saved order split, where its first lift is', () => {
      expect(interleavedOrder(['p1', 'p2', 'p3'], ['f1'], ['p3', 'p2', 'f1', 'p1'], groupOf)).toEqual([
        'p3',
        'p2',
        'p1',
        'f1',
      ]);
    });

    it('moves the whole group when a lift leaves it, and past it when a lift moves onto it', () => {
      const order = ['f1', 'p1', 'p2', 'p3'];
      expect(moveRow(order, 1, 0, groupOf)).toEqual(['p1', 'p2', 'f1', 'p3']);
      expect(moveRow(order, 2, 3, groupOf)).toEqual(['f1', 'p3', 'p1', 'p2']);
      expect(moveRow(order, 3, 2, groupOf)).toEqual(['f1', 'p3', 'p1', 'p2']);
      expect(moveRow(order, 0, 1, groupOf)).toEqual(['p1', 'p2', 'f1', 'p3']);
    });

    it('changes places inside the group', () => {
      expect(moveRow(['f1', 'p1', 'p2', 'p3'], 1, 2, groupOf)).toEqual(['f1', 'p2', 'p1', 'p3']);
    });
  });

  it('groups only the lifts whose letter another lift shares (#2462)', () => {
    const lifts = [{ lift: 'Squat', group: 'A' }, { lift: 'Deadlift', group: 'A' }, { lift: 'Dip', group: 'B' }, { lift: 'Row' }];
    const [squat, deadlift] = plannedRowIds(lifts.map((l) => l.lift));
    expect([...plannedRowGroups(lifts)]).toEqual([
      [squat, 'A'],
      [deadlift, 'A'],
    ]);
  });
});

describe('workoutOrder (#1060)', () => {
  const groups = [planGroup({ items: [planItem('Lateral Raise'), planItem('Face Pull')] })];
  const describeOrder = (placement: FocusPlacement, order: string[] | null = null) =>
    workoutOrder([{ lift: 'Squat' }, { lift: 'Bench Press' }], groups, { placement, order }).map((entry) =>
      entry.kind === 'planned' ? `p${entry.liftIndex}` : entry.item.lift,
    );

  it('puts focus work before, after or among the planned lifts', () => {
    expect(describeOrder('before')).toEqual(['Lateral Raise', 'Face Pull', 'p0', 'p1']);
    expect(describeOrder('after')).toEqual(['p0', 'p1', 'Lateral Raise', 'Face Pull']);
    expect(describeOrder('interleave')).toEqual(['p0', 'Lateral Raise', 'p1', 'Face Pull']);
  });

  it('follows a saved interleaved order by the rows’ own ids', () => {
    const [squat, bench] = plannedRowIds(['Squat', 'Bench Press']);
    const [raise, pull] = focusRowIds('b-shoulders', ['Lateral Raise', 'Face Pull']);
    expect(describeOrder('interleave', [bench ?? '', pull ?? '', squat ?? '', raise ?? ''])).toEqual([
      'p1',
      'Face Pull',
      'p0',
      'Lateral Raise',
    ]);
    // A saved order only applies when interleaved.
    expect(describeOrder('after', [bench ?? '', pull ?? ''])).toEqual(['p0', 'p1', 'Lateral Raise', 'Face Pull']);
  });

  it('leaves out a focus lift already listed under the same name', () => {
    const shared = [
      planGroup({ items: [planItem('Face Pull'), planItem('Lateral Raise')] }),
      planGroup({ block: focusBlock({ id: 'b-back', area: 'Back' }), items: [planItem('Lateral Raise'), planItem('Lat Pulldown')] }),
    ];
    const lifts = workoutOrder([{ lift: 'Face Pull' }], shared, { placement: 'after', order: null }).map((entry) =>
      entry.kind === 'planned' ? `p:${entry.liftIndex}` : `${entry.group.block.id}:${entry.item.lift}`,
    );
    expect(lifts).toEqual(['p:0', 'b-shoulders:Lateral Raise', 'b-back:Lat Pulldown']);
  });

  it('carries the row ids the details page renders', () => {
    const ids = workoutOrder([{ lift: 'Squat' }], groups, { placement: 'after', order: null }).map((entry) => entry.id);
    expect(ids).toEqual([...plannedRowIds(['Squat']), ...focusRowIds('b-shoulders', ['Lateral Raise', 'Face Pull'])]);
  });
});

// #2540: a lift running a program's style plans each set's weight.
const rpt = {
  progression: 'style',
  style: 'reverse_pyramid',
  sets: 3,
  reps: [6, 6, 6],
  weights: [100, 90, 80],
  amrapSet: 1,
  trainingMax: 100,
  lastReps: null,
  progressed: false,
} as const;

// #2570: the 5/3/1 wave plans its week of the wave, heaviest set last.
const wave = (waveWeek: number, reps: number[], weights: number[], amrapSet: number | null) =>
  ({ ...rpt, style: 'wave_531', reps, weights, amrapSet, waveWeek }) as const;

describe('describePrescription for the 5/3/1 wave', () => {
  it('names the week, each set with its weight, and the last set all-out', () => {
    const text = describePrescription(wave(1, [5, 5, 5], [65, 75, 85], 3), 'lbs');
    expect(text.summary).toBe('Week 1 of 4: 3 × 5, last set all-out');
    expect(text.setSpecs).toEqual(['5 reps @ 65 lbs', '5 reps @ 75 lbs', '5 reps @ 85 lbs, all-out']);
    // An older API, with no raise: the hint says when, not how much.
    expect(text.hint).toBe('5/3/1 wave (Wendler). The max goes up once week 3 is logged.');
  });

  // #2582: the testers couldn't tell what the max would rise by, or to what.
  it('says what the max rises by and to, from the max this wave plans from', () => {
    const raised = { ...wave(1, [5, 5, 5], [65, 75, 85], 3), waveMax: 100, waveRaise: 5 };
    expect(describePrescription(raised, 'lbs').hint).toBe(
      '5/3/1 wave (Wendler). The max goes up by 5 lbs, to 105 lbs, once week 3 is logged.',
    );
    const week3 = { ...wave(3, [5, 3, 1], [75, 85, 95], 3), waveMax: 100, waveRaise: 2.5 };
    expect(describePrescription(week3, 'lbs').hint).toBe(
      '5/3/1 wave (Wendler). Logging this week raises the max by 2.5 lbs, to 102.5 lbs, for the next wave.',
    );
  });

  it('words the 5/3/1 week by its reps, and says logging it raises the max', () => {
    const text = describePrescription(wave(3, [5, 3, 1], [75, 85, 95], 3), 'lbs');
    expect(text.summary).toBe('Week 3 of 4: 5/3/1, last set all-out');
    expect(text.setSpecs).toEqual(['5 reps @ 75 lbs', '3 reps @ 85 lbs', '1 rep @ 95 lbs, all-out']);
    expect(text.hint).toMatch(/Logging this week raises the max for the next wave\.$/);
  });

  it('words week 3 of a program deload week as not raising the max', () => {
    const text = describePrescription(wave(3, [5, 3, 1], [75, 85, 95], 3), 'lbs', true);
    expect(text.hint).toMatch(/A deload week’s sets don’t count, so the max stays for the next wave\.$/);
  });

  it('keeps a cut week 1 out of the deload, with no set all-out', () => {
    const text = describePrescription({ ...wave(1, [5, 5], [65, 75], null), sets: 2 }, 'lbs');
    expect(text.summary).toBe('Week 1 of 4: 2 × 5');
  });

  it('calls week 4 the deload, with no set all-out', () => {
    const text = describePrescription(wave(4, [5, 5, 5], [40, 50, 60], null), 'lbs');
    expect(text.summary).toBe('Week 4 of 4, deload: 3 × 5');
    expect(text.setSpecs).toEqual(['5 reps @ 40 lbs', '5 reps @ 50 lbs', '5 reps @ 60 lbs']);
    expect(text.hint).toMatch(/The next wave starts after this week\.$/);
  });
});

describe('describePrescription for a style', () => {
  it('words a reverse pyramid with each set’s weight and the all-out top set', () => {
    expect(describePrescription(rpt, 'lbs')).toEqual({
      summary: '3 × 6, top set all-out',
      perSet: '6 reps @ 100 lbs, all-out',
      setSpecs: ['6 reps @ 100 lbs, all-out', '6 reps @ 90 lbs', '6 reps @ 80 lbs'],
      hint:
        'Reverse pyramid (RPT, Leangains): 3 sets of 6: the top set first and all-out, at the training max, ' +
        'then each set about 10% lighter, rounded to your plates. Hit 6 on the top set and the weight goes up next time.',
    });
  });

  // The usability test (#2540): every set's row listed all three weights.
  it('gives each set its own spec, and a lift whose sets match one they share', () => {
    const text = describePrescription(rpt, 'lbs');
    expect([1, 2, 3].map((setNum) => setSpec(text, setNum))).toEqual([
      '6 reps @ 100 lbs, all-out',
      '6 reps @ 90 lbs',
      '6 reps @ 80 lbs',
    ]);
    const manual = describePrescription({ progression: 'manual', sets: 3, reps: 12, weight: 30 }, 'lbs');
    expect(setSpec(manual, 2)).toBe(manual.perSet);
  });

  it('says the weight is up after a top set that reached the target', () => {
    const up = { ...rpt, weights: [105, 95, 85], lastReps: [7, 8, 9], progressed: true };
    expect(describePrescription(up, 'lbs').hint).toMatch(/Last time: 7, 8, 9\. The top set hit 6, so the weight is up\.$/);
  });

  it('words 10x10 with one weight and the all-sets rule', () => {
    const gvt = {
      ...rpt,
      style: 'ten_by_ten',
      sets: 10,
      reps: Array(10).fill(10),
      weights: Array(10).fill(100),
      amrapSet: null,
    } as const;
    expect(describePrescription(gvt, 'lbs')).toMatchObject({
      summary: '10 × 10',
      perSet: '10 reps @ 100 lbs',
    });
    expect(describePrescription(gvt, 'lbs').hint).toMatch(/Hit 10 on all 10 sets and the weight goes up next time\.$/);
  });
});

describe('prescribedSet for a style', () => {
  it('starts each set from its own weight, and a set past the plan from the last one', () => {
    expect([1, 2, 3, 4].map((setNum) => prescribedSet(rpt, setNum))).toEqual([
      { weight: 100, reps: 6 },
      { weight: 90, reps: 6 },
      { weight: 80, reps: 6 },
      { weight: 80, reps: 6 },
    ]);
  });
});

describe('prescribedSet', () => {
  it('starts each set from the prescription’s target', () => {
    expect(
      prescribedSet({ progression: 'double', sets: 3, repsLow: 10, repsHigh: 12, weight: 25, lastReps: null, progressed: false }, 1),
    ).toEqual({ weight: 25, reps: 12 });
    expect(
      prescribedSet({ progression: 'double', sets: 3, repsLow: 10, repsHigh: 12, weight: 27.5, lastReps: [12, 12, 12], progressed: true }, 1),
    ).toEqual({ weight: 27.5, reps: 10 });
    expect(prescribedSet({ progression: 'manual', sets: 3, reps: 12, weight: 30 }, 1)).toEqual({ weight: 30, reps: 12 });
    expect(
      prescribedSet({ progression: 'percent_wave', sets: 3, reps: 10, weight: 25, percent: 65, trainingMax: 40 }, 1),
    ).toEqual({ weight: 25, reps: 10 });
    expect(prescribedSet({ progression: 'rpe', sets: 3, reps: 12, rpe: 9, repsInReserve: 1 }, 1)).toEqual({
      weight: 0,
      reps: 12,
    });
  });
});

describe("a strength quality's overlap wording (#2306)", () => {
  const asStored = (lift: string) => lift;
  const quality = (mode: 'reduce' | 'skip' | 'swap' | 'anyway') => {
    const base = group({ overlap: { lifts: ['Back Squat'], mode } });
    return { ...base, block: { ...base.block, area: 'Power' as const } };
  };

  it('says which lifts change, since only the ones that overlap do', () => {
    expect(groupOverlapNote(quality('reduce'), asStored)).toBe(
      'Back Squat trains the same muscles today, so one set fewer for a lift that overlaps.',
    );
    expect(groupOverlapNote(quality('skip'), asStored)).toBe(
      'Back Squat trains the same muscles today, so a lift that overlaps is skipped.',
    );
    expect(groupOverlapNote({ ...quality('anyway'), overlap: { lifts: ['Back Squat', 'Deadlift'], mode: 'anyway' } }, asStored)).toBe(
      'Back Squat & Deadlift train the same muscles today, so doing the full prescription anyway.',
    );
    expect(groupOverlapNote({ ...quality('skip'), overlap: null }, asStored)).toBeNull();
  });

  it('words a lift it reduced or left out', () => {
    expect(overlapNote({ ...planItem('Jump Squat', 2), reducedFrom: 3 }, quality('reduce'), asStored)).toBe(
      'Reduced 3 → 2 sets: planned work trains the same muscles today',
    );
    expect(skipReason({ lift: 'A', reason: 'overlap', detail: 'Back Squat' }, 'Power', asStored)).toBe(
      'Back Squat already trains the same muscles',
    );
    expect(skipReason({ lift: 'A', reason: 'overlap', detail: 'Back Squat & Deadlift' }, 'Power', asStored)).toBe(
      'Back Squat & Deadlift already train the same muscles',
    );
  });
});
