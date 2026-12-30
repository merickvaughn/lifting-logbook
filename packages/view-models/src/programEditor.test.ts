import type { CustomProgramSpecRow, ProposedAdditionResponse } from '@lifting-logbook/types';
import {
  daysFromSpecs,
  daysMoved,
  defaultWeeks,
  editorSave,
  lastSetDraftProblem,
  planListChanges,
  runListPlan,
  savedDayOffsets,
  specsFromDays,
  uid,
  type LiftInstance,
  type ProposedAdditionsApi,
  type WeekParams,
  type WorkoutDayModel,
} from './programEditor';
import { proposedAdditionError } from './proposedAdditions';

function makeInstance(lift: string): LiftInstance {
  return { id: uid(), lift, weeks: defaultWeeks(5), modifications: [] };
}

function makeDay(...lifts: string[]): WorkoutDayModel {
  return { id: uid(), instances: lifts.map(makeInstance) };
}

const naturalKey = (s: CustomProgramSpecRow) => `${s.week}:${s.offset}:${s.lift}:${s.order}`;

function legacyRow(week: number, lift: string, order: number, offset = 0): CustomProgramSpecRow {
  return {
    week,
    offset,
    lift,
    order,
    increment: 5,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: '0.4,0.5,0.6',
    wtDecrementPct: 0.1,
    activation: 'compound',
  };
}

describe('specsFromDays', () => {
  it('emits one row per (week × instance) with contiguous offsets and 1-based order', () => {
    const specs = specsFromDays([makeDay('Squat', 'Bench Press'), makeDay('Overhead Press')]);
    // (2 + 1) instances × 3 weeks
    expect(specs).toHaveLength(9);
    expect([...new Set(specs.map((s) => s.offset))].sort()).toEqual([0, 1]);
    expect([...new Set(specs.map((s) => s.week))].sort()).toEqual([1, 2, 3]);
    // Day 1 orders are 1,2; Day 2 order is 1.
    const day0Week1 = specs.filter((s) => s.offset === 0 && s.week === 1);
    expect(day0Week1.map((s) => s.order)).toEqual([1, 2]);
  });

  it('places the same lift on two days as distinct offsets with no duplicate natural key', () => {
    // Squat on Day 1 and Day 3 — the motivating requirement (issue #751).
    const specs = specsFromDays([
      makeDay('Squat', 'Bench Press'),
      makeDay('Overhead Press'),
      makeDay('Squat', 'Deadlift'),
    ]);
    const squat = specs.filter((s) => s.lift === 'Squat');
    expect(squat).toHaveLength(6); // 2 instances × 3 weeks
    expect([...new Set(squat.map((s) => s.offset))].sort()).toEqual([0, 2]);
    const keys = specs.map(naturalKey);
    expect(new Set(keys).size).toBe(keys.length); // no P2002 collision by construction
  });

  it('distinguishes the same lift twice within one day by order', () => {
    const specs = specsFromDays([makeDay('Squat', 'Squat')]);
    const week1 = specs.filter((s) => s.week === 1);
    expect(week1.map((s) => s.order)).toEqual([1, 2]);
    expect(week1.every((s) => s.offset === 0)).toBe(true);
  });

  it('drops empty days and keeps the remaining offsets contiguous', () => {
    const specs = specsFromDays([makeDay('Squat'), makeDay(), makeDay('Bench Press')]);
    expect([...new Set(specs.map((s) => s.offset))].sort()).toEqual([0, 1]);
    expect(specs.filter((s) => s.lift === 'Bench Press').every((s) => s.offset === 1)).toBe(true);
  });

  it('emits nothing when every day is empty', () => {
    expect(specsFromDays([makeDay(), makeDay()])).toEqual([]);
    expect(specsFromDays([])).toEqual([]);
  });

  it('preserves per-week loading params', () => {
    const week = (reps: number, amrap: boolean): WeekParams => ({
      sets: 5,
      reps,
      amrap,
      increment: 5,
      warmUpPct: '0.4',
      wtDecrementPct: 0.1,
      activation: 'compound',
    });
    const day: WorkoutDayModel = {
      id: uid(),
      instances: [{ id: uid(), lift: 'Squat', weeks: { 1: week(5, false), 2: week(3, false), 3: week(1, true) }, modifications: [] }],
    };
    const specs = specsFromDays([day]);
    expect(specs.find((s) => s.week === 1)?.reps).toBe(5);
    expect(specs.find((s) => s.week === 2)?.reps).toBe(3);
    expect(specs.find((s) => s.week === 3)?.reps).toBe(1);
    expect(specs.find((s) => s.week === 3)?.amrap).toBe(true);
  });

  it('never emits a client-only id field', () => {
    const specs = specsFromDays([makeDay('Squat')]);
    for (const row of specs) {
      expect(Object.prototype.hasOwnProperty.call(row, 'id')).toBe(false);
    }
  });
});

