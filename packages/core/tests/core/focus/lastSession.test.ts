import { FOCUS_LIMITS } from '@lifting-logbook/types/values';
import { prescribe, recordLastSessions, withoutOwnSession, withoutStaleLastReps, type LiftRecord } from '@src/core';
import { block, entry } from './focusFixtures';

// Dates at UTC midnight, as lift records are stored (issue #894).
const record = (lift: string, iso: string, weight: number, reps: number, setNum = 1, workoutNum = 1): LiftRecord => ({
  program: 'p',
  macrocycleNum: 1,
  workoutNum,
  date: new Date(`${iso}T00:00:00.000Z`),
  lift,
  setNum,
  weight,
  reps,
  notes: '',
});

const TODAY = '2026-10-20';
const b = block({ pool: [entry('Lateral Raise'), entry('Face Pull')] });
const session = (iso: string, weight: number, reps: number[], lift = 'Lateral Raise') =>
  reps.map((r, i) => record(lift, iso, weight, r, i + 1));

describe('recordLastSessions', () => {
  it("records each lift's latest session in the block before today, so a topped session progresses", () => {
    const pool = recordLastSessions(
      b,
      [...session('2026-10-05', 25, [10, 10, 9]), ...session('2026-10-12', 25, [12, 12, 12]), ...session('2026-10-08', 20, [11], 'Face Pull')],
      TODAY,
    );
    expect(pool).toEqual([
      entry('Lateral Raise', { weight: 25, lastReps: [12, 12, 12], lastDate: '2026-10-12' }),
      entry('Face Pull', { weight: 20, lastReps: [11], lastDate: '2026-10-08' }),
    ]);
    const [lateral] = pool ?? [];
    expect(lateral && prescribe(b, lateral, 3, 2.5, '2026-10-20', 0)).toMatchObject({ weight: 27.5, progressed: true });
  });

  it('records a session at the new weight below the top, so the plan holds that weight', () => {
    const recorded = entry('Lateral Raise', { weight: 25, lastReps: [12, 12, 12], lastDate: '2026-10-12' });
    const [lateral] =
      recordLastSessions(block({ pool: [recorded] }), session('2026-10-15', 27.5, [10, 9, 9]), TODAY) ?? [];
    expect(lateral).toMatchObject({ weight: 27.5, lastReps: [10, 9, 9], lastDate: '2026-10-15' });
    expect(lateral && prescribe(b, lateral, 3, 2.5, '2026-10-20', 0)).toMatchObject({ weight: 27.5, progressed: false });
  });

  it.each(['rule', 'auto', 'always'] as const)("leaves out the program's sets from a quality's %s lift (#2477)", (include) => {
    const deadlift = entry('Deadlift', { include, ruleLift: include === 'rule' ? 'Deadlift' : '', weight: 155 });
    const power = block({ area: 'Maximal strength', pool: [deadlift] });
    const program = [record('Deadlift', '2026-10-12', 260, 5, 1, 3), record('Deadlift', '2026-10-12', 340, 7, 2, 3)];
    const planned = ({ workoutNum }: LiftRecord) => workoutNum === 3;
    const last = (records: LiftRecord[], b = power) => recordLastSessions(b, records, TODAY, undefined, planned);
    expect(last(program)).toBeNull();
    // Its focus session on another day counts, though the program's is later.
    expect(last([record('Deadlift', '2026-10-10', 160, 5, 1, 2), ...program])).toEqual([
      { ...deadlift, weight: 160, lastReps: [5], lastDate: '2026-10-10' },
    ]);
    // An area block counts every set of its lifts, as it always has.
    expect(last(program, block({ area: 'Hamstrings', pool: [deadlift] }))?.[0]).toMatchObject({ weight: 260 });
  });

  it("leaves today's sets for a later day, so a session in progress keeps its plan", () => {
    expect(recordLastSessions(b, session(TODAY, 25, [12, 12, 12]), TODAY)).toBeNull();
    expect(recordLastSessions(b, session(TODAY, 25, [12]), '2026-10-21')?.[0]).toMatchObject({ lastDate: TODAY });
  });

  it('ignores sets done in a complex, so a later complex day is not the session (#1494)', () => {
    const complexDay = session('2026-10-15', 10, [6, 6]).map((r) => ({ ...r, complex: 'Complex 1A' }));
    const [lateral] = recordLastSessions(b, [...session('2026-10-12', 25, [12, 12, 12]), ...complexDay], TODAY) ?? [];
    expect(lateral).toMatchObject({ weight: 25, lastReps: [12, 12, 12], lastDate: '2026-10-12' });
  });

  describe('in a deload week (#2363)', () => {
    const DELOAD_WORKOUT = 13;
    const inDeloadWeek = (r: LiftRecord) => r.workoutNum === DELOAD_WORKOUT;
    const full = session('2026-10-05', 25, [12, 11, 10]);
    // Two sets, both at the top of the range: the halved session that would earn a weight increase.
    const halved = session('2026-10-12', 25, [12, 12]).map((r) => ({ ...r, workoutNum: DELOAD_WORKOUT }));
    const recorded = (deload: 'none' | 'reduce' | 'skip', sets: number) =>
      recordLastSessions(
        block({ deload, pool: [entry('Lateral Raise', { sets })] }),
        [...full, ...halved],
        TODAY,
        inDeloadWeek,
      )?.[0];

    it("keeps the last full session when Reduce cut the week's sets, so the weight holds", () => {
      const lateral = recorded('reduce', 3);
      expect(lateral).toMatchObject({ weight: 25, lastReps: [12, 11, 10], lastDate: '2026-10-05' });
      expect(lateral && prescribe(b, lateral, 3, 2.5, '2026-10-20', 0)).toMatchObject({ weight: 25, progressed: false });
    });

    it('records nothing when the only session was cut', () => {
      const reduces = block({ deload: 'reduce', pool: [entry('Lateral Raise', { sets: 3 })] });
      expect(recordLastSessions(reduces, halved, TODAY, inDeloadWeek)).toBeNull();
    });

    it.each([
      ['No change, which plans the full sets', 'none', 3],
      ['Skip, where the sets were the lifter\'s own', 'skip', 3],
      ['Reduce on a one-set lift, which it leaves alone', 'reduce', 1],
    ] as const)('counts the session under %s', (_label, deload, sets) => {
      expect(recorded(deload, sets)).toMatchObject({ lastReps: [12, 12], lastDate: '2026-10-12' });
    });
  });

  it('ignores sets before the block started and lifts not in the pool', () => {
    expect(recordLastSessions(b, [...session('2026-09-30', 25, [12]), ...session('2026-10-05', 25, [12], 'Squat')], TODAY)).toBeNull();
  });

  it('records a session once, so a weight edited after it stands until the next one', () => {
    const edited = block({ pool: [entry('Lateral Raise', { weight: 30, lastReps: [12, 12, 12], lastDate: '2026-10-12' })] });
    expect(recordLastSessions(edited, session('2026-10-12', 25, [12, 12, 12]), TODAY)).toBeNull();
    expect(recordLastSessions(edited, session('2026-10-15', 30, [11]), TODAY)?.[0]).toMatchObject({ weight: 30, lastReps: [11] });
  });

  it('records a day again once it has more sets than were recorded, unless the weight was edited since (#2439)', () => {
    const partly = entry('Lateral Raise', { weight: 25, lastReps: [12], lastDate: '2026-10-12' });
    const full = session('2026-10-12', 25, [12, 10, 9]);
    expect(recordLastSessions(block({ pool: [partly] }), full, TODAY)?.[0]).toMatchObject({ weight: 25, lastReps: [12, 10, 9] });
    const { lastReps: _dropped, ...edited } = { ...partly, weight: 30 };
    expect(recordLastSessions(block({ pool: [edited] }), full, TODAY)).toBeNull();
  });

  it('takes the lightest set as the weight, with every set in workout and set order', () => {
    const [lateral] =
      recordLastSessions(
        b,
        [
          record('Lateral Raise', '2026-10-12', 27.5, 12, 2, 2),
          record('Lateral Raise', '2026-10-12', 25, 9, 1, 2),
          record('Lateral Raise', '2026-10-12', 30, 8, 1, 1),
        ],
        TODAY,
      ) ?? [];
    expect(lateral).toMatchObject({ weight: 25, lastReps: [8, 9, 12] });
  });

  it('matches a record stored under the catalog id (#1135)', () => {
    const bench = block({ pool: [entry('Bench Press')] });
    expect(recordLastSessions(bench, [record('bench-press', '2026-10-12', 135, 12)], TODAY)?.[0]).toMatchObject({
      lift: 'Bench Press',
      weight: 135,
      lastReps: [12],
    });
  });

  it('caps what it records at the bounds the focus block DTOs accept', () => {
    const many = Array.from({ length: FOCUS_LIMITS.MAX_SETS + 2 }, (_, i) =>
      record('Lateral Raise', '2026-10-12', FOCUS_LIMITS.MAX_WEIGHT + 1, FOCUS_LIMITS.MAX_REPS + 1, i + 1),
    );
    const [lateral] = recordLastSessions(b, many, TODAY) ?? [];
    expect(lateral?.weight).toBe(FOCUS_LIMITS.MAX_WEIGHT);
    expect(lateral?.lastReps).toHaveLength(FOCUS_LIMITS.MAX_SETS);
    expect(lateral?.lastReps?.every((reps) => reps === FOCUS_LIMITS.MAX_REPS)).toBe(true);
  });

  it.each(['manual', 'percent_wave', 'rpe'] as const)('leaves a %s block alone', (progression) => {
    expect(recordLastSessions(block({ progression }), session('2026-10-12', 25, [12]), TODAY)).toBeNull();
  });
});

