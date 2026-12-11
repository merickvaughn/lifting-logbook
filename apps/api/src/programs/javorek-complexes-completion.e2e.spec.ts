import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { BarbellComplexResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import {
  completeProgram,
  plannedWorkSets,
  programClient,
  slotsOf,
  startBuiltInProgram,
  WHOLE_PROGRAM_TIMEOUT_MS,
} from '../testing/program-completion';

/**
 * The built-in Javorek Barbell Complexes program completed through the API (#1818): a new lifter
 * switches to it without defining a complex, reads each day's built-in complex with its lifts and
 * planned weights, logs every round, and starts the next macrocycle with every max where it was,
 * since complex sets move none. In-memory adapters only, like the other completion specs: nothing
 * here depends on storage, which barbell-complex.db.e2e.spec.ts covers.
 */
describe('Completing Javorek Barbell Complexes (e2e, in-memory adapters, #1818)', () => {
  const PROGRAM = 'javorek-complexes';
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  // Upright Row is the weakest, so both complexes plan from 80.
  const MAXES = {
    'Upright Row': 80,
    'High-pull Snatch': 120,
    'Push Press': 150,
    'Good Morning': 135,
    'Barbell Row': 185,
  };

  /** The built-in complexes, by id, as GET /lifts/complexes lists them for `user`. */
  const builtIns = async (user: string): Promise<Map<string, BarbellComplexResponse>> => {
    const res = await programClient(app, user, PROGRAM).inject('GET', '/lifts/complexes');
    expect(res.statusCode).toBe(200);
    const listed = res.json() as BarbellComplexResponse[];
    // A new lifter has none of their own: every complex listed is built in.
    expect(listed.every((c) => c.builtIn === true)).toBe(true);
    return new Map(listed.map((c) => [c.id, c]));
  };

  it("plans a new lifter's first day as Complex 1, with its five lifts, climbing to the top round", async () => {
    const USER = 'javorek-first-day';
    const client = await startBuiltInProgram(app, USER, PROGRAM, MAXES);
    const complexes = await builtIns(USER);
    const spec = await client.spec();

    const monday = await client.workout(1);
    expect(monday.lifts.map((l) => l.lift)).toEqual(['complex:javorek-1']);
    expect(complexes.get('javorek-1')).toMatchObject({
      name: 'Javorek Complex 1',
      trainingMax: null,
      components: [
        { lift: 'Upright Row', reps: 6 },
        { lift: 'High-pull Snatch', reps: 6 },
        { lift: 'Push Press', reps: 6 },
        { lift: 'Good Morning', reps: 6 },
        { lift: 'Barbell Row', reps: 6 },
      ],
    });
    // Two rounds in week 1, the heavier last: 90% and 100% of 60% of the weakest max, 80,
    // rounded to the bar's 5 lb.
    const [{ row }] = slotsOf(spec, monday);
    if (!row) throw new Error('workout 1 has no spec row for its complex slot');
    expect(plannedWorkSets(row, 80).map((s) => s.weight)).toEqual([45, 50]);

    const wednesday = await client.workout(2);
    expect(wednesday.lifts.map((l) => l.lift)).toEqual(['complex:javorek-2']);
    expect(complexes.get('javorek-2')?.components.map((c) => c.reps)).toEqual([3, 3, 3, 3, 3]);
  });

  it(
    'completes all 4 weeks, every round logged as the complex, and moves no max',
    async () => {
      const USER = 'javorek-complete';
      const client = await startBuiltInProgram(app, USER, PROGRAM, MAXES);
      const complexes = await builtIns(USER);

      const result = await completeProgram(
        client,
        MAXES,
        12,
        (spec, read) => {
          for (const { lift, row } of slotsOf(spec, read)) {
            const complex = complexes.get(lift.lift.slice('complex:'.length));
            expect(lift.planned).toBe(false);
            // Every round's five lifts, each tagged with the complex and its round.
            expect(lift.sets).toHaveLength(row.sets * (complex?.components.length ?? 0));
            for (const set of lift.sets) {
              expect(set.complex).toBe(complex?.name);
              expect(set.complexRound).toBeGreaterThanOrEqual(1);
            }
          }
        },
        { complexes },
      );

      // Rounds build 2, 3, 4, 4 over the weeks.
      expect(result.spec.filter((r) => r.offset === 0).map((r) => r.sets)).toEqual([2, 3, 4, 4]);
      expect(result.macrocycleNum).toBe(2);
      expect(result.maxes).toEqual(MAXES);
    },
    WHOLE_PROGRAM_TIMEOUT_MS,
  );
});