describe('daysFromSpecs', () => {
  it('round-trips the day/instance structure through specsFromDays', () => {
    const days = [makeDay('Squat', 'Bench Press'), makeDay('Overhead Press'), makeDay('Squat', 'Deadlift')];
    const roundTrip = daysFromSpecs(specsFromDays(days));
    expect(roundTrip.map((d) => d.instances.map((i) => i.lift))).toEqual([
      ['Squat', 'Bench Press'],
      ['Overhead Press'],
      ['Squat', 'Deadlift'],
    ]);
  });

  // #1210: the editor doesn't edit a row's progression, but saving replaces every row, so a
  // dropped value would move a backfilled program off `amrap_gated`.
  it('carries each row progression and repsLow through an edit round-trip', () => {
    const rows: CustomProgramSpecRow[] = [1, 2, 3].map((week) => ({
      ...legacyRow(week, 'Cable Curl', 1),
      reps: 12,
      progression: week === 1 ? 'amrap_gated' : 'double',
      repsLow: 8,
    }));
    const saved = specsFromDays(daysFromSpecs(rows));
    expect(saved.map((s) => [s.week, s.progression, s.repsLow])).toEqual([
      [1, 'amrap_gated', 8],
      [2, 'double', 8],
      [3, 'double', 8],
    ]);
  });

  it('clears a carried repsLow once reps is lowered below it, and keeps the progression', () => {
    const rows: CustomProgramSpecRow[] = [1, 2, 3].map((week) => ({
      ...legacyRow(week, 'Cable Curl', 1),
      reps: 12,
      progression: 'double',
      repsLow: 8,
    }));
    const days = daysFromSpecs(rows);
    const inst = days[0]?.instances[0];
    if (!inst) throw new Error('expected one loaded lift');
    inst.weeks[2] = { ...inst.weeks[2], reps: 6 };
    const saved = specsFromDays(days);
    expect(saved.map((s) => [s.week, s.reps, s.progression, s.repsLow])).toEqual([
      [1, 12, 'double', 8],
      [2, 6, 'double', null],
      [3, 12, 'double', 8],
    ]);
  });

  it("carries a slot's start-on modifications through an edit round-trip, and clears them (#1155)", () => {
    const rows = [1, 2, 3].map((week) => ({ ...legacyRow(week, 'Cable Curl', 1), modifications: ['m-wide'] }));

    const days = daysFromSpecs(rows);
    expect(days[0]?.instances[0]?.modifications).toEqual(['m-wide']);
    expect(specsFromDays(days).map((r) => r.modifications)).toEqual([['m-wide'], ['m-wide'], ['m-wide']]);

    // A slot with none sends [], so the API clears what was stored rather than keeping it.
    const cleared = days.map((d) => ({ ...d, instances: d.instances.map((i) => ({ ...i, modifications: [] })) }));
    expect(specsFromDays(cleared).map((r) => r.modifications)).toEqual([[], [], []]);
  });

  // Null, not absent: the API keeps a stored value for a field left out, so a row with no
  // override would otherwise inherit what a deleted row at the same position held.
  it('sends progression and repsLow as null on a row that has none', () => {
    const saved = specsFromDays(daysFromSpecs([legacyRow(1, 'Squat', 1)]));
    expect(saved[0]).toMatchObject({ progression: null, repsLow: null });
  });

  // #1526: a save replaces every row, so a dropped load percentage would plan the slot at 100%.
  it('carries each week’s load percentage through an edit round-trip, null where a week has none', () => {
    const rows: CustomProgramSpecRow[] = [1, 2, 3].map((week) => ({
      ...legacyRow(week, 'Overhead Press', 1),
      ...(week !== 3 && { loadPct: week === 1 ? 0.85 : 0.7 }),
    }));
    const saved = specsFromDays(daysFromSpecs(rows));
    expect(saved.map((s) => [s.week, s.loadPct])).toEqual([
      [1, 0.85],
      [2, 0.7],
      [3, null],
    ]);
  });

  // #1527: a save replaces every row, so a dropped setting would let the volume slot move the max.
  it('carries each week’s holds-max setting through an edit round-trip, null where a week has none', () => {
    const rows: CustomProgramSpecRow[] = [1, 2, 3].map((week) => ({
      ...legacyRow(week, 'Overhead Press', 1),
      ...(week !== 3 && { holdsMax: week === 1 ? true : false }),
    }));
    const saved = specsFromDays(daysFromSpecs(rows));
    expect(saved.map((s) => [s.week, s.holdsMax])).toEqual([
      [1, true],
      [2, null],
      [3, null],
    ]);
  });

  // #1819: the editor doesn't show a row's set order or per-set reps, so a save carries them through,
  // and drops per-set reps that no longer give one target per set once Sets changed.
  it('carries each week’s set order and per-set reps through an edit, clearing reps that no longer fit', () => {
    const rows: CustomProgramSpecRow[] = [1, 2, 3].map((week) => ({
      ...legacyRow(week, 'Squat', 1),
      ...(week !== 3 && { ascending: true, setReps: week === 1 ? [5, 3, 1] : [3, 3, 3] }),
    }));
    const days = daysFromSpecs(rows);
    const saved = specsFromDays(days);
    expect(saved.map((s) => [s.week, s.ascending, s.setReps])).toEqual([
      [1, true, [5, 3, 1]],
      [2, true, [3, 3, 3]],
      [3, null, null],
    ]);
    const week2 = days[0]?.instances[0]?.weeks[2];
    if (!week2) throw new Error('no week 2');
    week2.sets = 4;
    expect(specsFromDays(days).map((s) => s.setReps)).toEqual([[5, 3, 1], null, null]);
  });

  // #2064: the editor doesn't show a group's timing yet, so a save carries it through, and drops it
  // from a row the lifter took out of its group.
  it('carries each group’s timing through an edit, and clears it with the group', () => {
    const cap = { kind: 'cap' as const, seconds: 900 };
    const rows: CustomProgramSpecRow[] = [
      { ...legacyRow(1, 'Squat', 1), group: 'A', groupTiming: cap },
      { ...legacyRow(1, 'Bench Press', 2), group: 'A', groupTiming: cap },
    ];
    const days = daysFromSpecs(rows);
    expect(specsFromDays(days).filter((s) => s.week === 1).map((s) => s.groupTiming)).toEqual([cap, cap]);
    const week1 = days[0]?.instances[0]?.weeks[1];
    if (!week1) throw new Error('no week 1');
    delete week1.group;
    expect(specsFromDays(days).filter((s) => s.week === 1).map((s) => s.groupTiming)).toEqual([null, cap]);
  });

  // #1739: a save replaces every row, so a dropped group would split the superset.
  it('carries each slot’s group through an edit round-trip, null for a slot in none', () => {
    const rows: CustomProgramSpecRow[] = [1, 2, 3].flatMap((week) => [
      { ...legacyRow(week, 'Bench Press', 1), group: 'A' },
      { ...legacyRow(week, 'Barbell Row', 2), group: 'A' },
      legacyRow(week, 'Squat', 3),
    ]);
    const days = daysFromSpecs(rows);
    expect(days[0]?.instances.map((inst) => inst.weeks[1].group)).toEqual(['A', 'A', undefined]);
    const saved = specsFromDays(days);
    expect(saved.filter((s) => s.week === 1).map((s) => [s.lift, s.group])).toEqual([
      ['Bench Press', 'A'],
      ['Barbell Row', 'A'],
      ['Squat', null],
    ]);
  });

  // A spec file can group a slot on some weeks only, such as a week-3 superset. The editor keeps
  // each week's, so saving the program doesn't move them to every week or drop them.
  it('carries groups that differ by week through an edit round-trip unchanged', () => {
    const groups: Record<number, [string | null, string | null, string | null]> = {
      1: [null, null, null],
      2: ['B', 'B', null],
      3: ['A', 'A', 'A'],
    };
    const rows: CustomProgramSpecRow[] = [1, 2, 3].flatMap((week) =>
      ['Bench Press', 'Barbell Row', 'Squat'].map((lift, i) => ({
        ...legacyRow(week, lift, i + 1),
        group: groups[week]?.[i] ?? null,
      })),
    );

    const saved = specsFromDays(daysFromSpecs(rows));

    const byKey = (s: CustomProgramSpecRow) => `${s.week} ${s.order}`;
    expect(Object.fromEntries(saved.map((s) => [byKey(s), s.group]))).toEqual(
      Object.fromEntries(rows.map((s) => [byKey(s), s.group])),
    );
  });

  // #1740: a save replaces every row, so a dropped plan would lose the week's last-set stages.
  it('carries each week’s last-set plan through an edit round-trip, null where a week has none', () => {
    const drop = { style: 'drop' as const, stages: 2, reps: null, dropPct: 25, rule: 'all' as const };
    const rows: CustomProgramSpecRow[] = [1, 2, 3].map((week) => ({
      ...legacyRow(week, 'Bench Press', 1),
      ...(week === 2 && { lastSet: drop }),
    }));
    const saved = specsFromDays(daysFromSpecs(rows));
    expect(saved.map((s) => [s.week, s.lastSet])).toEqual([
      [1, null],
      [2, drop],
      [3, null],
    ]);
  });

  it('completes a draft with the defaults a blank field takes, and reports one that does not hold together', () => {
    expect(lastSetDraftProblem({ style: 'rest_pause', stages: 2, reps: null }, 'Bench Press')).toBeNull();
    const day = makeDay('Bench Press');
    const inst = day.instances[0];
    if (!inst) throw new Error('no instance');
    inst.weeks[1] = { ...inst.weeks[1], lastSet: { style: 'rest_pause', stages: 2, reps: null } };
    expect(specsFromDays([day])[0]?.lastSet).toEqual({ style: 'rest_pause', stages: 2, reps: null, restSeconds: 15, rule: 'first' });
    expect(lastSetDraftProblem({ style: 'drop', stages: null }, 'Bench Press')).toBe('Stages must be a whole number from 1 to 10.');
    expect(lastSetDraftProblem(undefined, 'Bench Press')).toBeNull();
  });

  // A save replaces every row: a draft that doesn't hold together must never be sent as null, which
  // would clear the stored plan. collectSpecs refuses it first; reaching a save is a bug.
  it('throws for a draft that does not hold together rather than saving it as no plan', () => {
    const day = makeDay('Bench Press');
    const inst = day.instances[0];
    if (!inst) throw new Error('no instance');
    inst.weeks[2] = { ...inst.weeks[2], lastSet: { style: 'drop', stages: 2 } };
    expect(() => specsFromDays([day])).toThrow('An unchecked last-set plan reached a save: A drop set needs a Drop %');
  });

  // A complex round is one weight for every lift and can't have stages.
  it('refuses any last-set plan on a complex, and takes none', () => {
    const plan = { style: 'drop' as const, stages: 2, dropPct: 20 };
    expect(lastSetDraftProblem(plan, 'complex:c1')).toBe(
      "A complex can't plan a last set: a complex round is one weight for every lift, with no stages.",
    );
    expect(lastSetDraftProblem(undefined, 'complex:c1')).toBeNull();
  });

  it('collapses a legacy all-offset-0 program to a single populated day', () => {
    const legacy: CustomProgramSpecRow[] = [1, 2, 3].flatMap((week) => [
      legacyRow(week, 'Squat', 1),
      legacyRow(week, 'Bench Press', 2),
    ]);
    const days = daysFromSpecs(legacy);
    expect(days).toHaveLength(1);
    expect(days[0]?.instances.map((i) => i.lift)).toEqual(['Squat', 'Bench Press']);
  });

  it('reconstructs a multi-day preset (spaced offsets 0/2/4) as separate days', () => {
    const specs: CustomProgramSpecRow[] = [];
    const layout: [number, string[]][] = [
      [0, ['Bench Press', 'Weighted Pull-ups']],
      [2, ['Squat']],
      [4, ['Overhead Press']],
    ];
    for (const [offset, lifts] of layout) {
      for (const week of [1, 2, 3]) {
        lifts.forEach((lift, i) => specs.push(legacyRow(week, lift, i + 1, offset)));
      }
    }
    const days = daysFromSpecs(specs);
    expect(days).toHaveLength(3);
    expect(days.map((d) => d.instances.length)).toEqual([2, 1, 1]);
    // Re-saving keeps the source spacing: no-schedule dates are cycleStart + offset, so
    // collapsing 0/2/4 to 0/1/2 would move a Mon/Wed/Fri preset to Mon/Tue/Wed (#761).
    expect([...new Set(specsFromDays(days).map((s) => s.offset))].sort()).toEqual([0, 2, 4]);
  });

  it('keeps the surviving days at their source offsets when a day is removed', () => {
    const lifts = ['Squat', 'Bench Press', 'Deadlift'];
    const specs = lifts.flatMap((lift, i) => [1, 2, 3].map((week) => legacyRow(week, lift, 1, i * 2)));
    const withoutWednesday = daysFromSpecs(specs).filter((_, i) => i !== 1);
    const resaved = specsFromDays(withoutWednesday);
    expect([...new Set(resaved.map((s) => s.offset))].sort()).toEqual([0, 4]);
  });

  it('places a day added after a spaced program on the next free offset', () => {
    const specs = [0, 2, 4].flatMap((offset) => [1, 2, 3].map((week) => legacyRow(week, 'Squat', 1, offset)));
    const days = [...daysFromSpecs(specs), makeDay('Bench Press')];
    const benchOffsets = specsFromDays(days)
      .filter((s) => s.lift === 'Bench Press')
      .map((s) => s.offset);
    expect(new Set(benchOffsets)).toEqual(new Set([5]));
  });

  it('falls back to the week-1 row for weeks with no stored row', () => {
    const days = daysFromSpecs([
      { ...legacyRow(1, 'Squat', 1), sets: 4, reps: 6 },
    ]);
    const inst = days[0]?.instances[0];
    expect(inst?.weeks[1].sets).toBe(4);
    expect(inst?.weeks[2].sets).toBe(4); // fell back to week 1
    expect(inst?.weeks[3].reps).toBe(6);
  });

  it('keeps both lifts when two different lifts share the same (offset, order)', () => {
    // Not producible by the editor or presets (they assign each lift a distinct
    // order), but reachable via the custom-program spec-import path — the natural
    // key includes `lift`, so the store permits it. Grouping by `order` alone would
    // silently drop one lift on edit-load, then delete it permanently on re-save.
    const specs: CustomProgramSpecRow[] = [1, 2, 3].flatMap((week) => [
      legacyRow(week, 'Squat', 1, 0),
      legacyRow(week, 'Bench Press', 1, 0),
    ]);
    const days = daysFromSpecs(specs);
    expect(days).toHaveLength(1);
    const lifts = days[0]?.instances.map((i) => i.lift) ?? [];
    expect(lifts).toHaveLength(2);
    expect([...lifts].sort()).toEqual(['Bench Press', 'Squat']);
    // Re-saving renumbers order so the two instances no longer collide.
    const resaved = specsFromDays(days);
    const week1Day0 = resaved.filter((s) => s.week === 1 && s.offset === 0);
    expect(week1Day0.map((s) => s.order).sort()).toEqual([1, 2]);
    const keys = resaved.map(naturalKey);
    expect(new Set(keys).size).toBe(keys.length); // no duplicate natural key
  });
});

