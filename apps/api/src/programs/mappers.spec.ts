import {
  MacrocycleDashboard,
  LiftOverride,
  LiftRecord,
  LiftingProgramSpec,
  Weekday,
  applyLiftOverrides,
  buildLiftRecordId,
  complexSetKey,
  liftOccurrenceKey,
} from '@lifting-logbook/core';
import {
  buildMacrocycleDashboardResponse,
  scheduleCoverage,
  toLiftingProgramSpecResponse,
  toLiftRecordResponse,
  toWorkoutResponse,
  workoutKeyForWorkoutNum,
} from './mappers';
import { ScheduledWorkout } from '../ports/IMacrocycleScheduledWorkoutRepository';

/** `renamedLifts` for swaps `[from, to, occurrence]`, each keeping its occurrence (0 by default). */
const renamed = (swaps: [string, string, number?][]) =>
  new Map(
    swaps.map(([from, to, occurrence = 0]) => [
      liftOccurrenceKey(from, occurrence),
      { from: { lift: from, occurrence }, to: { lift: to, occurrence } },
    ]),
  );

const baseFields: Omit<LiftingProgramSpec, 'offset' | 'lift' | 'week'> = {
  increment: 5,
  order: 1,
  sets: 3,
  reps: 5,
  amrap: true,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0.1,
  activation: 'compound',
};

const spec = (offset: number, lift: string, week?: number): LiftingProgramSpec => ({
  ...baseFields,
  offset,
  lift: lift as LiftingProgramSpec['lift'],
  ...(week !== undefined ? { week } : {}),
});

describe('toLiftingProgramSpecResponse — the week type (#1580)', () => {
  it('names a test or deload week, which Finish workout offers no max reset in', () => {
    expect(toLiftingProgramSpecResponse({ ...spec(0, 'Squat', 1), weekType: 'deload' }).weekType).toBe('deload');
    expect(toLiftingProgramSpecResponse({ ...spec(0, 'Squat', 1), weekType: 'test' }).weekType).toBe('test');
  });

  it('leaves a training week out, as a row with no week type reads', () => {
    expect(toLiftingProgramSpecResponse({ ...spec(0, 'Squat', 1), weekType: 'training' })).not.toHaveProperty('weekType');
    expect(toLiftingProgramSpecResponse(spec(0, 'Squat', 1))).not.toHaveProperty('weekType');
  });
});

describe('toLiftRecordResponse', () => {
  const liftRecord = (overrides: Partial<LiftRecord> = {}): LiftRecord => ({
    program: '5-3-1',
    macrocycleNum: 4,
    workoutNum: 1,
    date: new Date('2026-04-20T00:00:00.000Z'),
    lift: 'Bench Press',
    setNum: 1,
    weight: 180,
    reps: 5,
    notes: '',
    ...overrides,
  });

  // Regression for issue #884: the public id must include a date segment so two
  // records sharing every other field on different dates get distinct ids.
  it('builds an id including the date segment', () => {
    const response = toLiftRecordResponse(liftRecord(), new Map());
    expect(response.id).toBe('5-3-1-4-1-20260420-Bench Press-1');
  });

  it('builds an id for a hyphenated lift name without ambiguity', () => {
    const response = toLiftRecordResponse(liftRecord({ lift: 'Romanian Dead-lift' }), new Map());
    expect(response.id).toBe('5-3-1-4-1-20260420-Romanian Dead-lift-1');
  });

  it('produces different ids for records differing only by date', () => {
    const a = toLiftRecordResponse(liftRecord({ date: new Date('2025-12-16') }), new Map());
    const b = toLiftRecordResponse(liftRecord({ date: new Date('2024-01-12') }), new Map());
    expect(a.id).not.toBe(b.id);
  });

  it('names the modifications on a set, and leaves the id unchanged by them', () => {
    const response = toLiftRecordResponse(
      liftRecord({ modifications: ['a', 'b'] }),
      new Map([
        ['a', 'Paused'],
        ['b', 'No chalk'],
      ]),
    );
    expect(response.modifications).toEqual([
      { id: 'a', name: 'Paused' },
      { id: 'b', name: 'No chalk' },
    ]);
    expect(response.id).toBe('5-3-1-4-1-20260420-Bench Press-1');
  });

  it('leaves the field out when a set has no modifications', () => {
    expect(toLiftRecordResponse(liftRecord(), new Map())).not.toHaveProperty('modifications');
  });

  // Reachable only when a delete races a log, so a data-level assertion is what stops this path
  // from answering with an id the client could not name.
  it('does not name an id that has lost its row', () => {
    const response = toLiftRecordResponse(
      liftRecord({ modifications: ['a', 'gone'] }),
      new Map([['a', 'Paused']]),
    );
    expect(response.modifications).toEqual([{ id: 'a', name: 'Paused' }]);
    expect(toLiftRecordResponse(liftRecord({ modifications: ['gone'] }), new Map())).not.toHaveProperty(
      'modifications',
    );
  });

  it('toWorkoutResponse names the modifications on each set', () => {
    const paused = liftRecord({ modifications: ['a'] });
    const plain = liftRecord({ setNum: 2 });
    const workout = toWorkoutResponse('5-3-1', 4, 1, 1, [paused, plain], {
      modificationNames: new Map([['a', 'Paused']]),
    });
    expect(workout.lifts[0]?.sets[0]?.modifications).toEqual([{ id: 'a', name: 'Paused' }]);
    expect(workout.lifts[0]?.sets[1]).not.toHaveProperty('modifications');
  });

  it('names the complex and round of a complex set, and nothing for an ordinary one (#1494)', () => {
    const inComplex = liftRecord({ complex: 'Complex 1A', complexRound: 2 });
    expect(toLiftRecordResponse(inComplex, new Map())).toMatchObject({ complex: 'Complex 1A', complexRound: 2 });
    expect(toLiftRecordResponse(liftRecord(), new Map())).not.toHaveProperty('complex');
    const workout = toWorkoutResponse('5-3-1', 4, 1, 1, [inComplex, liftRecord({ setNum: 2 })], {});
    expect(workout.lifts[0]?.sets[0]).toMatchObject({ complex: 'Complex 1A', complexRound: 2 });
    expect(workout.lifts[0]?.sets[1]).not.toHaveProperty('complex');
  });
});