describe('withoutOwnSession', () => {
  const recorded = entry('Bench Press', { weight: 135, lastReps: [12], lastDate: '2026-10-12' });
  const held = entry('Bench Press', { weight: 135, lastDate: '2026-10-12' });

  it('drops the reps of a session with sets of the workout, however the lift is stored, and keeps its weight', () => {
    expect(withoutOwnSession([recorded], [record('Bench Press', '2026-10-12', 135, 12)])).toEqual([held]);
    expect(withoutOwnSession([recorded], [record('bench-press', '2026-10-12', 135, 12)])).toEqual([held]);
  });

  it("keeps the reps of another day's session, another lift's, and sets done in a complex", () => {
    const inComplex = { ...record('Bench Press', '2026-10-12', 135, 12), complex: 'Complex 1A' };
    const own = [record('Bench Press', '2026-10-13', 135, 12), record('Squat', '2026-10-12', 225, 5), inComplex];
    expect(withoutOwnSession([recorded], own)).toEqual([recorded]);
  });
});

describe('withoutStaleLastReps', () => {
  const recorded = entry('Lateral Raise', { weight: 25, lastReps: [12, 12, 12], lastDate: '2026-10-12' });

  it('drops reps sent back unchanged with an edited weight, keeping lastDate', () => {
    expect(withoutStaleLastReps([recorded], [{ ...recorded, weight: 30 }])).toEqual([
      entry('Lateral Raise', { weight: 30, lastDate: '2026-10-12' }),
    ]);
  });

  it('keeps reps when the weight is unchanged, or the reps were sent with the new weight', () => {
    const sets = { ...recorded, sets: 4 };
    const both = { ...recorded, weight: 30, lastReps: [12, 11, 10] };
    expect(withoutStaleLastReps([recorded], [sets, both])).toEqual([sets, both]);
  });

  it('leaves an entry with no prior reps, or a new lift, alone', () => {
    const fresh = entry('Face Pull', { weight: 30, lastReps: [12] });
    expect(withoutStaleLastReps([entry('Lateral Raise')], [entry('Lateral Raise', { weight: 30 }), fresh])).toEqual([
      entry('Lateral Raise', { weight: 30 }),
      fresh,
    ]);
  });
});