describe('editorSave (#3249)', () => {
  const save = (over: Partial<Parameters<typeof editorSave>[0]> = {}) =>
    editorSave({
      name: 'My Program',
      lengthText: '',
      days: [makeDay('Squat', 'Bench Press')],
      warmUpBasis: 'top_set',
      liftLabel: (lift) => lift,
      ...over,
    });
  const errorOf = (result: ReturnType<typeof editorSave>) => ('error' in result ? result.error : null);

  it('sends the rows and no length when the program can be saved', () => {
    const result = save();
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.length).toBeNull();
    expect(result.specs).toHaveLength(6);
  });

  it('sends a length typed in range', () => {
    const result = save({ lengthText: ' 12 ' });
    expect('error' in result ? null : result.length).toBe(12);
  });

  it('needs a name', () => {
    expect(errorOf(save({ name: '   ' }))).toBe('Name is required.');
  });

  it.each([['2.5'], ['0'], ['53']])('refuses a length of %s', (lengthText) => {
    expect(errorOf(save({ lengthText }))).toBe('Macrocycle length must be a whole number of weeks from 1 to 52.');
  });

  it('refuses a length box holding text that is not a number yet', () => {
    expect(errorOf(save({ lengthBadInput: true }))).toMatch(/^Macrocycle length must be a whole number/);
  });

  it('needs a lift on some day', () => {
    expect(errorOf(save({ days: [makeDay()] }))).toBe('Add at least one lift to a workout day.');
  });

  it('refuses a length shorter than the block', () => {
    expect(errorOf(save({ lengthText: '2' }))).toBe("Macrocycle length can't be shorter than the 3 weeks below.");
  });

  it('takes a length equal to the block', () => {
    expect(errorOf(save({ lengthText: '3' }))).toBeNull();
  });

  it('refuses a back-off past its bound, naming the lift as the editor shows it', () => {
    const day = makeDay('Squat');
    const inst = day.instances[0];
    if (!inst) throw new Error('expected one lift');
    inst.weeks[1] = { ...inst.weeks[1], sets: 3, wtDecrementPct: 0.6 };
    expect(errorOf(save({ days: [day], liftLabel: (lift) => `${lift}!` }))).toBe(
      "Week 1, Day 1, Squat!: Back-off % can be at most 50% with 3 sets, or the last set's weight goes below zero.",
    );
  });

  it('refuses a group of one lift', () => {
    const day = makeDay('Squat', 'Bench Press');
    const inst = day.instances[0];
    if (!inst) throw new Error('expected two lifts');
    inst.weeks = { 1: { ...inst.weeks[1], group: 'A' }, 2: { ...inst.weeks[2], group: 'A' }, 3: { ...inst.weeks[3], group: 'A' } };
    expect(errorOf(save({ days: [day] }))).toMatch(/^Week 1, Day 1: group A has only one lift\./);
  });
});

