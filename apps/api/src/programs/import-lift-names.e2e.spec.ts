import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import multipart from '@fastify/multipart';
import type { BarbellComplexResponse, ImportDelta, ImportPreviewResponse } from '@lifting-logbook/types';
import { AppModule } from '../app.module';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';
import { DomainNotFoundFilter } from './not-found.filter';
import { DomainConflictFilter } from './conflict.filter';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';

/**
 * In-memory E2E for lift names in program-spec, complexes and strength-goal imports (#1575): each
 * resolves through the lifter's custom lifts, aliases and the catalog, as the lift-records and
 * training-max imports do. A name none of them knows is listed in the preview's `unknownLifts` for
 * Review to map, and the commit applies Review's choice (`liftNames`) instead of storing the name
 * as written or skipping the complex.
 */
describe('Import lift names for programs, complexes and goals (e2e, in-memory adapters, #1575)', () => {
  let app: NestFastifyApplication;
  let userId = '';
  let nextUser = 0;

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as import.e2e.spec.ts registers it
    await app.register(multipart as any, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    app.useGlobalFilters(new DomainNotFoundFilter(), new DomainConflictFilter());
    app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    userId = `import-lift-names-e2e-${++nextUser}`;
  });

  // A program-spec import needs a custom program, which a UUID is to the in-memory adapter.
  const PROGRAM = '15751575-1575-1575-1575-157515751575';

  const importCsv = (csv: string, query: string, fields: Record<string, string> = {}) => {
    const boundary = '----ImportLiftNamesBoundary';
    const payload = [
      ...Object.entries(fields).flatMap(([name, value]) => [
        `--${boundary}`,
        `Content-Disposition: form-data; name="${name}"`,
        '',
        value,
      ]),
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="upload.csv"',
      'Content-Type: text/csv',
      '',
      csv,
      `--${boundary}--`,
    ].join('\r\n');
    return app.getHttpAdapter().getInstance().inject({
      method: 'POST',
      url: `/programs/${PROGRAM}/import${query}`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: `Bearer ${userId}` },
      payload,
    });
  };
  const preview = async (csv: string, destination: string) => {
    const res = await importCsv(csv, `?mode=preview&destination=${destination}`);
    expect(res.statusCode).toBe(200);
    return res.json<ImportPreviewResponse>();
  };
  const commit = (csv: string, destination: string, fields: Record<string, string> = {}) =>
    importCsv(csv, `?mode=commit&destination=${destination}`, fields);
  const repos = () => app.get<IRepositoryFactory>(REPOSITORY_FACTORY).forUser({ id: userId });
  const complexes = async () =>
    (
      await app.getHttpAdapter().getInstance().inject({
        method: 'GET',
        url: '/lifts/complexes',
        headers: { authorization: `Bearer ${userId}` },
      })
    ).json<BarbellComplexResponse[]>();

  // Not `Incline Bench P.`: that is a catalog alias now (#1570), so it isn't unknown.
  const UNKNOWN = 'Incl. Bench P.';

  const SPEC_HEADER = 'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation';
  const specCsv = (...lifts: string[]) =>
    [SPEC_HEADER, ...lifts.map((lift, i) => `1,0,${lift},5,${i + 1},3,8,FALSE,.6,0.05,`)].join('\n');
  const storedSpecLifts = async () =>
    (await (await repos()).liftingProgramSpec.getProgramSpec(PROGRAM)).map((r) => r.lift);

  const complexCsv = (...rows: [string, string][]) =>
    ['Complex,Component,Lift,Reps', ...rows.map(([complex, lift], i) => `${complex},${i + 1},${lift},3`)].join('\n');

  const goalsCsv = (...lifts: string[]) =>
    [
      'Weight,175,,,',
      'Start Date,10/24/2022,,,',
      "Today's Date,6/9/2026,,,",
      'Lift,Current TM,Intermediate,Advanced,Elite',
      ...lifts.map((lift) => `${lift},200,225,280,340`),
    ].join('\n');

  const keyOfRow = (deltas: ImportDelta[], rowIndex: number) => deltas.find((d) => d.rowIndex === rowIndex)?.key;

  describe('program specs', () => {
    it('stores a row named by an alias as the lift it resolves to, and a catalog spelling as written', async () => {
      await (await repos()).liftAlias.save([{ name: UNKNOWN, liftId: 'incline-bench-press' }]);
      const csv = specCsv(UNKNOWN, 'Incline Bench P.', 'Squat');

      expect((await preview(csv, 'program-spec')).preview?.unknownLifts).toBeUndefined();
      const res = await commit(csv, 'program-spec');

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 3 });
      // The alias stores as its catalog lift's display name, which a plan shows. Names import
      // already knew are kept as written, as before #1575.
      expect(await storedSpecLifts()).toEqual(['Incline Bench Press', 'Incline Bench P.', 'Squat']);
    });

    it('lists an unknown name in the preview, refuses it at commit, and stores the lift Review picked', async () => {
      const csv = specCsv(UNKNOWN, 'Squat', 'Sqaut');

      const body = await preview(csv, 'program-spec');
      const deltas = body.preview?.deltas ?? [];
      expect(body.preview?.unknownLifts).toEqual([
        { spelling: UNKNOWN, keys: [keyOfRow(deltas, 1)] },
        { spelling: 'Sqaut', keys: [keyOfRow(deltas, 3)] },
      ]);

      const refused = await commit(csv, 'program-spec');
      expect(refused.statusCode).toBe(400);
      expect(refused.json().errors).toEqual([
        expect.objectContaining({ row: 1, code: 'UNRECOGNIZED_LIFT', field: 'lift' }),
        expect.objectContaining({ row: 3, code: 'UNRECOGNIZED_LIFT', field: 'lift' }),
      ]);
      expect(await storedSpecLifts()).toEqual([]);

      const liftNames = JSON.stringify({ [UNKNOWN]: 'Incline Bench Press', Sqaut: 'Squat' });
      const dryRun = await importCsv(csv, '?mode=dry-run&destination=program-spec', { liftNames });
      expect(dryRun.statusCode).toBe(200);
      expect(dryRun.json()).toMatchObject({ created: 3 });
      const res = await commit(csv, 'program-spec', { liftNames });
      expect(res.statusCode).toBe(200);
      // A mapped lift stores as an alias of it would on the next import: by its display name.
      expect(await storedSpecLifts()).toEqual(['Incline Bench Press', 'Squat', 'Back Squat']);
    });

    it('commits a file whose unknown name is only on excluded rows', async () => {
      const res = await commit(specCsv('Squat', UNKNOWN), 'program-spec', { excludeKeys: JSON.stringify(['__row_2']) });

      expect(res.statusCode).toBe(200);
      expect(await storedSpecLifts()).toEqual(['Squat']);
    });

    it('needs nothing mapped on a second import once Review remembered the spelling', async () => {
      const csv = specCsv(UNKNOWN, 'Sqaut');
      const fields = {
        liftNames: JSON.stringify({ [UNKNOWN]: 'Incline Bench Press', Sqaut: 'Squat' }),
        rememberLifts: JSON.stringify({ [UNKNOWN]: 'Incline Bench Press', Sqaut: 'Squat' }),
      };
      expect((await commit(csv, 'program-spec', fields)).statusCode).toBe(200);

      expect((await preview(csv, 'program-spec')).preview?.unknownLifts).toBeUndefined();
      const again = await commit(csv, 'program-spec');
      expect(again.statusCode).toBe(200);
      // The same rows, so nothing new: the alias stores what Review's choice stored.
      expect(again.json()).toMatchObject({ created: 0 });
      expect(await storedSpecLifts()).toEqual(['Incline Bench Press', 'Back Squat']);
    });

    // Before #1575 a program row stored an unknown name as written. Resolving it now would add a
    // second row beside the stored one, since the spec's natural key includes the lift.
    it('keeps a spelling the program already stores as written, so a re-import updates its row', async () => {
      expect((await commit(specCsv('Squat'), 'program-spec')).statusCode).toBe(200);
      const spec = await (await repos()).liftingProgramSpec.getProgramSpec(PROGRAM);
      await (await repos()).liftingProgramSpec.saveProgramSpec(PROGRAM, [{ ...spec[0]!, lift: UNKNOWN }]);
      await (await repos()).liftAlias.save([{ name: UNKNOWN, liftId: 'incline-bench-press' }]);
      const csv = specCsv(UNKNOWN);

      expect((await preview(csv, 'program-spec')).preview?.unknownLifts).toBeUndefined();
      const res = await commit(csv, 'program-spec', { liftNames: JSON.stringify({ [UNKNOWN]: 'Bench Press' }) });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 0 });
      expect(await storedSpecLifts()).toEqual(['Squat', UNKNOWN]);
    });

    // The spec stores `Squat`, whose catalog name is Back Squat. Storing the mapped or aliased row as
    // Back Squat would add a second squat to the slot rather than update the stored row.
    it('stores a row mapped or aliased onto a lift the spec plans as the spec spells it', async () => {
      expect((await commit(specCsv('Squat'), 'program-spec')).statusCode).toBe(200);

      const mapped = await commit(specCsv(UNKNOWN), 'program-spec', { liftNames: JSON.stringify({ [UNKNOWN]: 'Back Squat' }) });
      expect(mapped.statusCode).toBe(200);
      expect(mapped.json()).toMatchObject({ created: 0 });
      expect(await storedSpecLifts()).toEqual(['Squat']);

      await (await repos()).liftAlias.save([{ name: 'Sqt', liftId: 'back-squat' }]);
      const aliased = await commit(specCsv('Sqt'), 'program-spec');
      expect(aliased.statusCode).toBe(200);
      expect(aliased.json()).toMatchObject({ created: 0 });
      expect(await storedSpecLifts()).toEqual(['Squat']);
    });

    it('refuses a Review choice that names no lift, such as a custom lift deleted since Preview', async () => {
      for (const lift of ['Gone Custom Lift', 'complex:Bogus']) {
        const res = await commit(specCsv('Squat', UNKNOWN), 'program-spec', { liftNames: JSON.stringify({ [UNKNOWN]: lift }) });

        expect(res.statusCode).toBe(400);
        expect(res.json().errors).toEqual([expect.objectContaining({ row: 2, code: 'UNRECOGNIZED_LIFT', field: 'lift' })]);
      }
      expect(await storedSpecLifts()).toEqual([]);
    });

    it('answers a file with no Lift column with a 400, not a 500', async () => {
      const csv = ['Week,Offset,Increment,Order,Sets,Reps', '1,0,5,1,3,8'].join('\n');

      for (const mode of ['commit', 'dry-run']) {
        const res = await importCsv(csv, `?mode=${mode}&destination=program-spec`, {
          liftNames: JSON.stringify({ [UNKNOWN]: 'Squat' }),
        });
        expect(res.statusCode).toBe(400);
        expect(res.json().errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'LIFT_EMPTY' })]));
      }
    });
  });

  describe('complexes', () => {
    const CSV = complexCsv(['Pressing Pair', 'Squat'], ['Pressing Pair', UNKNOWN]);

    it('lists a component the account lacks for Review instead of only skipping, and imports it once mapped', async () => {
      const body = await preview(CSV, 'complexes');
      expect(body.preview?.unknownLifts).toEqual([{ spelling: UNKNOWN, keys: ['Pressing Pair'] }]);
      expect(body.preview?.deltas).toEqual([
        expect.objectContaining({ key: 'Pressing Pair', kind: 'skip', message: expect.stringContaining('Pick the lift it is') }),
      ]);

      const res = await commit(CSV, 'complexes', { liftNames: JSON.stringify({ [UNKNOWN]: 'Incline Bench Press' }) });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 1, skipped: 0 });
      expect(await complexes()).toEqual([
        expect.objectContaining({
          name: 'Pressing Pair',
          components: [
            expect.objectContaining({ lift: 'Squat', reps: 3 }),
            expect.objectContaining({ lift: 'Incline Bench Press', reps: 3 }),
          ],
        }),
      ]);
    });

    it('needs nothing mapped on a second import once Review remembered the spelling', async () => {
      const csv = complexCsv(['Pull Pair', 'Dedlift'], ['Pull Pair', UNKNOWN]);
      const mapping = JSON.stringify({ Dedlift: 'Deadlift', [UNKNOWN]: 'Incline Bench Press' });
      expect((await commit(csv, 'complexes', { liftNames: mapping, rememberLifts: mapping })).json()).toMatchObject({
        created: 1,
      });

      const body = await preview(csv, 'complexes');
      expect(body.preview?.unknownLifts).toBeUndefined();
      // The same lifts as stored, so the complex is already imported and says nothing.
      expect(body.preview?.deltas).toEqual([expect.objectContaining({ key: 'Pull Pair', kind: 'skip' })]);
      expect(body.preview?.deltas[0]?.message).toBeUndefined();
      // A catalog lift is stored by its name, as the complexes editor and a file naming it store it,
      // not as the id import resolves `Deadlift` to.
      expect((await complexes())[0]?.components.map((c) => c.lift)).toEqual(['Deadlift', 'Incline Bench Press']);
    });

    it("doesn't list the lifts of a complex skipped for another reason", async () => {
      expect((await commit(complexCsv(['Pressing Pair', 'Squat'], ['Pressing Pair', 'Bench Press']), 'complexes')).statusCode).toBe(
        200,
      );

      // The account already has a complex of this name, so mapping its lift wouldn't import it.
      const body = await preview(CSV, 'complexes');
      expect(body.preview?.unknownLifts).toBeUndefined();
      expect(body.preview?.deltas).toEqual([
        expect.objectContaining({ key: 'Pressing Pair', kind: 'skip', message: expect.stringContaining('already have') }),
      ]);
    });

    it('maps a component written like a complex, as Review lists it', async () => {
      const csv = complexCsv(['Odd Pair', 'Squat'], ['Odd Pair', 'complex:Bear']);
      expect((await preview(csv, 'complexes')).preview?.unknownLifts).toEqual([{ spelling: 'complex:Bear', keys: ['Odd Pair'] }]);

      const res = await commit(csv, 'complexes', { liftNames: JSON.stringify({ 'complex:Bear': 'Bench Press' }) });

      expect(res.json()).toMatchObject({ created: 1 });
      expect((await complexes())[0]?.components.map((c) => c.lift)).toEqual(['Squat', 'Bench Press']);
    });

    it('refuses a Review choice that names no lift rather than skipping the complex', async () => {
      const res = await commit(CSV, 'complexes', { liftNames: JSON.stringify({ [UNKNOWN]: 'Gone Custom Lift' }) });

      expect(res.statusCode).toBe(400);
      expect(res.json().errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'UNRECOGNIZED_LIFT' })]));
      expect(await complexes()).toEqual([]);
    });
  });

  describe('strength goals', () => {
    it('lists an unknown name in the preview, refuses it at commit, and stores the goal under the lift Review picked', async () => {
      const csv = goalsCsv('Squat', UNKNOWN);

      const body = await preview(csv, 'strength-goals');
      expect(body.preview?.unknownLifts).toEqual([{ spelling: UNKNOWN, keys: [keyOfRow(body.preview?.deltas ?? [], 2)] }]);

      const refused = await commit(csv, 'strength-goals');
      expect(refused.statusCode).toBe(400);
      expect(refused.json().errors).toEqual([expect.objectContaining({ row: 2, code: 'UNRECOGNIZED_LIFT' })]);

      const res = await commit(csv, 'strength-goals', { liftNames: JSON.stringify({ [UNKNOWN]: 'Incline Bench Press' }) });
      expect(res.statusCode).toBe(200);
      const goals = await (await repos()).strengthGoal.getGoals(PROGRAM);
      expect(goals.map((g) => g.lift).sort()).toEqual(['Incline Bench Press', 'back-squat']);
    });

    it('resolves a remembered spelling on the next import', async () => {
      await (await repos()).liftAlias.save([{ name: UNKNOWN, liftId: 'incline-bench-press' }]);

      expect((await preview(goalsCsv(UNKNOWN), 'strength-goals')).preview?.unknownLifts).toBeUndefined();
      expect((await commit(goalsCsv(UNKNOWN), 'strength-goals')).statusCode).toBe(200);
      expect((await (await repos()).strengthGoal.getGoals(PROGRAM)).map((g) => g.lift)).toEqual(['Incline Bench Press']);
    });

    // Before #1575 a goal stored a name no lift has as written, so an exported goals file can hold
    // one. Its re-import updates that goal rather than asking for a lift and adding a second goal.
    it('keeps a lift the program already has a goal for as written, so a re-import updates it', async () => {
      expect((await commit(goalsCsv('Squat'), 'strength-goals')).statusCode).toBe(200);
      const [goal] = await (await repos()).strengthGoal.getGoals(PROGRAM);
      await (await repos()).strengthGoal.deleteGoal(PROGRAM, goal!.lift);
      await (await repos()).strengthGoal.upsertGoal(PROGRAM, { ...goal!, lift: UNKNOWN });

      expect((await preview(goalsCsv(UNKNOWN), 'strength-goals')).preview?.unknownLifts).toBeUndefined();
      const res = await commit(goalsCsv(UNKNOWN), 'strength-goals');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 0 });
      expect((await (await repos()).strengthGoal.getGoals(PROGRAM)).map((g) => g.lift)).toEqual([UNKNOWN]);
    });

    // Goals keep one per lift, so the commit would drop one goal, or store two under two spellings.
    it('refuses a goal mapped onto a lift another row of the file sets a goal for', async () => {
      for (const lift of ['Squat', 'Back Squat']) {
        const res = await commit(goalsCsv('Squat', UNKNOWN), 'strength-goals', { liftNames: JSON.stringify({ [UNKNOWN]: lift }) });

        expect(res.statusCode).toBe(400);
        expect(res.json().errors).toEqual([expect.objectContaining({ row: 2, code: 'GOAL_LIFT_DUPLICATE', field: 'lift' })]);
      }
      expect(await (await repos()).strengthGoal.getGoals(PROGRAM)).toEqual([]);

      // Excluding the other row leaves the mapped goal alone on its lift.
      const res = await commit(goalsCsv('Squat', UNKNOWN), 'strength-goals', {
        liftNames: JSON.stringify({ [UNKNOWN]: 'Back Squat' }),
        excludeKeys: JSON.stringify(['__row_1']),
      });
      expect(res.statusCode).toBe(200);
    });

    it('refuses a goal naming a complex, which is no lift a goal can have', async () => {
      const res = await commit(goalsCsv('complex:Bear'), 'strength-goals');

      expect(res.statusCode).toBe(400);
      expect(res.json().errors).toEqual([expect.objectContaining({ row: 1, code: 'UNRECOGNIZED_LIFT' })]);
      expect((await commit(goalsCsv(UNKNOWN), 'strength-goals', { liftNames: JSON.stringify({ [UNKNOWN]: 'complex:Bear' }) })).statusCode).toBe(
        400,
      );
    });
  });

  // `liftNames` is a seventh form field, so the field cap (#1146) rose to seven.
  it('accepts a commit carrying seven form fields', async () => {
    const res = await commit(specCsv('Squat', UNKNOWN), 'program-spec', {
      excludeKeys: JSON.stringify([]),
      liftOverrides: JSON.stringify({}),
      liftNames: JSON.stringify({ [UNKNOWN]: 'Incline Bench Press' }),
      rememberLifts: JSON.stringify({ [UNKNOWN]: 'Incline Bench Press' }),
      today: '2026-12-03',
      notes: '1',
      extra: 'x',
    });

    expect(res.statusCode).toBe(200);
  });

  it('rejects a liftNames field that is not an object of names to lifts', async () => {
    const res = await commit(specCsv('Squat'), 'program-spec', { liftNames: JSON.stringify(['Squat']) });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('`liftNames` must be a JSON object');
  });
});