// Pre-#740 the week lookup indexed workoutNum into the stored block's distinct
// offsets and returned undefined (→ 400) beyond that count. #740 tiles the block to
// the program's canonical length first and indexes into the ordered (week, offset)
// workout days (programWorkoutKeys, the numbering the web grid uses too), so week-2+
// workouts resolve in no-schedule mode as well; undefined now means past the *full*
// canonical length. These tests replaced the old offset-cap assertions, and moved
// here from the removed `.week` accessor, weekForWorkoutNum (#1023).
describe('workoutKeyForWorkoutNum — the week of each workout', () => {
  const weekOf = (s: LiftingProgramSpec[], workoutNum: number, program?: string) =>
    workoutKeyForWorkoutNum(s, workoutNum, program)?.week;

  it('returns undefined for empty spec', () => {
    expect(weekOf([], 1)).toBeUndefined();
  });

  it('maps workoutNum to the (week, offset) day in order for a multi-week block', () => {
    // Two offsets per week across weeks 1..2. No registered program → canonical
    // length falls back to the base block size (2 weeks) = 4 workout days.
    const s = [
      spec(0, 'Squat', 1),
      spec(3, 'Deadlift', 1),
      spec(0, 'Squat', 2),
      spec(3, 'Deadlift', 2),
    ];
    expect(weekOf(s, 1)).toBe(1); // (w1, o0)
    expect(weekOf(s, 2)).toBe(1); // (w1, o3)
    expect(weekOf(s, 3)).toBe(2); // (w2, o0)
    expect(weekOf(s, 4)).toBe(2); // (w2, o3)
    expect(weekOf(s, 5)).toBeUndefined(); // past full length
  });

  it('deduplicates offsets — two lifts at the same offset are one workout day', () => {
    const s = [spec(0, 'Squat', 1), spec(0, 'Bench Press', 1), spec(3, 'Deadlift', 1)];
    // 1-week block of 2 offsets → base length 1 week → 2 workout days.
    expect(weekOf(s, 1)).toBe(1);
    expect(weekOf(s, 2)).toBe(1);
    expect(weekOf(s, 3)).toBeUndefined();
  });

  it('tiles a single-week repeating block to the program canonical length (issue #740)', () => {
    // Leangains: a 1-week block of offsets {0,2,4} tiled across 12 weeks = 36 days.
    const s = [spec(0, 'Bench Press', 1), spec(2, 'Squat', 1), spec(4, 'Overhead Press', 1)];
    expect(weekOf(s, 3, 'leangains')).toBe(1); // last workout of week 1
    expect(weekOf(s, 4, 'leangains')).toBe(2); // first of week 2 — 400'd pre-#740
    expect(weekOf(s, 36, 'leangains')).toBe(12); // final workout
    expect(weekOf(s, 37, 'leangains')).toBeUndefined(); // beyond 12 weeks
  });

  it('falls back to the base-spec block length for an unregistered program', () => {
    const s = [spec(0, 'Squat', 1), spec(0, 'Squat', 2), spec(0, 'Squat', 3)];
    expect(weekOf(s, 3, 'a-custom-uuid')).toBe(3);
    expect(weekOf(s, 4, 'a-custom-uuid')).toBeUndefined();
  });
});

describe('workoutKeyForWorkoutNum', () => {
  it('returns the (week, offset) key for a tiled Leangains block', () => {
    // 1-week block of offsets {0,2} → tiled to 12 weeks = 24 workout days. The offset
    // (not just the week) is what the no-schedule detail date needs (issue #745).
    const s = [spec(0, 'Bench Press', 1), spec(2, 'Squat', 1)];
    expect(workoutKeyForWorkoutNum(s, 1, 'leangains')).toEqual({ week: 1, offset: 0 });
    expect(workoutKeyForWorkoutNum(s, 2, 'leangains')).toEqual({ week: 1, offset: 2 });
    expect(workoutKeyForWorkoutNum(s, 3, 'leangains')).toEqual({ week: 2, offset: 0 }); // week-2 day
    expect(workoutKeyForWorkoutNum(s, 24, 'leangains')).toEqual({ week: 12, offset: 2 });
  });

  it('returns undefined past the full canonical length', () => {
    const s = [spec(0, 'Bench Press', 1), spec(2, 'Squat', 1)];
    expect(workoutKeyForWorkoutNum(s, 25, 'leangains')).toBeUndefined();
  });
});

// applyLiftOverrides moved to packages/core (issue #1014) — its tests live in
// packages/core/tests/core/services/workout/applyLiftOverrides.test.ts.