describe('savedDayOffsets', () => {
  const loaded = [legacyRow(1, 'Squat', 1, 0), legacyRow(1, 'Bench Press', 1, 2), legacyRow(1, 'Deadlift', 1, 4)];

  it('keeps each day where it was when nothing moved', () => {
    const days = daysFromSpecs(loaded);
    const saved = savedDayOffsets(loaded, days);
    expect([...saved]).toEqual([
      [0, 0],
      [2, 2],
      [4, 4],
    ]);
    expect(daysMoved(saved)).toBe(false);
  });

  it('drops a removed or emptied day, and leaves a later day where it was', () => {
    const [first, second, third] = daysFromSpecs(loaded);
    if (!first || !second || !third) throw new Error('expected three days');
    const saved = savedDayOffsets(loaded, [first, { ...second, instances: [] }]);
    expect(saved.get(2)).toBeNull();
    expect(saved.get(4)).toBeNull();
    expect(saved.get(0)).toBe(0);
    expect(daysMoved(saved)).toBe(true);
    expect(savedDayOffsets(loaded, [first, third]).get(4)).toBe(4);
  });

  it('moves a loaded day that an earlier added day now precedes', () => {
    const [first, ...rest] = daysFromSpecs([legacyRow(1, 'Squat', 1, 0), legacyRow(1, 'Bench Press', 1, 1)]);
    if (!first) throw new Error('expected a day');
    const saved = savedDayOffsets([legacyRow(1, 'Squat', 1, 0), legacyRow(1, 'Bench Press', 1, 1)], [makeDay('Row'), first, ...rest]);
    expect([...saved]).toEqual([
      [0, 1],
      [1, 2],
    ]);
    expect(daysMoved(saved)).toBe(true);
  });
});

describe('planListChanges and runListPlan (#2854, #3327)', () => {
  const loaded = [legacyRow(1, 'Squat', 1, 0), legacyRow(1, 'Bench Press', 1, 2)];
  const entry = (id: string, lift: string, day: number | null, programId: string | null = 'p1'): ProposedAdditionResponse => ({
    id,
    lift,
    liftName: lift,
    programId,
    day,
    note: null,
    createdAt: '2026-12-01T00:00:00.000Z',
  });

  function fakeApi(
    fail: Partial<Record<keyof ProposedAdditionsApi, unknown>> = {},
    listed: ProposedAdditionResponse[] = [entry('kept', 'Row', 3)],
  ) {
    const calls: string[] = [];
    const api: ProposedAdditionsApi = {
      fetchProposedAdditions: async () => {
        calls.push('fetch');
        if (fail.fetchProposedAdditions) throw fail.fetchProposedAdditions;
        return listed;
      },
      createProposedAddition: async (body) => {
        calls.push(`create ${body.lift} ${body.programId} ${body.day}`);
        if (fail.createProposedAddition) throw fail.createProposedAddition;
        return entry('new', body.lift, body.day, body.programId);
      },
      updateProposedAddition: async (id, body) => {
        calls.push(`update ${id} ${body.day}`);
        if (fail.updateProposedAddition) throw fail.updateProposedAddition;
        return entry(id, 'Row', body.day);
      },
      deleteProposedAddition: async (id) => {
        calls.push(`delete ${id}`);
        if (fail.deleteProposedAddition) throw fail.deleteProposedAddition;
      },
    };
    return { api, calls };
  }

  it('deletes a promoted entry whose row was saved, keeps one whose row was removed, and creates a moved row on its day', () => {
    const [squatDay, benchDay] = daysFromSpecs(loaded);
    if (!squatDay || !benchDay) throw new Error('expected two days');
    const promoted = makeInstance('Row');
    const moved = makeInstance('Curl');
    const plan = planListChanges({
      loadedSpecs: loaded,
      days: [{ ...squatDay, instances: [...squatDay.instances, promoted] }, benchDay],
      promotes: new Map([
        ['saved', { dayId: squatDay.id, instId: promoted.id }],
        ['dropped', { dayId: benchDay.id, instId: 'a row removed since' }],
      ]),
      moves: [{ dayId: benchDay.id, index: 1, inst: moved }],
      entries: [],
    });
    expect(plan.deletes).toEqual(['saved']);
    // The bench day was saved at offset 2, so its entry names day 3.
    expect(plan.creates).toEqual([{ lift: 'Curl', day: 3 }]);
    // No loaded day moved, so no entry's day needs fixing.
    expect(plan.fixes).toEqual([]);
    expect(plan.made).toEqual([]);
  });

  it('names no day for a row moved off a day the save drops', () => {
    const [squatDay, benchDay] = daysFromSpecs(loaded);
    const moved = benchDay?.instances[0];
    if (!squatDay || !benchDay || !moved) throw new Error('expected two days');
    const plan = planListChanges({
      loadedSpecs: loaded,
      days: [squatDay, { ...benchDay, instances: [] }],
      promotes: new Map(),
      moves: [{ dayId: benchDay.id, index: 0, inst: moved }],
      entries: null,
    });
    expect(plan.creates).toEqual([{ lift: 'Bench Press', day: null }]);
    // The save dropped a loaded day, so the entries naming one are worked out when it runs.
    expect(plan.fixes).toBeNull();
  });

  it('has nothing to send when nothing was staged and no day moved, and makes no call', async () => {
    const days = daysFromSpecs(loaded);
    const plan = planListChanges({ loadedSpecs: loaded, days, promotes: new Map(), moves: [], entries: [] });
    expect([plan.deletes, plan.creates, plan.fixes]).toEqual([[], [], []]);
    const { api, calls } = fakeApi();
    expect((await runListPlan(api, 'p1', plan, () => {})).left).toBeNull();
    expect(calls).toEqual([]);
  });

  it('carries out a plan, reading the list for the day fixes, and gives the list after it', async () => {
    const { api, calls } = fakeApi();
    const outcome = await runListPlan(api, 'p1', {
      deletes: ['promoted'],
      creates: [{ lift: 'Curl', day: null }],
      fixes: null,
      entries: null,
      // Day 3 (offset 2) moved to day 2.
      savedOffsetOf: new Map([[2, 1]]),
      made: [],
    }, () => {});
    expect(calls).toEqual(['delete promoted', 'create Curl p1 null', 'fetch', 'update kept 2']);
    expect(outcome.left).toBeNull();
    // The list read stands in for the one held, with the fix applied, even for a list never read.
    expect(outcome.update([entry('promoted', 'Row', null)])?.map((e) => [e.id, e.day])).toEqual([['kept', 2]]);
    expect(outcome.update(null)?.map((e) => e.id)).toEqual(['kept']);
  });

  it('updates the list it holds when the plan already had it, and leaves an unread list alone', async () => {
    const { api } = fakeApi();
    const outcome = await runListPlan(api, 'p1', {
      deletes: ['promoted'],
      creates: [{ lift: 'Curl', day: 1 }],
      fixes: [],
      entries: [],
      savedOffsetOf: new Map(),
      made: [],
    }, () => {});
    expect(outcome.update([entry('promoted', 'Row', null), entry('x', 'Dip', null)])?.map((e) => e.id)).toEqual(['x', 'new']);
    expect(outcome.update(null)).toBeNull();
    expect(outcome.update(undefined)).toBeUndefined();
    // A list read while the calls were out may already hold the created entry: it isn't added twice.
    expect(outcome.update([entry('x', 'Dip', null), entry('new', 'Curl', 1)])?.map((e) => e.id)).toEqual(['x', 'new']);
  });

  it('reports a failed call, says what failed, and leaves only the failed part to retry', async () => {
    const down = Object.assign(new Error('offline'), { status: 503 });
    const { api } = fakeApi({ createProposedAddition: down });
    const report = jest.fn();
    const outcome = await runListPlan(
      api,
      'p1',
      { deletes: ['promoted'], creates: [{ lift: 'Curl', day: 1 }], fixes: [], entries: [], savedOffsetOf: new Map(), made: [] },
      report,
    );
    expect(report).toHaveBeenCalledWith('createProposedAddition', down, {});
    expect(outcome.left?.message).toBe(proposedAdditionError(down, 'add a moved lift to the list'));
    expect(outcome.left?.plan.deletes).toEqual([]);
    expect(outcome.left?.plan.creates).toEqual([{ lift: 'Curl', day: 1 }]);
    expect(outcome.left?.plan.fixes).toEqual([]);
  });

  it('counts a day fix for an entry removed on another device as done, and drops the entry', async () => {
    const gone = Object.assign(new Error('Not found'), { status: 404 });
    const { api } = fakeApi({ updateProposedAddition: gone });
    const outcome = await runListPlan(api, 'p1', {
      deletes: [],
      creates: [],
      fixes: [{ id: 'kept', day: 2 }],
      entries: null,
      savedOffsetOf: new Map(),
      made: [],
    }, () => {});
    expect(outcome.left).toBeNull();
    expect(outcome.update([entry('kept', 'Row', 3)])).toEqual([]);
  });

  it('counts a delete of an entry removed on another device as done', async () => {
    const gone = Object.assign(new Error('Not found'), { status: 404 });
    const { api } = fakeApi({ deleteProposedAddition: gone });
    const report = jest.fn();
    const outcome = await runListPlan(
      api,
      'p1',
      { deletes: ['promoted'], creates: [], fixes: [], entries: [], savedOffsetOf: new Map(), made: [] },
      report,
    );
    expect(outcome.left).toBeNull();
    expect(report).not.toHaveBeenCalled();
    expect(outcome.update([entry('promoted', 'Row', null)])).toEqual([]);
  });

  it('leaves an entry it created alone when it reads the list for the day fixes (#3347)', async () => {
    // The created entry names day 2, the saved offset of a new day, which no loaded day had.
    const created = entry('new', 'Curl', 2);
    const { api, calls } = fakeApi({}, [entry('kept', 'Row', 3), created]);
    const outcome = await runListPlan(api, 'p1', {
      deletes: [],
      creates: [{ lift: 'Curl', day: 2 }],
      fixes: null,
      entries: null,
      // Loaded day 3 (offset 2) was dropped; the new day took offset 1.
      savedOffsetOf: new Map([[0, 0], [2, null]]),
      made: [],
    }, () => {});
    expect(calls).toEqual(['create Curl p1 2', 'fetch', 'update kept null']);
    expect(outcome.update(undefined)?.map((e) => [e.id, e.day])).toEqual([['kept', null], ['new', 2]]);
  });

  it('keeps the fixes for a retry when the list read fails, and carries what it created', async () => {
    const down = Object.assign(new Error('offline'), { status: 503 });
    const { api, calls } = fakeApi({ fetchProposedAdditions: down });
    const outcome = await runListPlan(api, 'p1', {
      deletes: ['promoted'],
      creates: [{ lift: 'Curl', day: null }],
      fixes: null,
      entries: null,
      savedOffsetOf: new Map([[2, null]]),
      made: [],
    }, () => {});
    expect(calls).toEqual(['delete promoted', 'create Curl p1 null', 'fetch']);
    expect(outcome.left?.message).toBe(proposedAdditionError(down, 'check the lifts naming a day this save changed'));
    expect(outcome.left?.plan).toMatchObject({ deletes: [], creates: [], fixes: null, made: ['new'] });
    // The list held is kept, with the delete and the create applied.
    expect(outcome.update([entry('promoted', 'Row', null), entry('x', 'Dip', 3)])?.map((e) => e.id)).toEqual(['x', 'new']);

    // The retry reads the list, which now holds the entry made above, and leaves it alone: as if it
    // named day 2, a day no loaded day maps to, which a fix would otherwise clear.
    const retry = fakeApi({}, [entry('x', 'Dip', 3), entry('new', 'Curl', 2)]);
    const left = outcome.left?.plan;
    if (!left) throw new Error('expected a plan left');
    await runListPlan(retry.api, 'p1', left, () => {});
    expect(retry.calls).toEqual(['fetch', 'update x null']);
  });
});