describe('toWorkoutResponse with plannedLifts', () => {
  const program = '5-3-1';
  const macrocycleNum = 1;
  const workoutNum = 1;
  const week = 1;

  const record = (lift: string, setNum: number, weight: number) => ({
    program,
    macrocycleNum,
    workoutNum,
    date: new Date('2026-05-07T00:00:00Z'),
    lift,
    setNum,
    weight,
    reps: 5,
    notes: '',
  });

  describe('a lift the day lists twice, then a swap of another slot to it (#1637)', () => {
    const at = (lift: string, weight: number, occurrence: number) => ({ ...record(lift, 1, weight), occurrence });
    const spec = ['Squat', 'Bench Press', 'Squat'];
    const swap: LiftOverride = { lift: 'Bench Press', action: 'replace', replacedBy: 'Squat' };
    const respond = (records: LiftRecord[], overrides: LiftOverride[]) => {
      const { planned, renamed: renamedLifts } = applyLiftOverrides(spec, overrides);
      return toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, { plannedLifts: planned, renamedLifts })
        .lifts.map((l) => ({ lift: l.lift, occurrence: l.occurrence ?? 0, weights: l.sets.map((s) => s.weight) }));
    };
    // Both planned Squats logged.
    const logged = [at('Squat', 200, 0), at('Squat', 150, 1)];

    it('lists each planned Squat with its own sets, and the swapped-in Squat with none', () => {
      expect(respond(logged, [swap])).toEqual([
        { lift: 'Squat', occurrence: 0, weights: [200] },
        { lift: 'Squat', occurrence: 2, weights: [] },
        { lift: 'Squat', occurrence: 1, weights: [150] },
      ]);
    });

    it('undoing the swap leaves no set at occurrence 2: one logged on the swapped-in Squat goes with its slot', () => {
      const undo: LiftOverride = { lift: 'Squat', action: 'replace', replacedBy: 'Bench Press', occurrence: 2 };
      expect(respond([...logged, at('Squat', 100, 2)], [swap, undo])).toEqual([
        { lift: 'Squat', occurrence: 0, weights: [200] },
        { lift: 'Bench Press', occurrence: 0, weights: [100] },
        { lift: 'Squat', occurrence: 1, weights: [150] },
      ]);
    });
  });

  describe('a combined lift (#1109)', () => {
    const at = (lift: string, setNum: number, occurrence: number) => ({ ...record(lift, setNum, 100), occurrence });

    it('lists both occurrences’ sets under the one occurrence, the later set numbers moved past the first’s', () => {
      const records = [at('Squat', 1, 0), at('Squat', 2, 0), at('Squat', 1, 1), at('Squat', 2, 1)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'Squat' }],
        combinedLifts: new Set(['Squat']),
      });
      expect(result.lifts).toHaveLength(1);
      expect(result.lifts[0]?.sets.map((s) => s.setNum)).toEqual([1, 2, 3, 4]);
    });

    it('keeps a renamed set apart when it would take a combined lift’s set number, so no number repeats', () => {
      // Squat's second occurrence holds set 1 under its own name; a set stored under Back Squat
      // at the same occurrence and number, renamed to Squat, would otherwise join and clash.
      const records = [at('Squat', 1, 0), at('Squat', 1, 1), at('Back Squat', 1, 1)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'Squat' }],
        renamedLifts: renamed([['Back Squat', 'Squat', 1]]),
        combinedLifts: new Set(['Squat']),
      });
      const squat = result.lifts.find((l) => l.lift === 'Squat');
      expect(squat?.sets.map((s) => s.setNum)).toEqual([1, 2]);
      expect(result.lifts.find((l) => l.lift === 'Back Squat')?.sets.map((s) => s.setNum)).toEqual([1]);
    });

    it('folds only the occurrences past the ones the plan keeps, for a lift the spec plans twice', () => {
      const records = [at('Squat', 1, 0), at('Squat', 1, 1), at('Squat', 2, 1), at('Squat', 1, 2)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'Squat' }, { lift: 'Bench Press' }, { lift: 'Squat', occurrence: 1 }],
        combinedLifts: new Set(['Squat']),
      });
      const squats = result.lifts.filter((l) => l.lift === 'Squat');
      expect(squats.map((l) => l.sets.map((s) => s.setNum))).toEqual([[1], [1, 2, 3]]);
    });

    it('folds an occurrence between two the plan keeps into the last kept one, not by number (#1637)', () => {
      // Occurrence identity can leave the kept ones apart: here 0 and 2 stay and 1 folds away.
      const records = [at('Squat', 1, 0), at('Squat', 1, 1), at('Squat', 1, 2)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'Squat' }, { lift: 'Bench Press' }, { lift: 'Squat', occurrence: 2 }],
        combinedLifts: new Set(['Squat']),
      });
      const squats = result.lifts.filter((l) => l.lift === 'Squat');
      expect(squats.map((l) => [l.occurrence ?? 0, l.sets.map((s) => s.setNum)])).toEqual([
        [0, [1]],
        [2, [1, 2]],
      ]);
    });

    it('keeps the occurrences apart when the lift is not combined, and reports the duplicate', () => {
      const records = [at('Squat', 1, 0), at('Squat', 1, 1)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'Squat' }, { lift: 'Squat', occurrence: 1 }],
        duplicateLifts: ['Squat'],
      });
      expect(result.lifts.map((l) => l.sets.map((s) => s.setNum))).toEqual([[1], [1]]);
      expect(result.duplicateLifts).toEqual(['Squat']);
    });
  });

  describe('a complex slot (#1496)', () => {
    const tagged = (lift: string, setNum: number, round: number | undefined, complex = 'Bear') => ({
      ...record(lift, setNum, 135),
      occurrence: 20,
      complex,
      ...(round !== undefined && { complexRound: round }),
    });
    const plannedLifts = [{ lift: 'Squat' }, { lift: 'complex:c-bear' }];
    const complexNames = new Map([['c-bear', 'Bear']]);

    it('takes the sets tagged with its complex, round by round, each naming its lift', () => {
      const records = [record('Squat', 1, 200), tagged('Squat', 3, 2), tagged('Squat', 1, 1), tagged('Deadlift', 2, 1)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, { plannedLifts, complexNames });
      expect(result.lifts).toHaveLength(2);
      expect(result.lifts[0]?.sets.map((s) => s.setNum)).toEqual([1]);
      expect(result.lifts[1]).toMatchObject({ lift: 'complex:c-bear', planned: false });
      expect(result.lifts[1]?.sets.map((s) => [s.complexRound, s.lift, s.setNum])).toEqual([
        [1, 'Squat', 1],
        [1, 'Deadlift', 2],
        [2, 'Squat', 3],
      ]);
    });

    it('leaves with their lift a set of another complex, one with no round, and all of them without the names', () => {
      const records = [tagged('Squat', 1, 1, 'Other'), tagged('Deadlift', 2, undefined)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, { plannedLifts, complexNames });
      expect(result.lifts.find((l) => l.lift === 'complex:c-bear')?.sets).toEqual([]);
      expect(result.lifts.map((l) => l.lift)).toEqual(['Squat', 'complex:c-bear', 'Squat', 'Deadlift']);

      const unnamed = toWorkoutResponse(program, macrocycleNum, workoutNum, week, [tagged('Squat', 1, 1)], { plannedLifts });
      expect(unnamed.lifts.find((l) => l.lift === 'complex:c-bear')?.sets).toEqual([]);
    });

    it('gives each slot of a complex planned twice the sets stored at its occurrence, and the first any other', () => {
      const twice = [{ lift: 'complex:c-bear' }, { lift: 'Squat' }, { lift: 'complex:c-bear', occurrence: 1 }];
      // The logger stores the n-th complex slot's sets at occurrence 20 - n; an import keeps its own.
      const records = [
        tagged('Squat', 1, 1),
        { ...tagged('Squat', 1, 1), occurrence: 19, reps: 3 },
        { ...tagged('Deadlift', 1, 1), occurrence: 1 },
      ];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, { plannedLifts: twice, complexNames });
      expect(result.lifts.map((l) => [l.lift, l.sets.map((s) => [s.lift, s.reps])])).toEqual([
        ['complex:c-bear', [['Squat', 5], ['Deadlift', 5]]],
        ['Squat', []],
        ['complex:c-bear', [['Squat', 3]]],
      ]);
    });

    it('lists both slots’ rounds once each when a complex planned twice is combined (#1661)', () => {
      // Combine leaves one slot; the second slot's sets, stored at occurrence 19, fold into it.
      const combined = [{ lift: 'complex:c-bear' }, { lift: 'Squat' }];
      const first = [tagged('Squat', 1, 1), tagged('Deadlift', 2, 1), tagged('Squat', 3, 2), tagged('Deadlift', 4, 2)];
      const second = [{ ...tagged('Squat', 1, 1), occurrence: 19, reps: 3 }, { ...tagged('Deadlift', 2, 1), occurrence: 19, reps: 3 }];
      const records = [...first, ...second];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: combined,
        complexNames,
        combinedLifts: new Set(['complex:c-bear']),
      });
      const sets = result.lifts.find((l) => l.lift === 'complex:c-bear')?.sets ?? [];
      expect(sets.map((s) => [s.complexRound, s.lift, s.setNum, s.reps])).toEqual([
        [1, 'Squat', 1, 5],
        [1, 'Deadlift', 2, 5],
        [2, 'Squat', 3, 5],
        [2, 'Deadlift', 4, 5],
        [3, 'Squat', 5, 3],
        [3, 'Deadlift', 6, 3],
      ]);
      // Each set still answers to its stored row.
      expect(sets.map((s) => s.id)).toEqual(records.map((r) => buildLiftRecordId(program, r)));
    });

    it('keeps both blocks apart, in slot order, when the slot Combine keeps is not the first (#1661)', () => {
      // Planned Bear, Pig, Bear; Combine kept the second Bear, so the plan's ordinals moved and
      // neither Bear block is stored at the remaining slot's occurrence.
      const combined = [{ lift: 'complex:c-pig' }, { lift: 'complex:c-bear' }];
      const names = new Map([...complexNames, ['c-pig', 'Pig']]);
      const records = [
        tagged('Squat', 1, 1),
        tagged('Deadlift', 2, 1),
        { ...tagged('Squat', 1, 1, 'Pig'), occurrence: 19 },
        { ...tagged('Squat', 1, 1), occurrence: 18, reps: 3 },
        { ...tagged('Deadlift', 2, 1), occurrence: 18, reps: 3 },
      ];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: combined,
        complexNames: names,
        combinedLifts: new Set(['complex:c-bear']),
      });
      expect(result.lifts.map((l) => [l.lift, l.sets.map((s) => [s.complexRound, s.lift, s.setNum, s.reps])])).toEqual([
        ['complex:c-pig', [[1, 'Squat', 1, 5]]],
        ['complex:c-bear', [[1, 'Squat', 1, 5], [1, 'Deadlift', 2, 5], [2, 'Squat', 3, 3], [2, 'Deadlift', 4, 3]]],
      ]);
    });

    describe('an earlier complex slot with logged rounds leaves the plan (#1790)', () => {
      // Planned Bear, Pig, Bear; round 1 of the first Bear was logged at its slot, occurrence 20.
      // Then the slot left: Combine kept the second Bear, or the lifter removed the first.
      const names = new Map([...complexNames, ['c-pig', 'Pig']]);
      const left = [{ lift: 'complex:c-pig' }, { lift: 'complex:c-bear' }];
      const bearRound1 = [tagged('Squat', 1, 1), tagged('Deadlift', 2, 1)];
      const occurrences = (records: { occurrence?: number }[]) => new Set(records.map((r) => r.occurrence ?? 0));
      const slotOf = (result: ReturnType<typeof toWorkoutResponse>, lift: string) =>
        result.lifts.find((l) => l.lift === lift)?.complexSlot;

      for (const combined of [true, false]) {
        it(`gives the later complex a slot no row uses, and keeps the old rows on their card${combined ? ', after Combine' : ''}`, () => {
          const options = { plannedLifts: left, complexNames: names, ...(combined && { combinedLifts: new Set(['complex:c-bear']) }) };
          const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, bearRound1, options);

          // Pig's next round, set 1 of Squat as Bear's was, would clash at the old numbering.
          const pigSlot = slotOf(result, 'complex:c-pig');
          expect(pigSlot).toBeDefined();
          const key = complexSetKey(pigSlot ?? 0, 1, 0, 2);
          expect(key).toBeDefined();
          expect(occurrences(bearRound1).has(key?.occurrence ?? -1)).toBe(false);
          // Every complex slot has its own number.
          expect(slotOf(result, 'complex:c-bear')).not.toBe(pigSlot);
          // The rows logged under the old numbering still show on Bear's card.
          expect(result.lifts.map((l) => [l.lift, l.sets.map((s) => [s.complexRound, s.lift])])).toEqual([
            ['complex:c-pig', []],
            ['complex:c-bear', [[1, 'Squat'], [1, 'Deadlift']]],
          ]);

          // Pig's round, stored where it was told, reads back to Pig and keeps its number.
          const pigRound = { ...tagged('Squat', 1, 1, 'Pig'), occurrence: key?.occurrence };
          const after = toWorkoutResponse(program, macrocycleNum, workoutNum, week, [...bearRound1, pigRound], options);
          expect(slotOf(after, 'complex:c-pig')).toBe(pigSlot);
          expect(after.lifts.find((l) => l.lift === 'complex:c-pig')?.sets.map((s) => s.lift)).toEqual(['Squat']);
        });
      }

      it('keeps a slot at its place among the complexes when no other complex has rows there', () => {
        const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, [{ ...tagged('Squat', 1, 1, 'Pig') }], {
          plannedLifts: left,
          complexNames: names,
        });
        expect([slotOf(result, 'complex:c-pig'), slotOf(result, 'complex:c-bear')]).toEqual([0, 1]);
      });
    });
  });

  it('marks logged lifts as planned:false', () => {
    const records = [record('Squat', 1, 200)];
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, { plannedLifts: [{ lift: 'Squat' }] });
    expect(result.lifts[0]).toMatchObject({ lift: 'Squat', planned: false });
    expect(result.lifts[0]?.sets).toHaveLength(1);
  });

  // Issue #978: each set carries the record's natural-key id (the same value
  // LiftRecordResponse.id carries) and its notes, so the logging page can PATCH
  // a logged set without refetching the macrocycle's lift records to look them up.
  it('carries each logged set’s record id and notes', () => {
    const records = [{ ...record('Squat', 2, 220), notes: 'AMRAP felt heavy' }];
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, { plannedLifts: [{ lift: 'Squat' }] });
    expect(result.lifts[0]?.sets[0]).toEqual({
      id: '5-3-1-1-1-20260507-Squat-2',
      setNum: 2,
      weight: 220,
      reps: 5,
      amrap: true,
      notes: 'AMRAP felt heavy',
    });
  });

  it('groups a replaced lift’s records under the replacement but keeps the stored lift in each id', () => {
    const records = [record('Squat', 1, 200)];
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
      plannedLifts: [{ lift: 'Front Squat', replaces: 'Squat' }],
      renamedLifts: renamed([['Squat', 'Front Squat']]),
    });
    expect(result.lifts).toHaveLength(1);
    // Logged or not, a replacement still names its slot (issue #1014).
    expect(result.lifts[0]).toMatchObject({ lift: 'Front Squat', planned: false, replaces: 'Squat' });
    // The row is still persisted as Squat, so that is the id PATCH must address.
    expect(result.lifts[0]?.sets[0]?.id).toBe('5-3-1-1-1-20260507-Squat-1');
  });

  it('says which listed sets are stored under another lift, and only those (#1608)', () => {
    const records = [record('Squat', 1, 200), record('Front Squat', 2, 150)];
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
      plannedLifts: [{ lift: 'Front Squat', replaces: 'Squat' }],
      renamedLifts: renamed([['Squat', 'Front Squat']]),
    });
    expect(result.lifts[0]?.sets.map((s) => [s.setNum, s.storedLift])).toEqual([
      [1, 'Squat'],
      [2, undefined],
    ]);
    // A record stored under the lift's catalog id is the same lift, so it names none.
    const byId = toWorkoutResponse(program, macrocycleNum, workoutNum, week, [record('bench-press', 1, 200)], {
      plannedLifts: [{ lift: 'Bench Press' }],
    });
    expect(byId.lifts[0]?.sets[0]).not.toHaveProperty('storedLift');
  });

  describe('a record stored by catalog id (#1118)', () => {
    it('joins the planned lift, in set order, and keeps the id its row answers to', () => {
      const records = [record('Bench Press', 2, 190), record('bench-press', 1, 200)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'Bench Press' }],
      });
      expect(result.lifts).toHaveLength(1);
      expect(result.lifts[0]?.lift).toBe('Bench Press');
      expect(result.lifts[0]?.sets.map((s) => s.setNum)).toEqual([1, 2]);
      expect(result.lifts[0]?.sets[0]?.id).toBe('5-3-1-1-1-20260507-bench-press-1');
    });

    // #1135: the logger keys a lift's sets by set number, so two records with one set
    // number in one lift would hide one of them while `updateMaxes` still read it.
    it.each([
      ['the name row first', [record('Bench Press', 1, 190), record('bench-press', 1, 200)]],
      ['the id row first', [record('bench-press', 1, 200), record('Bench Press', 1, 190)]],
    ])('keeps a record that would repeat a set number as its own lift, with %s', (_order, records) => {
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'Bench Press' }],
      });
      expect(
        result.lifts.map((l) => ({ lift: l.lift, planned: l.planned, weights: l.sets.map((s) => s.weight) })),
      ).toEqual([
        { lift: 'Bench Press', planned: false, weights: [190] },
        { lift: 'bench-press', planned: false, weights: [200] },
      ]);
      expect(result.lifts[1]?.sets[0]?.id).toBe('5-3-1-1-1-20260507-bench-press-1');
    });

    it('joins the set numbers the lift does not have yet, around one it already has', () => {
      const records = [record('Bench Press', 2, 190), record('bench-press', 1, 200), record('bench-press', 2, 195)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'Bench Press' }],
      });
      expect(result.lifts.map((l) => [l.lift, l.sets.map((s) => s.setNum)])).toEqual([
        ['Bench Press', [1, 2]],
        ['bench-press', [2]],
      ]);
    });

    it('keeps one set per set number through a chain of swaps', () => {
      const records = [record('A', 1, 100), record('B', 1, 110), record('C', 1, 120)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'C', replaces: 'B' }],
        renamedLifts: renamed([['B', 'C'], ['A', 'B']]),
      });
      expect(result.lifts.map((l) => [l.lift, l.sets.map((s) => s.weight)])).toEqual([
        ['C', [120]],
        ['A', [100]],
        ['B', [110]],
      ]);
    });

    it('still follows a chain of swaps when nothing is taken', () => {
      const records = [record('A', 1, 100), record('B', 1, 110)];
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
        plannedLifts: [{ lift: 'C', replaces: 'B' }],
        renamedLifts: renamed([['B', 'C'], ['A', 'B']]),
      });
      expect(result.lifts.map((l) => [l.lift, l.sets.map((s) => s.weight)])).toEqual([
        ['C', [110]],
        ['B', [100]],
      ]);
    });

    it('follows a swap of the lift it was stored for', () => {
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, [record('bench-press', 1, 200)], {
        plannedLifts: [{ lift: 'Incline Bench Press', replaces: 'Bench Press' }],
        renamedLifts: renamed([['Bench Press', 'Incline Bench Press']]),
      });
      expect(result.lifts.map((l) => l.lift)).toEqual(['Incline Bench Press']);
    });

    it('leaves focus work under another spelling as its own lift', () => {
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, [record('Calf Raise', 1, 100)], {
        plannedLifts: [{ lift: 'Calf Raises' }],
      });
      expect(result.lifts.map((l) => ({ lift: l.lift, planned: l.planned }))).toEqual([
        { lift: 'Calf Raises', planned: true },
        { lift: 'Calf Raise', planned: false },
      ]);
    });
  });

  it('emits the day’s offset, an explicit null for "no program day", and nothing when not told (issue #1014)', () => {
    expect(toWorkoutResponse(program, macrocycleNum, workoutNum, week, [], { offset: 3 }).offset).toBe(3);
    // Offset 0 is a real day, not "no day".
    expect(toWorkoutResponse(program, macrocycleNum, workoutNum, week, [], { offset: 0 }).offset).toBe(0);
    // Only an explicit null says the program has no day for this workout…
    expect(toWorkoutResponse(program, macrocycleNum, workoutNum, week, [], { offset: null })).toHaveProperty(
      'offset',
      null,
    );
    // …leaving the option out says nothing, so a caller that forgets it cannot
    // make a client plan an empty workout.
    expect(toWorkoutResponse(program, macrocycleNum, workoutNum, week, [])).not.toHaveProperty('offset');
  });

  // Issue #1027: a day can plan one lift twice. Each occurrence lists only its own
  // sets, and the later one says which occurrence it is, so a set logged against it
  // can name it.
  it('lists a lift planned twice as two occurrences, each with its own sets', () => {
    const records = [record('Squat', 1, 200), { ...record('Squat', 1, 135), occurrence: 1 }];
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
      plannedLifts: [{ lift: 'Squat' }, { lift: 'Bench Press' }, { lift: 'Squat', occurrence: 1 }],
    });
    expect(result.lifts).toHaveLength(3);
    expect(result.lifts[0]).not.toHaveProperty('occurrence');
    expect(result.lifts[0]?.sets.map((s) => [s.weight, s.id])).toEqual([[200, '5-3-1-1-1-20260507-Squat-1']]);
    expect(result.lifts[1]).toMatchObject({ lift: 'Bench Press', planned: true });
    expect(result.lifts[2]).toMatchObject({ lift: 'Squat', occurrence: 1, planned: false });
    expect(result.lifts[2]?.sets.map((s) => [s.weight, s.id])).toEqual([[135, '5-3-1-1-1-20260507-Squat-1~1']]);
  });

  it('leaves the second occurrence of a lift planned twice unlogged until its own set is logged (#1027)', () => {
    const records = [record('Squat', 1, 200)];
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, {
      plannedLifts: [{ lift: 'Squat' }, { lift: 'Squat', occurrence: 1 }],
    });
    expect(result.lifts.map((l) => l.planned)).toEqual([false, true]);
    expect(result.lifts[1]).toEqual({ lift: 'Squat', sets: [], planned: true, occurrence: 1 });
  });

  it('appends a logged occurrence the plan no longer has, naming it (#1027)', () => {
    const records = [{ ...record('Squat', 1, 135), occurrence: 1 }];
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, { plannedLifts: [{ lift: 'Squat' }] });
    expect(result.lifts).toEqual([
      { lift: 'Squat', sets: [], planned: true },
      expect.objectContaining({ lift: 'Squat', occurrence: 1, planned: false }),
    ]);
  });

  it('marks unlogged planned lifts as planned:true with empty sets', () => {
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, [], { plannedLifts: [{ lift: 'Squat' }, { lift: 'Bench Press' }] });
    expect(result.lifts).toHaveLength(2);
    expect(result.lifts[0]).toMatchObject({ lift: 'Squat', sets: [], planned: true });
    expect(result.lifts[1]).toMatchObject({ lift: 'Bench Press', sets: [], planned: true });
  });

  it('appends logged lifts not in planned list as planned:false', () => {
    const records = [record('Squat', 1, 200), record('Chin-up', 1, 0)];
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, { plannedLifts: [{ lift: 'Squat' }] });
    expect(result.lifts).toHaveLength(2);
    expect(result.lifts[0]).toMatchObject({ lift: 'Squat', planned: false });
    expect(result.lifts[1]).toMatchObject({ lift: 'Chin-up', planned: false });
  });

  it('without plannedLifts — all logged lifts get planned:false (legacy behaviour)', () => {
    const records = [record('Squat', 1, 200)];
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records);
    expect(result.lifts[0]).toMatchObject({ lift: 'Squat', planned: false });
  });

  it('uses scheduledDate as date when no records exist', () => {
    const scheduledDate = new Date('2026-06-02T00:00:00.000Z');
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, [], { scheduledDate });
    expect(result.date).toBe('2026-06-02');
  });

  it('prefers first record date over scheduledDate when records exist', () => {
    const records = [record('Squat', 1, 200)];
    const scheduledDate = new Date('2026-06-02T00:00:00.000Z');
    const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, records, { scheduledDate });
    expect(result.date).toBe(records[0]!.date.toISOString().slice(0, 10));
  });

  it('no-schedule, unlogged: derives date from macrocycleStart + (week-1)*7 + offset (issue #745)', () => {
    // No records, no scheduledDate. Pre-#745 this fell back to today(); now it must
    // equal the date the Macrocycle Dashboard card computes for the same (macrocycleStart,
    // week, offset) — both route through the shared noScheduleWorkoutDateUTC.
    const macrocycleStart = new Date('2026-04-20T00:00:00.000Z');
    // week 2, offset 0 → 2026-04-20 + 7 = 2026-04-27 (NOT today).
    const result = toWorkoutResponse(program, macrocycleNum, 3, 2, [], {
      plannedLifts: [{ lift: 'Squat' }],
      macrocycleStartDate: macrocycleStart,
      offset: 0,
    });
    expect(result.date).toBe('2026-04-27');
  });

  it('no-schedule week-1 date is macrocycleStart + offset', () => {
    const macrocycleStart = new Date('2026-04-20T00:00:00.000Z');
    const result = toWorkoutResponse(program, macrocycleNum, 2, 1, [], {
      plannedLifts: [{ lift: 'Squat' }],
      macrocycleStartDate: macrocycleStart,
      offset: 2,
    });
    expect(result.date).toBe('2026-04-22');
  });

  it('scheduledDate still wins over the macrocycleStart-derived no-schedule date', () => {
    const macrocycleStart = new Date('2026-04-20T00:00:00.000Z');
    const scheduledDate = new Date('2026-06-02T00:00:00.000Z');
    const result = toWorkoutResponse(program, macrocycleNum, 3, 2, [], {
      plannedLifts: [{ lift: 'Squat' }],
      scheduledDate,
      macrocycleStartDate: macrocycleStart,
      offset: 0,
    });
    expect(result.date).toBe('2026-06-02');
  });

  it('falls back to today only when macrocycleStartDate/offset are absent (defensive last resort)', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-15T12:00:00.000Z'));
    try {
      // No records, no scheduledDate, and no macrocycleStart/offset threaded → retains the
      // pre-#745 today() behavior so a degenerate call (e.g. missing macrocycle dashboard)
      // never crashes. The controller always threads them in real no-schedule mode.
      const result = toWorkoutResponse(program, macrocycleNum, workoutNum, week, []);
      expect(result.date).toBe('2026-08-15');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('buildMacrocycleDashboardResponse', () => {
  const baseDashboard: MacrocycleDashboard = {
    program: 'test-531',
    macrocycleNum: 1,
    macrocycleDate: new Date('2026-05-19T00:00:00.000Z'),
    macrocycleUnit: 'week',
    sheetName: 'Sheet1',
    macrocycleStartWeekday: Weekday.Monday,
  };

  const WEEK_TYPE = 'training' as const;

  const sw = (workoutNum: number, weekNum: number, date: string): ScheduledWorkout => ({
    workoutNum,
    weekNum,
    scheduledDate: new Date(`${date}T00:00:00.000Z`),
  });

  // A spec's workout days as (week, offset) pairs. The dashboard's program is
  // unregistered, so its spec runs once and these are exactly its workouts, in
  // workoutNum order.
  const days = (...pairs: Array<[number, number]>) => pairs.map(([week, offset]) => ({ week, offset }));
  const ONE_WEEK_TWO_DAYS = days([1, 0], [1, 2]);

  const build = (
    spec: ReturnType<typeof days>,
    scheduled: ScheduledWorkout[],
    progress: { overrides?: Map<number, Date>; completed?: Set<number>; skipped?: Set<number> } = {},
  ) =>
    buildMacrocycleDashboardResponse(baseDashboard, WEEK_TYPE, {
      spec,
      scheduled,
      overrides: progress.overrides ?? new Map(),
      completedWorkoutNums: progress.completed ?? new Set(),
      skippedNums: progress.skipped,
    });

  it('returns base response when scheduled array is empty', () => {
    expect(build(ONE_WEEK_TWO_DAYS, []).weeks).toEqual([]);
  });

  it('emits workouts[] with workoutNum and date per entry', () => {
    const scheduled = [sw(1, 1, '2026-05-19'), sw(2, 1, '2026-05-21'), sw(3, 2, '2026-05-26')];
    const result = build(days([1, 0], [1, 2], [2, 0]), scheduled);
    expect(result.weeks).toHaveLength(2);
    const [week1, week2] = result.weeks;
    expect(week1?.week).toBe(1);
    expect(week1?.workouts).toEqual([
      { workoutNum: 1, date: '2026-05-19', skipped: false },
      { workoutNum: 2, date: '2026-05-21', skipped: false },
    ]);
    expect(week1?.completed).toBe(false);
    expect(week2?.workouts).toEqual([{ workoutNum: 3, date: '2026-05-26', skipped: false }]);
  });

  it('applies override date when present', () => {
    const overrides = new Map([[1, new Date('2026-05-20T00:00:00.000Z')]]);
    const result = build(days([1, 0]), [sw(1, 1, '2026-05-19')], { overrides });
    expect(result.weeks[0]?.workouts[0]).toEqual({ workoutNum: 1, date: '2026-05-20', skipped: false });
  });

  it('marks week completed when all workouts have records', () => {
    const scheduled = [sw(1, 1, '2026-05-19'), sw(2, 1, '2026-05-21')];
    expect(build(ONE_WEEK_TWO_DAYS, scheduled, { completed: new Set([1, 2]) }).weeks[0]?.completed).toBe(true);
  });

  it('week is incomplete when only some workouts have records', () => {
    const scheduled = [sw(1, 1, '2026-05-19'), sw(2, 1, '2026-05-21')];
    expect(build(ONE_WEEK_TWO_DAYS, scheduled, { completed: new Set([1]) }).weeks[0]?.completed).toBe(false);
  });

  it('marks skipped workout as skipped:true in output', () => {
    const scheduled = [sw(1, 1, '2026-05-19'), sw(2, 1, '2026-05-21')];
    const result = build(ONE_WEEK_TWO_DAYS, scheduled, { skipped: new Set([1]) });
    expect(result.weeks[0]?.workouts.map((w) => w.skipped)).toEqual([true, false]);
  });

  it('week is completed when all workouts are either logged or skipped', () => {
    const scheduled = [sw(1, 1, '2026-05-19'), sw(2, 1, '2026-05-21')];
    const result = build(ONE_WEEK_TWO_DAYS, scheduled, { completed: new Set([1]), skipped: new Set([2]) });
    expect(result.weeks[0]?.completed).toBe(true);
  });

  it('week is incomplete when a skipped workout still has an un-logged sibling', () => {
    const scheduled = [sw(1, 1, '2026-05-19'), sw(2, 1, '2026-05-21'), sw(3, 1, '2026-05-23')];
    const result = build(days([1, 0], [1, 2], [1, 4]), scheduled, { skipped: new Set([1]) });
    expect(result.weeks[0]?.completed).toBe(false);
  });

  it('lists each workout under its program week, not the week stored on its row (issue #1023)', () => {
    // A Mon/Wed/Fri schedule saved before #1023 numbered a two-day program by
    // calendar week, storing workouts 1–3 as week 1. Workout 3 is the program's
    // week-2 day, which is where the grid and the workout endpoint show it.
    const scheduled = [
      sw(1, 1, '2026-05-18'),
      sw(2, 1, '2026-05-20'),
      sw(3, 1, '2026-05-22'),
      sw(4, 2, '2026-05-25'),
      sw(5, 2, '2026-05-27'),
    ];
    const spec = days([1, 0], [1, 2], [2, 0], [2, 2], [3, 0]);
    const result = build(spec, scheduled, { completed: new Set([1, 2]) });
    expect(result.weeks.map((w) => [w.week, w.workouts.map((ws) => ws.workoutNum), w.completed])).toEqual([
      [1, [1, 2], true],
      [2, [3, 4], false],
      [3, [5], false],
    ]);
    // The row supplies only the date.
    expect(result.weeks[1]?.workouts[0]?.date).toBe('2026-05-22');
  });

  it('leaves out a scheduled row past the program’s last day (issue #1023)', () => {
    // Such a row dates no workout of the program: there is no card for it, and
    // counting it would hold its week's phase open on the plan page for good.
    const scheduled = [sw(1, 1, '2026-05-18'), sw(2, 1, '2026-05-20'), sw(3, 2, '2026-05-25')];
    expect(build(ONE_WEEK_TWO_DAYS, scheduled, { completed: new Set([1, 2]) }).weeks).toEqual([
      {
        week: 1,
        workouts: [
          { workoutNum: 1, date: '2026-05-18', skipped: false },
          { workoutNum: 2, date: '2026-05-20', skipped: false },
        ],
        completed: true,
      },
    ]);
  });

  it('lists a program day with no scheduled row on its spec-relative date (issue #1023)', () => {
    // A schedule saved before #1023 with fewer days a week than the program dated
    // too few workouts. The days it missed are still workouts: the grid and the
    // workout endpoint show them on their spec-relative date, macrocycleStart +
    // (week-1)*7 + offset. Leaving them out would keep their weeks, and every phase
    // containing them, from ever completing on the plan page.
    const spec = days([1, 0], [1, 2], [2, 0], [2, 2]);
    const scheduled = [sw(1, 1, '2026-05-19'), sw(2, 1, '2026-05-22')];
    const overrides = new Map([[4, new Date('2026-05-30T00:00:00.000Z')]]);
    const result = build(spec, scheduled, { overrides, completed: new Set([1, 2, 3, 4]) });
    expect(result.weeks).toEqual([
      {
        week: 1,
        workouts: [
          { workoutNum: 1, date: '2026-05-19', skipped: false },
          { workoutNum: 2, date: '2026-05-22', skipped: false },
        ],
        completed: true,
      },
      {
        week: 2,
        workouts: [
          { workoutNum: 3, date: '2026-05-26', skipped: false }, // 2026-05-19 + 7 + 0
          { workoutNum: 4, date: '2026-05-30', skipped: false }, // rescheduled
        ],
        completed: true,
      },
    ]);
  });

  it('lists a program week with no workout days as empty and completed (issue #1023)', () => {
    // A custom spec can skip a week (here week 2 of 3). The week is still part of
    // the program, so a phase containing it must be able to complete.
    const scheduled = [sw(1, 1, '2026-05-19'), sw(2, 3, '2026-06-02')];
    const result = build(days([1, 0], [3, 0]), scheduled, { completed: new Set([1, 2]) });
    expect(result.weeks.map((w) => [w.week, w.workouts.map((ws) => ws.workoutNum), w.completed])).toEqual([
      [1, [1], true],
      [2, [], true],
      [3, [2], true],
    ]);
  });

  it('surfaces per-workout metadata top-level in no-schedule mode (issue #740)', () => {
    const result = build(ONE_WEEK_TWO_DAYS, [], {
      overrides: new Map([[2, new Date('2026-05-22T00:00:00.000Z')]]),
      completed: new Set([1]),
      skipped: new Set([3]),
    });
    expect(result.weeks).toEqual([]);
    expect(result.dateOverrides).toEqual({ 2: '2026-05-22' });
    expect(result.completedWorkoutNums).toEqual([1]);
    expect(result.skippedWorkoutNums).toEqual([3]);
  });

  it('surfaces the same top-level metadata in schedule mode', () => {
    const scheduled = [sw(1, 1, '2026-05-19'), sw(2, 1, '2026-05-21')];
    const result = build(ONE_WEEK_TWO_DAYS, scheduled, {
      overrides: new Map([[1, new Date('2026-05-20T00:00:00.000Z')]]),
      completed: new Set([1]),
      skipped: new Set(),
    });
    expect(result.weeks).toHaveLength(1);
    expect(result.dateOverrides).toEqual({ 1: '2026-05-20' });
    expect(result.completedWorkoutNums).toEqual([1]);
    expect(result.skippedWorkoutNums).toEqual([]);
  });
});

describe('scheduleCoverage (issue #1023)', () => {
  // An unregistered program runs its spec once: here 3 days, one a week.
  const spec = [
    { week: 1, offset: 0 },
    { week: 2, offset: 0 },
    { week: 3, offset: 0 },
  ];
  const rows = (...workoutNums: number[]): ScheduledWorkout[] =>
    workoutNums.map((workoutNum) => ({ workoutNum, weekNum: 1, scheduledDate: new Date('2026-05-18T00:00:00.000Z') }));

  it('finds nothing when the rows are exactly the program days, as a macrocycle scheduled since #1023 has', () => {
    expect(scheduleCoverage('my-program', spec, rows(1, 2, 3))).toEqual({ pastLastDay: [], unscheduledDays: 0 });
  });

  it('lists rows past the program’s last day', () => {
    expect(scheduleCoverage('my-program', spec, rows(1, 2, 3, 4, 5))).toEqual({ pastLastDay: [4, 5], unscheduledDays: 0 });
  });

  it('counts program days with no row', () => {
    expect(scheduleCoverage('my-program', spec, rows(1))).toEqual({ pastLastDay: [], unscheduledDays: 2 });
  });

  it('numbers the program by its canonical length', () => {
    // 5-3-1 tiles its block to 12 weeks, so a 1-day-a-week spec has 12 days.
    expect(scheduleCoverage('5-3-1', [{ week: 1, offset: 0 }], rows(12, 13))).toEqual({
      pastLastDay: [13],
      unscheduledDays: 11,
    });
  });
});
