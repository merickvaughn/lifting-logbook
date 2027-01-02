import 'reflect-metadata';
import {
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import type { GoogleSheetWorkbookResponse, ImportKind, ImportPreviewResponse } from '@lifting-logbook/types';
import { liftIdFor } from '@lifting-logbook/core';
import { buildXlsx, dateSerial, zipFixture } from '../adapters/google-sheets/xlsx.fixture';
import { MAX_XLSX_PART_BYTES } from '../adapters/google-sheets/xlsx-to-tables';
import { RLS_SKIP_TX } from '../adapters/prisma/rls-context';
import { ImportController } from './import.controller';
import { suggestedKindFor } from './import-use-cases/google-sheet-workbook';
import { MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ROWS } from './import-file.util';
import { findResponseMismatch, liftRecordsResponseSchema } from '@lifting-logbook/types/response-schemas';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
// By path, not package name: apps/api does not depend on the client, and the
// package resolves to a dist/ this suite should not need built.
import { createApiClient } from '../../../../packages/api-client/src/index';
import { createTestApp } from '../testing/create-test-app';
import { createCustomProgram } from '../testing/custom-program';

/**
 * In-memory E2E for the unified Smart Import endpoint (#477):
 * preview + commit for each of the four destinations, idempotency, the
 * program-spec custom-program guard, and the low-confidence path.
 */
describe('Smart Import HTTP (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  // A user per test: duplicates are counted across every program of a user (#1199), so tests that
  // import the same rows into different programs would otherwise skip each other's.
  let userId = 'dev-token';
  let AUTH = { authorization: `Bearer ${userId}` };
  let nextUser = 0;
  // A program-spec import needs a custom program: each test's lifter gets one (#1761).
  let UUID_PROGRAM = '';
  beforeEach(async () => {
    userId = `import-e2e-${++nextUser}`;
    AUTH = { authorization: `Bearer ${userId}` };
    UUID_PROGRAM = await createCustomProgram(app, userId);
  });

  const importCsv = (
    program: string,
    csv: string,
    query = '',
    fields: Record<string, string> | Array<[string, string]> = {},
    order: 'fields-first' | 'file-first' = 'fields-first',
  ) => {
    const boundary = '----SmartImportBoundary';
    const filePart = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="upload.csv"',
      'Content-Type: text/csv',
      '',
      csv,
    ];
    const fieldParts = (Array.isArray(fields) ? fields : Object.entries(fields)).flatMap(([name, value]) => [
      `--${boundary}`,
      `Content-Disposition: form-data; name="${name}"`,
      '',
      value,
    ]);
    const payload = [
      ...(order === 'fields-first' ? [...fieldParts, ...filePart] : [...filePart, ...fieldParts]),
      `--${boundary}--`,
    ].join('\r\n');
    return app.getHttpAdapter().getInstance().inject({
      method: 'POST',
      url: `/programs/${encodeURIComponent(program)}/import${query}`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, ...AUTH },
      payload,
    });
  };

  const LIFT_CSV = [
    'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
    '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,',
  ].join('\n');

  // Two rows sharing every field except date — the exact shape of issue #884's
  // real-world collisions (e.g. a macrocycle-numbering reset reusing macrocycle/workout/set
  // combos years apart). Both must be created; neither may silently collapse.
  const LIFT_CSV_SAME_KEY_DIFFERENT_DATE = [
    'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
    '5-3-1,1,1,2025-12-16,Bench P.,1,175,7,',
    '5-3-1,1,1,2024-01-12,Bench P.,1,202.5,8,',
  ].join('\n');

  const TM_CSV = ['Date Updated,Lift,Weight', '12/29/2025,Bench P.,182.5'].join('\n');

  const GOALS_CSV = [
    'Weight,175,,,',
    'Start Date,10/24/2022,,,',
    "Today's Date,6/9/2026,,,",
    'Lift,Current TM,Intermediate,Advanced,Elite',
    'Squat,250,280,350,420',
    'Bench P.,185,210,262.5,315',
    'Chin-up,252.5,210,262.5,315',
    'Deadlift,287.5,350,437.5,525',
    'OH Press,110,131.25,175,218.75',
  ].join('\n');

  const SPEC_CSV = [
    'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation',
    '1,0,Bench P.,2.5,1,3,8,TRUE,.6,0.05,Band Flye',
  ].join('\n');

  describe('rows imported under a spelling the program does not use (#1118)', () => {
    let BENCH_PROGRAM = '';
    beforeEach(() => {
      BENCH_PROGRAM = UUID_PROGRAM;
    });
    const inject = (method: 'GET' | 'POST', path: string) =>
      app.getHttpAdapter().getInstance().inject({ method, url: `/programs/${BENCH_PROGRAM}${path}`, headers: AUTH });

    it('joins the program’s lift in the workout, and recalculating maxes succeeds', async () => {
      const spec = [
        'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation',
        '1,0,Bench Press,2.5,1,3,8,TRUE,.6,0.05,Band Flye',
      ].join('\n');
      expect((await importCsv(BENCH_PROGRAM, spec, '?mode=commit&destination=program-spec')).statusCode).toBe(200);
      const tm = ['Date Updated,Lift,Weight', '12/29/2025,Bench P.,200'].join('\n');
      expect((await importCsv(BENCH_PROGRAM, tm, '?mode=commit&destination=training-maxes')).statusCode).toBe(200);
      const init = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/${BENCH_PROGRAM}/macrocycles/initialize`,
        headers: { ...AUTH, 'content-type': 'application/json' },
        payload: JSON.stringify({ macrocycleDate: '2026-01-05' }),
      });
      expect(init.statusCode).toBe(201);
      // Every set of the row's three meets its 8 reps, so Bench Press moves whichever type its
      // blank row resolves to: the catalog's linear, since #1211.
      const records = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        `${BENCH_PROGRAM},1,1,2026-01-05,Bench P.,1,200,8,`,
        `${BENCH_PROGRAM},1,1,2026-01-05,Bench P.,2,200,8,`,
        `${BENCH_PROGRAM},1,1,2026-01-05,Bench P.,3,200,8,`,
      ].join('\n');
      expect((await importCsv(BENCH_PROGRAM, records, '?mode=commit&destination=lift-records')).statusCode).toBe(200);

      // Stored by id, which this fix leaves alone: readers compare through liftIdFor.
      const maxes = (await inject('GET', '/training-maxes')).json();
      expect(maxes).toEqual([expect.objectContaining({ lift: 'bench-press', weight: 200 })]);

      const workout = (await inject('GET', '/workouts/1')).json();
      expect(workout.lifts).toEqual([
        expect.objectContaining({
          lift: 'Bench Press',
          planned: false,
          sets: [1, 2, 3].map((setNum) => expect.objectContaining({ setNum, weight: 200 })),
        }),
      ]);

      const recalc = await inject('POST', '/training-maxes/recalculate');
      expect(recalc.statusCode).toBe(200);
      expect(recalc.json().maxes).toEqual([expect.objectContaining({ lift: 'bench-press', weight: 202.5 })]);
    });
  });

  // #2845: an RPT sheet's cable rows are Cable Lateral Raise, its plain rows Lateral Raise.
  describe('cable and plain lateral raise rows (#2845)', () => {
    it('stores Cable Lat Raise and C. Lat Raise as cable-lateral-raise, Lat Raise as lateral-raise', async () => {
      const records = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-05,Cable Lat Raise,1,15,12,',
        '5-3-1,1,1,2026-01-05,C. Lat Raise,2,12.5,12,',
        '5-3-1,1,2,2026-01-07,Lat Raise,1,20,10,',
      ].join('\n');
      const res = await importCsv('5-3-1', records, '?mode=commit&destination=lift-records');
      expect(res.statusCode).toBe(200);
      const stored = (
        await app.getHttpAdapter().getInstance().inject({ method: 'GET', url: '/programs/5-3-1/lift-records', headers: AUTH })
      ).json() as { lift: string; setNum: number; date: string }[];
      expect(stored.map(({ lift, setNum }) => [lift, setNum]).sort()).toEqual([
        ['cable-lateral-raise', 1],
        ['cable-lateral-raise', 2],
        ['lateral-raise', 1],
      ]);
    });
  });

  describe('history imported for a lift the program does not plan (#1150)', () => {
    let PROGRAM = '';
    beforeEach(() => {
      PROGRAM = UUID_PROGRAM;
    });
    const inject = (method: 'GET' | 'POST', path: string) =>
      app.getHttpAdapter().getInstance().inject({ method, url: `/programs/${PROGRAM}${path}`, headers: AUTH });

    it('recalculates maxes with 200, progressing the planned lift and reporting the other', async () => {
      const spec = [
        'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation',
        '1,0,Bench Press,2.5,1,3,8,TRUE,.6,0.05,Band Flye',
      ].join('\n');
      expect((await importCsv(PROGRAM, spec, '?mode=commit&destination=program-spec')).statusCode).toBe(200);
      const tm = ['Date Updated,Lift,Weight', '12/29/2025,Bench Press,200'].join('\n');
      expect((await importCsv(PROGRAM, tm, '?mode=commit&destination=training-maxes')).statusCode).toBe(200);
      const init = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/${PROGRAM}/macrocycles/initialize`,
        headers: { ...AUTH, 'content-type': 'application/json' },
        payload: JSON.stringify({ macrocycleDate: '2026-01-05' }),
      });
      expect(init.statusCode).toBe(201);
      // Deadlift is a catalog lift, but this program has no spec row or training max for it.
      // Bench Press logs all three of its row's sets, so it moves under the catalog's linear,
      // which its blank row resolves to since #1211.
      const records = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        `${PROGRAM},1,1,2026-01-05,Bench Press,1,200,8,`,
        `${PROGRAM},1,1,2026-01-05,Bench Press,2,200,8,`,
        `${PROGRAM},1,1,2026-01-05,Bench Press,3,200,8,`,
        `${PROGRAM},1,1,2026-01-05,Deadlift,1,185,5,`,
        `${PROGRAM},1,1,2026-01-05,Deadlift,2,185,5,`,
      ].join('\n');
      expect((await importCsv(PROGRAM, records, '?mode=commit&destination=lift-records')).statusCode).toBe(200);

      const recalc = await inject('POST', '/training-maxes/recalculate');
      expect(recalc.statusCode).toBe(200);
      expect(recalc.json()).toEqual({
        maxes: [expect.objectContaining({ lift: 'bench-press', weight: 202.5 })],
        flagged: [],
        skipped: [{ lift: expect.stringMatching(/^deadlift$/i), reason: 'no-training-max' }],
      });
    });
  });

  describe('preview (mode=preview) classifies and writes nothing', () => {
    it('routes a lift-history file to lift-records with a create preview', async () => {
      const res = await importCsv('import-lr-prev', LIFT_CSV, '?mode=preview');
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.classification.type).toBe('lift-records');
      expect(body.destination).toBe('lift-records');
      expect(body.preview.creates).toBe(1);
    });

    it('counts skipped rows whose weight differs from the stored set, and none for an unchanged file (#1223)', async () => {
      await importCsv('import-lr-changed', LIFT_CSV, '?mode=commit&destination=lift-records');
      const corrected = LIFT_CSV.replace(',180,', ',185,');
      expect(corrected).not.toBe(LIFT_CSV);
      const changed = (await importCsv('import-lr-changed', corrected, '?mode=preview')).json();
      expect(changed.preview).toMatchObject({ creates: 0, skips: 1, changed: 1 });
      // The web Preview reads the dry run, which follows excludes: leaving out the changed row
      // leaves nothing that differs.
      const withNewRow = `${corrected}\n5-3-1,1,1,2026-01-02,Bench P.,1,180,5,`;
      const dryRun = (await importCsv('import-lr-changed', withNewRow, '?mode=dry-run&destination=lift-records')).json();
      expect(dryRun).toMatchObject({ created: 1, skipped: 1, changed: 1 });
      const excluded = (
        await importCsv('import-lr-changed', withNewRow, '?mode=dry-run&destination=lift-records', {
          excludeKeys: JSON.stringify(['__row_1']),
        })
      ).json();
      expect(excluded).toMatchObject({ created: 1, skipped: 0, changed: 0 });
      const commit = (await importCsv('import-lr-changed', corrected, '?mode=commit&destination=lift-records')).json();
      expect(commit).toMatchObject({ created: 0, skipped: 1, changed: 1 });
      const same = (await importCsv('import-lr-changed', LIFT_CSV, '?mode=preview')).json();
      expect(same.preview).toMatchObject({ skips: 1, changed: 0 });
    });

    // Regression guard (#911 review, fourth pass): a CSV whose exercise
    // column is named something other than "Lift" (the case the MAP_COLUMNS
    // step exists to let a user fix) leaves r.lift undefined on every row —
    // distinct from a present-but-blank cell (''). A bare cast + .trim() (the
    // third review pass's own trim-for-parity fix) threw a TypeError on that
    // undefined instead of falling through to the ambiguous bucket, turning
    // this recoverable case into a 500 with no way to reach MAP_COLUMNS at all.
    it('previews a lift-records file whose exercise column is not named "Lift" without a 500, flagging every row ambiguous', async () => {
      const nonStandardCsv = [
        'Program,Cycle #,Workout #,Date,Exercise,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,',
      ].join('\n');
      const res = await importCsv(
        'import-lr-nocol',
        nonStandardCsv,
        '?mode=preview&destination=lift-records',
      );
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.errors).toEqual([]);
      expect(body.preview.deltas).toHaveLength(1);
      expect(body.preview.deltas[0]).toMatchObject({ status: 'ambiguous' });
      // #1114: the commit rejects this row until it's resolved, so it isn't a create.
      expect(body.preview).toMatchObject({ creates: 0, unresolved: 1 });
    });

    it('routes a training-maxes file to training-maxes', async () => {
      const body = (await importCsv('import-tm-prev', TM_CSV, '?mode=preview')).json();
      expect(body.destination).toBe('training-maxes');
      expect(body.preview.creates).toBe(1);
    });

    it('routes a tier-ladder strength-goals file to strength-goals', async () => {
      const body = (await importCsv('import-sg-prev', GOALS_CSV, '?mode=preview')).json();
      expect(body.destination).toBe('strength-goals');
      expect(body.preview.creates).toBe(5);
    });

    it('routes a program-spec file to program-spec', async () => {
      const body = (await importCsv(UUID_PROGRAM, SPEC_CSV, '?mode=preview')).json();
      expect(body.destination).toBe('program-spec');
      expect(body.preview.creates).toBe(1);
    });

    it('returns a null destination and preview for an ambiguous file', async () => {
      const body = (
        await importCsv('import-amb', 'Foo,Bar\n1,2\n3,4', '?mode=preview')
      ).json();
      expect(body.classification.type).toBeNull();
      expect(body.destination).toBeNull();
      expect(body.preview).toBeNull();
    });
  });

  // #973: an older program export carries 'compound' in Activation, which names no movement.
  describe('the Activation column of an older export (#973)', () => {
    it('stores compound and isolation as no activation, and keeps a movement name', async () => {
      const spec = [
        'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation',
        '1,0,Bench Press,2.5,1,3,8,TRUE,.6,0.05,compound',
        '1,0,Leg Curl,5,2,3,10,FALSE,.6,0,isolation',
        '1,0,Squat,5,3,3,5,FALSE,.6,0,Glute Bridge',
      ].join('\n');
      expect((await importCsv(UUID_PROGRAM, spec, '?mode=commit&destination=program-spec')).statusCode).toBe(200);
      const res = await app.getHttpAdapter().getInstance().inject({ method: 'GET', url: `/programs/${UUID_PROGRAM}/spec`, headers: AUTH });
      expect(res.statusCode).toBe(200);
      const rows = res.json() as Array<{ lift: string; activation: string }>;
      expect(rows.map((r) => [r.lift, r.activation])).toEqual([
        ['Bench Press', ''],
        ['Leg Curl', ''],
        ['Squat', 'Glute Bridge'],
      ]);
    });
  });

  // The commit stores Complex and Round from any file (#1494), so the preview's column mapping
  // has to know them rather than report them ignored, and an override has to be able to point
  // another column at them (#1591).
  describe('complex columns in the column mapping (#1591)', () => {
    const HEADER = 'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes';
    const rows = (lift: string) => [
      `5-3-1,1,1,2026-11-26,${lift},1,95,5,,Bear,1`,
      `5-3-1,1,1,2026-11-26,${lift},2,95,5,,Bear,2`,
    ];
    const storedRecords = async (program: string) => {
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      return repos.liftRecord.getLiftRecords(program, 1);
    };

    it('maps Complex and Round in the preview, not as "No matching field found"', async () => {
      const csv = [`${HEADER},Complex,Round`, ...rows('Barbell Row')].join('\n');
      const res = await importCsv('p1591-preview', csv, '?mode=preview&destination=lift-records');
      expect(res.statusCode).toBe(200);
      const { columnMappings } = res.json() as ImportPreviewResponse;
      expect(columnMappings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ sourceHeader: 'Complex', destinationField: 'complex', confidence: 1, required: false }),
          expect.objectContaining({ sourceHeader: 'Round', destinationField: 'complexRound', confidence: 1, required: false }),
        ]),
      );
      expect(columnMappings?.filter((m) => m.transformationNote === 'No matching field found')).toEqual([]);
    });

    it("stores a column remapped onto complex and round as the sets' complex", async () => {
      const csv = [`${HEADER},Circuit,Rnd`, ...rows('Barbell Row')].join('\n');
      const overrides = encodeURIComponent(JSON.stringify({ Circuit: 'complex', Rnd: 'complexRound' }));

      const res = await importCsv('p1591-override', csv, `?mode=commit&destination=lift-records&overrides=${overrides}`);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 2 });

      const stored = await storedRecords('p1591-override');
      expect(stored.map((r) => [r.setNum, r.complex, r.complexRound]).sort()).toEqual([
        [1, 'Bear', 1],
        [2, 'Bear', 2],
      ]);
    });

    it('stores no complex from that column without the override', async () => {
      const csv = [`${HEADER},Circuit,Rnd`, ...rows('Barbell Row')].join('\n');

      const res = await importCsv('p1591-no-override', csv, '?mode=commit&destination=lift-records');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 2 });

      const stored = await storedRecords('p1591-no-override');
      expect(stored).toHaveLength(2);
      for (const r of stored) expect(r.complex ?? null).toBeNull();
    });
  });

  // The wizard now sends every mapping Map columns shows, the mapper's near matches as well as
  // the lifter's choices, and '' for an unmapped column the parser would read anyway (#1603).
  describe('the column mapping the wizard sends (#1603)', () => {
    const storedRecords = async (program: string) => {
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      return repos.liftRecord.getLiftRecords(program, 1);
    };
    const commitWith = (program: string, csv: string, overrides: Record<string, string>) =>
      importCsv(
        program,
        csv,
        `?mode=commit&destination=lift-records&overrides=${encodeURIComponent(JSON.stringify(overrides))}`,
      );

    // The preview's suggestion, sent back as the wizard now sends it, stores the weights. The
    // header is padded, as in a file written `a, b, c`: the mapper reports it trimmed, and the
    // rename has to find it by that.
    it('stores the weights of a column headed Wt, sent with the rename the mapper suggested', async () => {
      const csv = [
        'Program,Cycle #,Workout #,Date,Lift,Set #, Wt,Reps,Notes',
        '5-3-1,1,1,2026-11-26,Barbell Row,1,95,5,',
        '5-3-1,1,1,2026-11-26,Barbell Row,2,100,5,',
      ].join('\n');

      const preview = (await importCsv('p1603-wt', csv, '?mode=preview&destination=lift-records')).json() as ImportPreviewResponse;
      const wt = preview.columnMappings?.find((m) => m.sourceHeader === 'Wt');
      expect(wt).toEqual(expect.objectContaining({ destinationField: 'weight' }));
      expect(wt?.confidence).toBeLessThan(1);

      const res = await commitWith('p1603-wt', csv, { Wt: 'weight' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 2 });
      expect((await storedRecords('p1603-wt')).map((r) => [r.setNum, r.weight]).sort()).toEqual([
        [1, 95],
        [2, 100],
      ]);
    });

    it("reads nothing from a column sent as ''", async () => {
      const csv = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes,Complex,Round',
        '5-3-1,1,1,2026-11-26,Barbell Row,1,95,5,,Bear,1',
      ].join('\n');

      const res = await commitWith('p1603-unmapped', csv, { Complex: '', Round: '' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 1 });
      const stored = await storedRecords('p1603-unmapped');
      expect(stored).toHaveLength(1);
      expect(stored.map((r) => [r.weight, r.complex, r.complexRound])).toEqual([[95, undefined, undefined]]);
    });
  });

  // A file written `a, b, c` pads every header after the first. Map columns shows each trimmed,
  // as its field's own name, so the wizard sends no override, and the parsers must read the
  // padded header as that name (#1656).
  describe('headers with spaces around a field’s own name (#1656)', () => {
    it('commits a padded lift-records file with every weight and reps', async () => {
      const program = 'p1656-lr';
      const csv = [
        'Program, Cycle #, Workout #, Date, Lift, Set #, Weight, Reps',
        '5-3-1,1,1,2026-11-26,Barbell Row,1,95,5',
        '5-3-1,1,1,2026-11-26,Barbell Row,2,100,4',
      ].join('\n');

      const res = await importCsv(program, csv, '?mode=commit&destination=lift-records');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 2 });
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      const stored = await repos.liftRecord.getLiftRecords(program, 1);
      expect(stored.map((r) => [r.setNum, r.weight, r.reps]).sort()).toEqual([
        [1, 95, 5],
        [2, 100, 4],
      ]);
    });

    // #2008: a file with no Notes column stored its sets with no `notes`, which the client's
    // response check refuses, so History showed none of them.
    it('reads back sets from a file without a Notes column with empty notes', async () => {
      const program = 'p2008-no-notes';
      const csv = ['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps', '5-3-1,1,1,2026-11-26,Barbell Row,1,95,5'].join('\n');

      const res = await importCsv(program, csv, '?mode=commit&destination=lift-records');
      expect(res.json()).toMatchObject({ created: 1 });
      const read = await app.getHttpAdapter().getInstance().inject({
        method: 'GET',
        url: `/programs/${program}/lift-records`,
        headers: AUTH,
      });
      expect(read.statusCode).toBe(200);
      const body = read.json() as Array<{ notes: unknown }>;
      expect(body.map((r) => r.notes)).toEqual(['']);
      expect(findResponseMismatch(liftRecordsResponseSchema, body)).toBeUndefined();
    });

    it('commits a padded training-maxes file with its weight', async () => {
      const program = 'p1656-tm';
      const res = await importCsv(
        program,
        ['Date Updated, Lift, Weight', '12/29/2025,Bench P.,182.5'].join('\n'),
        '?mode=commit&destination=training-maxes',
      );
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 1 });
      const maxes = (
        await app.getHttpAdapter().getInstance().inject({
          method: 'GET',
          url: `/programs/${program}/training-maxes`,
          headers: AUTH,
        })
      ).json() as Array<{ lift: string; weight: number }>;
      expect(maxes.map((m) => [m.lift, m.weight])).toEqual([['bench-press', 182.5]]);
    });
  });

  // A lifter ahead of UTC is already on the server's tomorrow. Their `today` bounds a row's date,
  // in Review and at the commit, not the server's day (#1427).
  describe("the date bound uses the lifter's today (#1427)", () => {
    const isoDay = (offsetDays: number) => {
      const now = new Date();
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays))
        .toISOString()
        .slice(0, 10);
    };
    const tomorrow = isoDay(1);
    const rowOn = (day: string) =>
      ['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes', `5-3-1,1,1,${day},Bench P.,1,180,5,`].join('\n');
    const PREVIEW = '?mode=preview&destination=lift-records';
    const COMMIT = '?mode=commit&destination=lift-records';

    it("accepts a row dated the lifter's today in the preview and the commit", async () => {
      const preview = (await importCsv('tz-ahead', rowOn(tomorrow), PREVIEW, { today: tomorrow })).json();
      expect(preview.errors).toEqual([]);
      expect(preview.preview.deltas).toHaveLength(1);
      expect(preview.preview.deltas[0]).toMatchObject({ kind: 'create' });
      expect(preview.preview.deltas[0].status).not.toBe('incomplete');

      const commit = await importCsv('tz-ahead', rowOn(tomorrow), COMMIT, { today: tomorrow });
      expect(commit.statusCode).toBe(200);
      expect(commit.json().created).toBe(1);
    });

    it("keeps the server's day as the bound when no today is sent", async () => {
      const preview = (await importCsv('tz-none', rowOn(tomorrow), PREVIEW)).json();
      expect(preview.preview.deltas[0].status).toBe('incomplete');

      const commit = await importCsv('tz-none', rowOn(tomorrow), COMMIT);
      expect(commit.statusCode).toBe(400);
      expect(commit.json().errors).toEqual([expect.objectContaining({ row: 1, field: 'date', code: 'date-invalid' })]);
    });

    it("rejects a row dated after the lifter's today, naming the row", async () => {
      const dayAfter = isoDay(2);
      const preview = (await importCsv('tz-later', rowOn(dayAfter), PREVIEW, { today: tomorrow })).json();
      expect(preview.preview.deltas[0].status).toBe('incomplete');

      const commit = await importCsv('tz-later', rowOn(dayAfter), COMMIT, { today: tomorrow });
      expect(commit.statusCode).toBe(400);
      const [error] = commit.json().errors;
      expect(error).toMatchObject({ row: 1, field: 'date', code: 'date-invalid' });
      expect(error.message).toContain(dayAfter);
    });
  });

  describe('commit (mode=commit) writes idempotently', () => {
    it('commits lift records and is idempotent on re-run', async () => {
      const first = (
        await importCsv('import-lr', LIFT_CSV, '?mode=commit&destination=lift-records')
      ).json();
      expect(first).toMatchObject({ destination: 'lift-records', created: 1 });
      // Nothing skipped on the first commit — detail list is present but empty (issue #891).
      expect(first.skippedDetail).toEqual([]);
      // The lift it wrote a set for, as stored, for the import result's missing-max list (#1273).
      expect(first.lifts).toEqual(['bench-press']);
      const second = (
        await importCsv('import-lr', LIFT_CSV, '?mode=commit&destination=lift-records')
      ).json();
      expect(second.created).toBe(0);
      expect(second.skipped).toBe(1);
      // Row 1 is the only (and thus 1-based-first) data row in LIFT_CSV.
      expect(second.skippedDetail).toEqual([
        {
          row: 1,
          naturalKey: '1:1:20260101:bench-press:1',
          label: 'Bench Press · macrocycle 1 workout 1 set 1 (20260101)',
        },
      ]);
      // Nothing written, so no lift to ask about.
      expect(second.lifts).toEqual([]);
    });

    // #2850: an imported workout is history, so it reads ended, not partly logged (#2797).
    it('marks each workout it stores sets for as ended, and its undo clears the mark', async () => {
      const commit = (await importCsv('import-end', LIFT_CSV, '?mode=commit&destination=lift-records')).json();
      expect(commit).toMatchObject({ created: 1 });
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      const stored = await repos.liftRecord.getAllLiftRecords('import-end');
      expect(stored).toHaveLength(1);
      const [set] = stored;
      if (!set) throw new Error('no set stored');
      expect([...(await repos.workoutEndMark.getEndedForMacrocycle('import-end', set.macrocycleNum))]).toEqual([set.workoutNum]);

      const undo = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/import-end/import/${commit.batchId}/undo`,
        headers: AUTH,
      });
      expect(undo.json()).toMatchObject({ restored: 1 });
      expect(await repos.workoutEndMark.getEndedForMacrocycle('import-end', set.macrocycleNum)).toEqual(new Set());
    });

    // #2850: a workout that already had sets keeps whatever mark it had, so a partly logged one an
    // import adds sets to stays partly logged, and its undo has no mark to restore.
    it('leaves a partly logged workout it adds sets to unmarked, and marks only the workouts it starts', async () => {
      const program = 'import-end-joined';
      expect((await importCsv(program, LIFT_CSV, '?mode=commit&destination=lift-records')).json()).toMatchObject({ created: 1 });
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      const [stored] = await repos.liftRecord.getAllLiftRecords(program);
      if (!stored) throw new Error('no set stored');
      const { macrocycleNum } = stored;
      // The lifter reopens the workout, so it is partly logged.
      await repos.workoutEndMark.clearEnds(program, macrocycleNum, [stored.workoutNum]);

      // The same sheet grown: set 1 is stored, so set 2 joins its workout, and workout 2 is new.
      const grown = [
        LIFT_CSV,
        '5-3-1,1,1,2026-01-01,Bench P.,2,180,5,',
        '5-3-1,1,2,2026-01-03,Bench P.,1,185,5,',
      ].join('\n');
      const commit = (await importCsv(program, grown, '?mode=commit&destination=lift-records')).json();
      expect(commit).toMatchObject({ created: 2, skipped: 1 });
      const sets = await repos.liftRecord.getAllLiftRecords(program);
      expect(sets.map((r) => [r.macrocycleNum, r.workoutNum])).toEqual([
        [macrocycleNum, 1],
        [macrocycleNum, 1],
        [macrocycleNum, 2],
      ]);
      expect(await repos.workoutEndMark.getEndedForMacrocycle(program, macrocycleNum)).toEqual(new Set([2]));

      const undo = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/${program}/import/${commit.batchId}/undo`,
        headers: AUTH,
      });
      expect(undo.json()).toMatchObject({ restored: 2 });
      expect(await repos.workoutEndMark.getEndedForMacrocycle(program, macrocycleNum)).toEqual(new Set());
    });

    // The save runs in the request's RLS transaction, which a failed statement aborts, so the
    // commit can't report success without its batch: under Postgres it would have written nothing.
    it('fails the commit when its undo batch cannot be saved (#1288)', async () => {
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      const save = jest.spyOn(repos.importBatch, 'save').mockRejectedValue(new Error('batch store unavailable'));
      try {
        const res = await importCsv('import-lr', LIFT_CSV, '?mode=commit&destination=lift-records');

        expect(res.statusCode).toBe(500);
        expect(save).toHaveBeenCalledTimes(1);
      } finally {
        save.mockRestore();
      }
    });

    // Regression for issue #884: before the fix, both rows shared a date-less
    // key and the second silently collapsed into the first. Re-committing the
    // identical file afterward — the same idempotency check the sibling test
    // above uses — proves both rows actually persisted: if only one had been
    // written, the re-run would show created:1, skipped:1 instead of skipped:2.
    it('creates both rows when they share every field except date', async () => {
      const first = (
        await importCsv(
          'import-lr-datekey',
          LIFT_CSV_SAME_KEY_DIFFERENT_DATE,
          '?mode=commit&destination=lift-records',
        )
      ).json();
      expect(first).toMatchObject({ destination: 'lift-records', created: 2, skipped: 0 });

      const second = (
        await importCsv(
          'import-lr-datekey',
          LIFT_CSV_SAME_KEY_DIFFERENT_DATE,
          '?mode=commit&destination=lift-records',
        )
      ).json();
      expect(second).toMatchObject({ created: 0, skipped: 2 });
      // Both rows are reported by row number and full (date-inclusive) natural key.
      expect(second.skippedDetail).toEqual([
        {
          row: 1,
          naturalKey: '1:1:20251216:bench-press:1',
          label: 'Bench Press · macrocycle 1 workout 1 set 1 (20251216)',
        },
        {
          row: 2,
          naturalKey: '1:1:20240112:bench-press:1',
          label: 'Bench Press · macrocycle 1 workout 1 set 1 (20240112)',
        },
      ]);
    });

    describe('one file naming a set under two spellings of a lift (#1191)', () => {
      const HEADER = 'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes';
      const QUERY = 'destination=lift-records';
      const row = (lift: string, weight: number, reps: number) =>
        `5-3-1,1,1,2026-01-01,${lift},1,${weight},${reps},`;

      const storedRecords = async (program: string) => {
        const repos = await app
          .get<IRepositoryFactory>(REPOSITORY_FACTORY)
          .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
        return repos.liftRecord.getLiftRecords(program, 1);
      };

      /** Previews, dry-runs, then commits one file, and returns what each reported. */
      const importAllModes = async (program: string, ...rows: string[]) => {
        const file = [HEADER, ...rows].join('\n');
        const { preview } = (await importCsv(program, file, `?mode=preview&${QUERY}`)).json();
        const dryRun = (await importCsv(program, file, `?mode=dry-run&${QUERY}`)).json();
        const commit = (await importCsv(program, file, `?mode=commit&${QUERY}`)).json();
        return { preview, dryRun, commit };
      };

      it('creates one row and reports one skip when weight and reps match', async () => {
        const program = 'p1191-same-set';
        const { preview, dryRun, commit } = await importAllModes(
          program,
          row('Calf Raises', 100, 10),
          row('calf-raise', 100, 10),
        );

        expect(preview).toMatchObject({ creates: 1, skips: 1 });
        expect(dryRun).toMatchObject({ created: 1, skipped: 1 });
        expect(commit).toMatchObject({ created: 1, skipped: 1 });
        expect(commit.skippedDetail).toEqual([expect.objectContaining({ row: 2 })]);
        expect((await storedRecords(program)).map((r) => r.lift)).toEqual(['Calf Raises']);
      });

      it.each([
        ['weight', 'p1191-weight', row('Calf Raises', 100, 10), row('calf-raise', 110, 10)],
        ['reps', 'p1191-reps', row('Calf Raises', 100, 10), row('calf-raise', 100, 12)],
        ['weight, for two slots of one catalog lift', 'p1191-slots', row('Pull-up', 25, 8), row('Weighted Pull-ups', 45, 5)],
      ])('creates two rows when the %s differs', async (_label, program, first, second) => {
        const { preview, dryRun, commit } = await importAllModes(program, first, second);

        expect(preview).toMatchObject({ creates: 2, skips: 0 });
        expect(dryRun).toMatchObject({ created: 2, skipped: 0 });
        expect(commit).toMatchObject({ created: 2, skipped: 0 });
        expect(await storedRecords(program)).toHaveLength(2);
      });

      it('still creates the later spelling when the earlier row is excluded', async () => {
        const program = 'p1191-excluded';
        const file = [HEADER, row('Calf Raises', 100, 10), row('calf-raise', 100, 10)].join('\n');
        const commit = (
          await importCsv(program, file, `?mode=commit&${QUERY}`, {
            excludeKeys: JSON.stringify(['__row_1']),
          })
        ).json();

        expect(commit).toMatchObject({ created: 1, skipped: 0 });
        expect((await storedRecords(program)).map((r) => r.lift)).toEqual(['calf-raise']);
      });
    });

    it('commits training maxes and is idempotent on re-run', async () => {
      const first = (
        await importCsv('import-tm', TM_CSV, '?mode=commit&destination=training-maxes')
      ).json();
      expect(first.created).toBe(1);
      const second = (
        await importCsv('import-tm', TM_CSV, '?mode=commit&destination=training-maxes')
      ).json();
      expect(second.created).toBe(0);
      expect(second.skipped).toBe(1);
      // skippedDetail is a lift-records-only field (issue #891) — absent here, not [].
      expect(second.skippedDetail).toBeUndefined();
    });

    it('commits strength goals and is idempotent on re-run', async () => {
      const first = (
        await importCsv('import-sg', GOALS_CSV, '?mode=commit&destination=strength-goals')
      ).json();
      expect(first.created).toBe(5);
      const second = (
        await importCsv('import-sg', GOALS_CSV, '?mode=commit&destination=strength-goals')
      ).json();
      expect(second.created).toBe(0);
      expect(second.skipped).toBe(5);
    });

    it('commits a program spec to a custom program and is idempotent', async () => {
      const first = (
        await importCsv(UUID_PROGRAM, SPEC_CSV, '?mode=commit&destination=program-spec')
      ).json();
      expect(first).toMatchObject({ destination: 'program-spec', created: 1 });
      const second = (
        await importCsv(UUID_PROGRAM, SPEC_CSV, '?mode=commit&destination=program-spec')
      ).json();
      expect(second.created).toBe(0);
      expect(second.skipped).toBe(1);
    });

    it('preserves training maxes for lifts absent from a partial import', async () => {
      const program = 'import-tm-partial';
      await importCsv(
        program,
        ['Date Updated,Lift,Weight', '12/29/2025,Bench P.,182.5', '12/29/2025,Squat,300'].join('\n'),
        '?mode=commit&destination=training-maxes',
      );
      // Re-import only Bench P. at a new value; Squat is omitted.
      const res = (
        await importCsv(
          program,
          ['Date Updated,Lift,Weight', '1/2/2026,Bench P.,185'].join('\n'),
          '?mode=commit&destination=training-maxes',
        )
      ).json();
      expect(res.updated).toBe(1);
      const maxes = (
        await app.getHttpAdapter().getInstance().inject({
          method: 'GET',
          url: `/programs/${program}/training-maxes`,
          headers: AUTH,
        })
      ).json() as Array<{ lift: string; weight: number }>;
      // Lift names are resolved to canonical slot-map IDs on import
      // ("Squat" → "back-squat", "Bench P." → "bench-press").
      const byLift = Object.fromEntries(maxes.map((m) => [m.lift, m.weight]));
      expect(byLift['back-squat']).toBe(300); // omitted lift survives
      expect(byLift['bench-press']).toBe(185); // imported lift updated
    });

    // #3303: a file naming the catalog squat and bench press its own way, against maxes stored as
    // `Squat` and `Bench Press`, used to create `Back Squat` and `bench-press` beside them.
    // spec: rule-336
    it('replaces the stored max of a catalog lift the file spells another way, and undo restores it', async () => {
      const program = 'import-tm-stored-spelling';
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      const stored = new Date('2026-01-01T00:00:00.000Z');
      await repos.trainingMax.saveTrainingMaxes(program, [
        { lift: 'Squat', weight: 235, dateUpdated: stored },
        { lift: 'Bench Press', weight: 195, dateUpdated: stored },
      ]);
      const csv = ['Date Updated,Lift,Weight', '1/5/2026,Back Squat,305', '1/5/2026,Bench Press,215'].join('\n');

      const preview = (
        await importCsv(program, csv, '?mode=preview&destination=training-maxes')
      ).json() as ImportPreviewResponse;
      expect(preview.preview).toMatchObject({ creates: 0, updates: 2, skips: 0 });
      expect(preview.preview?.deltas.map((d) => [d.label, d.before, d.after])).toEqual([
        ['Squat', '235', '305'],
        ['Bench Press', '195', '215'],
      ]);

      const commit = (await importCsv(program, csv, '?mode=commit&destination=training-maxes')).json();
      expect(commit).toMatchObject({ created: 0, updated: 2, skipped: 0 });
      const maxesOf = async () =>
        (await repos.trainingMax.getTrainingMaxes(program))
          .map((m): [string, number] => [m.lift, m.weight])
          .sort(([a], [b]) => a.localeCompare(b));
      expect(await maxesOf()).toEqual([
        ['Bench Press', 215],
        ['Squat', 305],
      ]);
      // One max per catalog lift, under the id the catalog gives it.
      expect((await maxesOf()).map(([lift]) => liftIdFor(lift)).sort()).toEqual(['back-squat', 'bench-press']);

      const undo = (
        await app.getHttpAdapter().getInstance().inject({
          method: 'POST',
          url: `/programs/${program}/import/${commit.batchId}/undo`,
          headers: AUTH,
        })
      ).json();
      expect(undo).toMatchObject({ restored: 2, skipped: 0, flagged: [] });
      expect(await maxesOf()).toEqual([
        ['Bench Press', 195],
        ['Squat', 235],
      ]);
    });

    // #3303 review: the file spells the stored lift two ways. The collision's rows name the max
    // they write, the stored `Squat`, as the deltas do, so Review's keep-as-custom finds it.
    // spec: rule-336
    it('names the stored max in a spelling collision against a stored lift', async () => {
      const program = 'import-tm-stored-collision';
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      await repos.trainingMax.saveTrainingMaxes(program, [
        { lift: 'Squat', weight: 235, dateUpdated: new Date('2026-01-01T00:00:00.000Z') },
      ]);
      const csv = ['Date Updated,Lift,Weight', '1/1/2026,Squat,300', '1/5/2026,Back Squat,305'].join('\n');

      const preview = (
        await importCsv(program, csv, '?mode=preview&destination=training-maxes')
      ).json() as ImportPreviewResponse;
      expect(preview.preview?.deltas.filter((d) => d.kind !== 'skip').map((d) => [d.key, d.after])).toEqual([
        ['Squat', '305'],
      ]);
      expect(preview.preview?.spellingCollisions?.map((c) => c.rows.map((r) => [r.spelling, r.lift]))).toEqual([
        [
          ['Back Squat', 'Squat'],
          ['Squat', 'Squat'],
        ],
      ]);
    });

    // #1512: Review maps a max the file spells its own way to a catalog lift, and the wizard
    // rebuilds the file with that lift's name, as buildTrainingMaxesCsv writes it.
    it('stores a mapped training max as the catalog lift it was mapped to', async () => {
      const program = 'import-tm-mapped-lift';
      const preview = (
        await importCsv(
          program,
          ['Date Updated,Lift,Weight', '1/5/2026,Incl. Bench P.,132.5'].join('\n'),
          '?mode=preview&destination=training-maxes',
        )
      ).json() as ImportPreviewResponse;
      // The file's own spelling is no lift the import knows, so it passes through as written.
      expect(preview.preview?.deltas.map((d) => d.key)).toEqual(['Incl. Bench P.']);

      const commit = (
        await importCsv(
          program,
          ['Date Updated,Lift,Weight', '2026-01-05,"Incline Bench Press",132.5'].join('\n'),
          '?mode=commit&destination=training-maxes',
        )
      ).json();
      expect(commit).toMatchObject({ created: 1, updated: 0, skipped: 0 });

      const maxes = (
        await app.getHttpAdapter().getInstance().inject({
          method: 'GET',
          url: `/programs/${program}/training-maxes`,
          headers: AUTH,
        })
      ).json() as Array<{ lift: string; weight: number }>;
      expect(
        maxes.filter((m) => liftIdFor(m.lift) === 'incline-bench-press').map((m) => [m.lift, m.weight]),
      ).toEqual([['Incline Bench Press', 132.5]]);
      expect(maxes.map((m) => m.lift)).not.toContain('Incl. Bench P.');
    });

    // #1117: the real Lifting_Logbook_2026 sheet lists `OH Press-HV` (2024) above
    // `OH Press` (2026), and both resolve to overhead-press. The file's order must
    // not decide which one is kept, and both modes must count the other as a skip.
    it('counts an in-file duplicate the same in preview and commit and keeps the most recent row', async () => {
      const program = 'import-tm-in-file-duplicate';
      const csv = [
        'Date Updated,Lift,Weight',
        '1/1/2024,OH Press-HV,95',
        '12/29/2025,Squat,300',
        '9/28/2026,OH Press,110',
      ].join('\n');

      const preview = (
        await importCsv(program, csv, '?mode=preview&destination=training-maxes')
      ).json() as ImportPreviewResponse;
      expect(preview.preview).toMatchObject({ creates: 2, updates: 0, skips: 1 });
      // The create shows the weight commit is about to store, not the older row's.
      expect(preview.preview?.deltas.find((d) => d.kind === 'create' && d.key === 'overhead-press')?.after).toBe('110');

      const commit = (
        await importCsv(program, csv, '?mode=commit&destination=training-maxes')
      ).json();
      expect(commit).toMatchObject({ created: 2, updated: 0, skipped: 1 });

      const maxes = (
        await app.getHttpAdapter().getInstance().inject({
          method: 'GET',
          url: `/programs/${program}/training-maxes`,
          headers: AUTH,
        })
      ).json() as Array<{ lift: string; weight: number; dateUpdated: string }>;
      const overheadPress = maxes.find((m) => m.lift === 'overhead-press');
      expect(overheadPress?.weight).toBe(110);
      expect(overheadPress?.dateUpdated).toContain('2026-09-28');

      // Undo compares what the import wrote against what is stored, so a batch
      // that recorded the older row here would refuse to restore it.
      const undo = (
        await app.getHttpAdapter().getInstance().inject({
          method: 'POST',
          url: `/programs/${program}/import/${commit.batchId}/undo`,
          headers: AUTH,
        })
      ).json();
      expect(undo).toMatchObject({ restored: 2, skipped: 0, flagged: [] });
    });

    it('rejects a program-spec commit to a built-in (non-UUID) program', async () => {
      const res = await importCsv('5-3-1', SPEC_CSV, '?mode=commit&destination=program-spec');
      expect(res.statusCode).toBe(400);
    });

    // The dry run reports what the commit would do, so it refuses what the commit refuses (#1160).
    it('rejects a program-spec dry run to a built-in program as the commit does (#1160)', async () => {
      const dryRun = await importCsv('5-3-1', SPEC_CSV, '?mode=dry-run&destination=program-spec');
      const commit = await importCsv('5-3-1', SPEC_CSV, '?mode=commit&destination=program-spec');
      expect(commit.statusCode).toBe(400);
      expect(dryRun.statusCode).toBe(400);
      expect(dryRun.json()).toEqual(commit.json());
    });

    describe('a fractional value in an integer column (#1160)', () => {
      const LIFT_HEADER = 'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes';
      const SPEC_HEADER = 'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation';
      it.each([
        ['lift-records', 'reps', 'import-frac-reps', [LIFT_HEADER, '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,', '5-3-1,1,1,2026-01-01,Bench P.,2,180,5.5,']],
        ['lift-records', 'setNum', 'import-frac-set', [LIFT_HEADER, '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,', '5-3-1,1,1,2026-01-01,Bench P.,1.5,180,5,']],
        // null: this test's custom program, which exists only once the test runs.
        ['program-spec', 'sets', null, [SPEC_HEADER, '1,0,Bench P.,2.5,1,3,8,TRUE,.6,0.05,Band Flye', '1,0,Squat,5,2,2.5,8,TRUE,.6,0.05,']],
      ] as const)('%s %s fails row 2 in the dry run and the commit', async (destination, field, named, lines) => {
        const program = named ?? UUID_PROGRAM;
        const csv = lines.join('\n');
        const dryRun = await importCsv(program, csv, `?mode=dry-run&destination=${destination}`);
        const commit = await importCsv(program, csv, `?mode=commit&destination=${destination}`);
        expect(dryRun.statusCode).toBe(400);
        expect(commit.statusCode).toBe(400);
        expect(dryRun.json().errors).toEqual([expect.objectContaining({ row: 2, field })]);
        expect(dryRun.json()).toEqual(commit.json());
      });
    });

    it('rejects a commit with no destination', async () => {
      const res = await importCsv('import-lr', LIFT_CSV, '?mode=commit');
      expect(res.statusCode).toBe(400);
    });
  });

  describe('Phase 3 — liftOverrides, excludeKeys, splitDest, and undo', () => {
    const undoImport = (program: string, batchId: string) =>
      app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/${encodeURIComponent(program)}/import/${batchId}/undo`,
        headers: AUTH,
      });

    // Lift name not in DEFAULT_SLOT_MAP — strict validation rejects without an override
    const AMBIGUOUS_LIFT_CSV = [
      'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
      '5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,180,5,',
    ].join('\n');

    // Two rows: one normal lift-record, one with a 1RM note → should route to training-maxes
    const SPLIT_CSV = [
      'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
      '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,',
      '5-3-1,1,1,2026-01-01,Squat,1,250,1,1RM Test',
    ].join('\n');

    it('commits an ambiguous-lift row when liftOverrides remaps it before validation', async () => {
      const res = (
        await importCsv(
          'p3-lr-override',
          AMBIGUOUS_LIFT_CSV,
          '?mode=commit&destination=lift-records',
          { liftOverrides: JSON.stringify({ '1': 'bench-press' }) },
        )
      ).json();
      expect(res.created).toBe(1);

      // Without the override the same row fails strict validation
      const failRes = await importCsv(
        'p3-lr-override-fail',
        AMBIGUOUS_LIFT_CSV,
        '?mode=commit&destination=lift-records',
      );
      expect(failRes.statusCode).toBe(400);
    });

    // #1116: catalog lifts outside DEFAULT_SLOT_MAP resolve without a custom lift. The
    // id and the display name store the same value, so they can't split a lift's history.
    const CATALOG_LIFT_CSV = [
      'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
      '5-3-1,1,1,2026-01-01,Incline Bench Press,1,180,5,',
    ].join('\n');

    it('commits a row remapped to a catalog id onto the same record as its display name', async () => {
      const program = 'p3-lr-catalog-override';
      const remapped = (
        await importCsv(
          program,
          AMBIGUOUS_LIFT_CSV,
          '?mode=commit&destination=lift-records',
          { liftOverrides: JSON.stringify({ '1': 'incline-bench-press' }) },
        )
      ).json();
      expect(remapped.created).toBe(1);

      const byName = (
        await importCsv(program, CATALOG_LIFT_CSV, '?mode=commit&destination=lift-records')
      ).json();
      expect(byName).toMatchObject({ created: 0, skipped: 1 });
    });

    it('does not flag a row naming a catalog lift as ambiguous in preview', async () => {
      const res = (
        await importCsv('p3-lr-catalog-preview', CATALOG_LIFT_CSV, '?mode=preview&destination=lift-records')
      ).json();
      expect(res.errors).toEqual([]);
      expect(res.preview.deltas).toHaveLength(1);
      expect(res.preview.deltas[0]).toMatchObject({ kind: 'create' });
      expect(res.preview.deltas[0].status).not.toBe('ambiguous');
    });

    // Regression guard (#911 review, fourth pass, resolving issue #915 for
    // its only real trigger surface): an ambiguous row's excludeKeys entry
    // uses the client's `__ambiguous_<rowIndex>` key scheme, which can never
    // equal a natural key — the natural-key excludeKeys filter alone can
    // never omit it. Before this fix the excluded-but-unresolved row reached
    // strict validation and failed the WHOLE commit (a regression the third
    // review pass's own liftOverrides-withholding fix introduced, worse than
    // #915's original silent-bad-import symptom).
    it('commits successfully when an ambiguous row is excluded via excludeKeys, omitting only that row', async () => {
      const twoRowCsv = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,',
        '5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,200,5,',
      ].join('\n');
      const res = await importCsv(
        'p3-lr-exclude-ambiguous',
        twoRowCsv,
        '?mode=commit&destination=lift-records',
        { excludeKeys: JSON.stringify(['__ambiguous_2']) },
      );
      expect(res.statusCode).toBe(200);
      // Only row 1 (Bench P.) committed — row 2 was excluded, not merely left
      // unresolved, so it must not block or appear in the commit at all.
      expect(res.json().created).toBe(1);
    });

    // Regression guard (#911 review, fifth pass): __incomplete_N shares the
    // identical never-matches-a-natural-key problem __ambiguous_N had — an
    // earlier version of the fix above (fourth pass) covered only
    // __ambiguous_, missing this sibling key family entirely.
    it('commits successfully when an incomplete row is excluded via excludeKeys, omitting only that row', async () => {
      const twoRowCsv = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,',
        '5-3-1,1,1,2026-01-01,Bench P.,1,NOT_A_NUMBER,5,',
      ].join('\n');
      const res = await importCsv(
        'p3-lr-exclude-incomplete',
        twoRowCsv,
        '?mode=commit&destination=lift-records',
        { excludeKeys: JSON.stringify(['__incomplete_2']) },
      );
      expect(res.statusCode).toBe(200);
      expect(res.json().created).toBe(1);
    });

    // Regression guard (#911 review, fifth pass): excluding a row shortens
    // the array validateLiftImport numbers positionally — without correcting
    // for that, a validation error on a row AFTER the excluded one reports
    // the wrong (post-filter, shifted-down) row number, pointing the user at
    // the wrong line in their actual CSV file.
    it('reports the original (pre-exclusion) row number in a validation error after an earlier row was excluded', async () => {
      const threeRowCsv = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,180,5,', // row 1: ambiguous, excluded
        '5-3-1,1,1,2026-01-01,Bench P.,2,180,5,', // row 2: valid
        '5-3-1,1,1,2026-01-01,Bench P.,3,NOT_A_NUMBER,5,', // row 3: invalid weight, NOT excluded
      ].join('\n');
      const res = await importCsv(
        'p3-lr-exclude-row-numbering',
        threeRowCsv,
        '?mode=commit&destination=lift-records',
        { excludeKeys: JSON.stringify(['__ambiguous_1']) },
      );
      expect(res.statusCode).toBe(400);
      const body = res.json() as { errors: { row: number; field: string }[] };
      expect(body.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ row: 3, field: 'weight' })]),
      );
      // Must not report the post-filter array position (2) instead of the
      // row's actual original position in the uploaded CSV (3).
      expect(body.errors.some((e) => e.row === 2)).toBe(false);
    });

    const createCustomLift = (body: unknown) =>
      app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: '/lifts/custom',
        headers: { 'content-type': 'application/json', ...AUTH },
        payload: JSON.stringify(body),
      });

    // #911: the slot map used for both preview and commit is now built fresh per
    // request from DEFAULT_SLOT_MAP + the user's custom lifts, so a CSV row whose
    // raw text already matches an existing custom lift's name resolves immediately.
    it('recognizes an existing custom lift by name at preview time — no longer ambiguous', async () => {
      const created = await createCustomLift({
        name: 'Drag Curls',
        classification: 'accessory',
      });
      expect(created.statusCode).toBe(201);

      const CUSTOM_LIFT_CSV = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-01,Drag Curls,1,90,10,',
      ].join('\n');
      // destination is passed explicitly (as the Wizard itself does once a
      // destination is confirmed) rather than relying on auto-classification —
      // classifyImport's own confidence heuristic runs BEFORE the custom-lift-aware
      // slot map is ever built, so it has no way to know this row's raw text is a
      // recognized custom lift; that resolution is previewLiftRecords' job, not
      // classification's, and this test is about the former.
      const res = (
        await importCsv(
          'p3-custom-lift-preview',
          CUSTOM_LIFT_CSV,
          '?mode=preview&destination=lift-records',
        )
      ).json();
      // Array.prototype.every returns true on an empty array — asserting only
      // "no delta is ambiguous" would pass just as well if the row vanished
      // entirely (dropped, or a hard-error response with no preview at all),
      // which is not what "resolves instead of being ambiguous" means. Assert
      // the row actually exists, resolved, in the expected shape (#911 review,
      // second pass).
      expect(res.errors).toEqual([]);
      expect(res.preview).not.toBeNull();
      expect(res.preview.deltas).toHaveLength(1);
      expect(res.preview.deltas[0]).toMatchObject({ kind: 'create' });
      expect(res.preview.deltas[0].status).not.toBe('ambiguous');
    });

    // #1125: the row is stored under the lift's id, but Review shows the label.
    it('labels a lift-records row mapped to a custom lift with its name, not its id', async () => {
      const created = await createCustomLift({
        name: 'Label Check Curls',
        classification: 'accessory',
      });
      expect(created.statusCode).toBe(201);
      const { id: customLiftId } = created.json();

      const res = (
        await importCsv(
          'p3-custom-lift-label',
          [
            'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
            '5-3-1,1,1,2026-01-01,Label Check Curls,1,90,10,',
          ].join('\n'),
          '?mode=preview&destination=lift-records',
        )
      ).json();

      expect(res.errors).toEqual([]);
      expect(res.preview.deltas).toHaveLength(1);
      expect(res.preview.deltas[0].label).toContain('Label Check Curls');
      expect(res.preview.deltas[0].label).not.toContain(customLiftId);
    });

    // #1158: the skip stays keyed by the id, but the Done step shows the label.
    it('labels a re-committed custom-lift row skip with its name, not its id', async () => {
      const created = await createCustomLift({
        name: 'Skip Label Curls',
        classification: 'accessory',
      });
      expect(created.statusCode).toBe(201);
      const { id: customLiftId } = created.json();
      const csv = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-01,Skip Label Curls,1,90,10,',
      ].join('\n');
      const query = '?mode=commit&destination=lift-records';

      expect((await importCsv('p3-custom-lift-skip', csv, query)).json().created).toBe(1);
      const second = (await importCsv('p3-custom-lift-skip', csv, query)).json();

      expect(second.skippedDetail).toEqual([
        {
          row: 1,
          naturalKey: `1:1:20260101:${customLiftId}:1`,
          label: 'Skip Label Curls · macrocycle 1 workout 1 set 1 (20260101)',
        },
      ]);
    });

    // #1162: a built-in lift is stored under its catalog id, which reads no better.
    it('labels a built-in lift-records row with its display name on Review and on a re-commit skip', async () => {
      const program = 'p3-built-in-lift-label';
      const csv = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-01,Bench Press,1,185,5,',
      ].join('\n');
      const label = 'Bench Press · macrocycle 1 workout 1 set 1 (20260101)';

      const preview = (
        await importCsv(program, csv, '?mode=preview&destination=lift-records')
      ).json();
      expect(preview.errors).toEqual([]);
      expect(preview.preview.deltas).toHaveLength(1);
      expect(preview.preview.deltas[0]).toMatchObject({
        key: '1:1:20260101:bench-press:1',
        label,
      });
      expect(preview.preview.deltas[0].label).not.toContain('bench-press');

      const query = '?mode=commit&destination=lift-records';
      expect((await importCsv(program, csv, query)).json().created).toBe(1);
      const second = (await importCsv(program, csv, query)).json();
      expect(second.skippedDetail).toEqual([
        { row: 1, naturalKey: '1:1:20260101:bench-press:1', label },
      ]);
      expect(second.skippedDetail[0].label).not.toContain('bench-press');
    });

    it('labels built-in lifts by display name in training-max and strength-goal previews', async () => {
      const labelsFor = async (program: string, csv: string, destination: string) =>
        (
          await importCsv(program, csv, `?mode=preview&destination=${destination}`)
        ).json().preview.deltas.map((d: { label: string }) => d.label);

      expect(await labelsFor('p3-built-in-tm-label', TM_CSV, 'training-maxes')).toEqual(['Bench Press']);
      expect(await labelsFor('p3-built-in-goal-label', GOALS_CSV, 'strength-goals')).toEqual(
        expect.arrayContaining(['Bench Press']),
      );
    });

    // #911: liftOverrides may now resolve to a custom lift's id (not just a
    // built-in canonical id) — the self-mapping half of buildEffectiveSlotMap
    // must let an already-resolved custom-lift id pass strict validation.
    it('commits when liftOverrides references an existing custom lift id', async () => {
      const created = await createCustomLift({
        name: 'Custom Commit Lift',
        classification: 'accessory',
      });
      // Asserted before destructuring (review finding on #911's PR): if creation
      // ever regresses, customLiftId would silently be undefined, dropping the
      // liftOverrides key entirely and failing on the unrelated `created` assertion
      // below instead of pointing at this setup step.
      expect(created.statusCode).toBe(201);
      const { id: customLiftId } = created.json();

      const res = (
        await importCsv(
          'p3-lr-custom-id-override',
          AMBIGUOUS_LIFT_CSV,
          '?mode=commit&destination=lift-records',
          { liftOverrides: JSON.stringify({ '1': customLiftId }) },
        )
      ).json();
      expect(res.created).toBe(1);
    });

    // #1135: two rows spelling one lift differently would silently store only one.
    describe('training-max rows spelling one lift differently', () => {
      const SQUATS = ['Date Updated,Lift,Weight', '1/1/2025,Squat,300', '1/1/2026,Back Squat,320'].join('\n');
      const storedMaxes = async (program: string) =>
        (
          await app.getHttpAdapter().getInstance().inject({
            method: 'GET',
            url: `/programs/${program}/training-maxes`,
            headers: AUTH,
          })
        ).json() as Array<{ lift: string; weight: number }>;

      it('warns in the preview, naming both spellings', async () => {
        const res = (
          await importCsv('p-collision-preview', SQUATS, '?mode=preview&destination=training-maxes')
        ).json() as ImportPreviewResponse;
        expect(res.preview?.spellingCollisions).toEqual([
          {
            key: 'back-squat',
            label: 'Back Squat',
            rows: [
              { spelling: 'Back Squat', lift: 'Back Squat', weight: 320, dateUpdated: '2026-01-01' },
              { spelling: 'Squat', lift: 'back-squat', weight: 300, dateUpdated: '2025-01-01' },
            ],
          },
        ]);
      });

      it('has no warning for a file with one spelling of each lift', async () => {
        const csv = ['Date Updated,Lift,Weight', '1/1/2025,Squat,300', '1/1/2025,Bench P.,200'].join('\n');
        const res = (await importCsv('p-no-collision', csv, '?mode=preview&destination=training-maxes')).json();
        expect(res.preview).not.toHaveProperty('spellingCollisions');
      });

      it('stores both maxes when one row is kept as a custom lift', async () => {
        const program = 'p-collision-keep';
        const created = await createCustomLift({ name: 'Squat (kept)', classification: 'compound' });
        expect(created.statusCode).toBe(201);
        const { id } = created.json();

        // What the wizard commits for this choice: the row left under its lift, and the kept row.
        const csv = ['Date Updated,Lift,Weight', '1/1/2026,Back Squat,320', `1/1/2026,${id},300`].join('\n');
        expect((await importCsv(program, csv, '?mode=commit&destination=training-maxes')).statusCode).toBe(200);

        const maxes = await storedMaxes(program);
        expect(maxes.find((m) => m.lift === 'Back Squat')?.weight).toBe(320);
        expect(maxes.find((m) => m.lift === id)?.weight).toBe(300);
      });

      it('stores OH Press and OH Press-HV as one overhead-press max, from the most recent row', async () => {
        const program = 'p-collision-oh-press';
        const csv = ['Date Updated,Lift,Weight', '1/1/2024,OH Press-HV,75', '1/1/2026,OH Press,115'].join('\n');
        const preview = (await importCsv(program, csv, '?mode=preview&destination=training-maxes')).json();
        expect(preview.preview.spellingCollisions[0].rows.map((r: { spelling: string }) => r.spelling)).toEqual([
          'OH Press',
          'OH Press-HV',
        ]);

        expect((await importCsv(program, csv, '?mode=commit&destination=training-maxes')).statusCode).toBe(200);
        const maxes = await storedMaxes(program);
        expect(maxes.filter((m) => m.lift === 'overhead-press').map((m) => m.weight)).toEqual([115]);
        expect(maxes.some((m) => m.lift.startsWith('OH Press'))).toBe(false);
      });

      it('still stores an imported Bench P. as bench-press', async () => {
        const program = 'p-stored-value';
        const csv = ['Date Updated,Lift,Weight', '1/1/2026,Bench P.,200'].join('\n');
        expect((await importCsv(program, csv, '?mode=commit&destination=training-maxes')).statusCode).toBe(200);
        expect((await storedMaxes(program)).map((m) => m.lift)).toEqual(['bench-press']);
      });
    });

    // #1169: strength goals upsert by lift too, and the first row wins.
    describe('strength-goal rows spelling one lift differently', () => {
      const goalsCsv = (...rows: string[]) =>
        ['Weight,175,,,', "Today's Date,6/9/2026,,,", 'Lift,Current TM,Intermediate,Advanced,Elite', ...rows].join('\n');
      const SQUATS = goalsCsv('Squat,250,350,,', 'Back Squat,250,400,,');
      const PRESSES = goalsCsv('OH Press,100,150,,', 'OH Press-HV,50,100,,');
      const storedGoals = async (program: string) => {
        const goals = (
          await app.getHttpAdapter().getInstance().inject({
            method: 'GET',
            url: `/programs/${program}/strength-goals`,
            headers: AUTH,
          })
        ).json() as Array<{ lift: string; target: number }>;
        return goals.map((g) => [g.lift, g.target]).sort();
      };
      const keptLift = async (name: string) => {
        const created = await createCustomLift({ name, classification: 'compound' });
        expect(created.statusCode).toBe(201);
        return created.json() as { id: string; name: string };
      };

      it('warns in the preview, naming both spellings', async () => {
        const res = (
          await importCsv('p-goal-collision-preview', SQUATS, '?mode=preview&destination=strength-goals')
        ).json() as ImportPreviewResponse;
        expect(res.preview?.goalSpellingCollisions).toEqual([
          {
            key: 'back-squat',
            label: 'Back Squat',
            rows: [
              { spelling: 'Squat', lift: 'back-squat', value: '350 lbs', rowIndexes: [1] },
              { spelling: 'Back Squat', lift: 'Back Squat', value: '400 lbs', rowIndexes: [2] },
            ],
          },
        ]);
        expect(res.preview).not.toHaveProperty('spellingCollisions');
      });

      it('has no warning for a file with one spelling of each lift', async () => {
        const csv = goalsCsv('Squat,250,350,,', 'Bench P.,185,250,,');
        const res = (await importCsv('p-goal-no-collision', csv, '?mode=preview&destination=strength-goals')).json();
        expect(res.preview).not.toHaveProperty('goalSpellingCollisions');
      });

      it('stores what it always did when nothing is overridden', async () => {
        const program = 'p-goal-unchanged';
        expect((await importCsv(program, SQUATS, '?mode=commit&destination=strength-goals')).statusCode).toBe(200);
        expect(await storedGoals(program)).toEqual([
          ['Back Squat', 400],
          ['back-squat', 350],
        ]);

        const shared = 'p-goal-unchanged-shared';
        expect((await importCsv(shared, PRESSES, '?mode=commit&destination=strength-goals')).statusCode).toBe(200);
        expect(await storedGoals(shared)).toEqual([['overhead-press', 150]]);
      });

      it('previews a kept row under its custom lift, with no warning left', async () => {
        const { id, name } = await keptLift('Squat goal (preview)');
        const res = (
          await importCsv('p-goal-keep-preview', SQUATS, '?mode=preview&destination=strength-goals', {
            liftOverrides: JSON.stringify({ '1': id }),
          })
        ).json() as ImportPreviewResponse;
        expect(res.preview).not.toHaveProperty('goalSpellingCollisions');
        expect(res.preview?.deltas.find((d) => d.rowIndex === 1)).toMatchObject({ key: id, label: name, kind: 'create' });
      });

      it('stores both goals when one row is kept, for rows stored separately', async () => {
        const program = 'p-goal-keep';
        const { id } = await keptLift('Squat goal (kept)');
        const res = await importCsv(program, SQUATS, '?mode=commit&destination=strength-goals', {
          liftOverrides: JSON.stringify({ '1': id }),
        });
        expect(res.statusCode).toBe(200);
        expect(await storedGoals(program)).toEqual(
          [
            ['Back Squat', 400],
            [id, 350],
          ].sort(),
        );
      });

      it('stores both goals when the stored row is kept, so the other takes over the shared lift', async () => {
        const program = 'p-goal-keep-shared';
        const { id } = await keptLift('OH Press goal (kept)');
        const fields = { liftOverrides: JSON.stringify({ '1': id }) };

        const dryRun = (await importCsv(program, PRESSES, '?mode=dry-run&destination=strength-goals', fields)).json();
        expect(dryRun).toMatchObject({ created: 2, skipped: 0 });

        expect((await importCsv(program, PRESSES, '?mode=commit&destination=strength-goals', fields)).statusCode).toBe(200);
        expect(await storedGoals(program)).toEqual(
          [
            ['overhead-press', 100],
            [id, 150],
          ].sort(),
        );
      });

      it('still ignores liftOverrides for training maxes', async () => {
        const program = 'p-goal-tm-overrides';
        const csv = ['Date Updated,Lift,Weight', '1/1/2026,Bench P.,200'].join('\n');
        const fields = { liftOverrides: JSON.stringify({ '1': 'not-a-lift' }) };
        const preview = (await importCsv(program, csv, '?mode=preview&destination=training-maxes', fields)).json();
        expect(preview.preview.deltas.map((d: { key: string }) => d.key)).toEqual(['bench-press']);
        expect((await importCsv(program, csv, '?mode=commit&destination=training-maxes', fields)).statusCode).toBe(200);
        const maxes = (
          await app.getHttpAdapter().getInstance().inject({
            method: 'GET',
            url: `/programs/${program}/training-maxes`,
            headers: AUTH,
          })
        ).json() as Array<{ lift: string }>;
        expect(maxes.map((m) => m.lift)).toEqual(['bench-press']);
      });

      it('still ignores liftOverrides for program specs', async () => {
        // A program-spec commit needs a custom program, which this shared id is.
        const program = UUID_PROGRAM;
        const fields = { liftOverrides: JSON.stringify({ '1': 'not-a-lift' }) };
        const query = 'destination=program-spec';
        const plain = (await importCsv(program, SPEC_CSV, `?mode=preview&${query}`)).json();
        const overridden = (await importCsv(program, SPEC_CSV, `?mode=preview&${query}`, fields)).json();
        expect(plain.preview.deltas.length).toBeGreaterThan(0);
        expect(overridden.preview.deltas).toEqual(plain.preview.deltas);

        const commit = await importCsv(program, SPEC_CSV, `?mode=commit&${query}`, fields);
        expect(commit.statusCode).toBe(200);
        const repeat = (await importCsv(program, SPEC_CSV, `?mode=preview&${query}`)).json();
        expect(repeat.preview.deltas.map((d: { key: string }) => d.key)).toEqual(
          plain.preview.deltas.map((d: { key: string }) => d.key),
        );
        expect(repeat.preview.deltas.every((d: { kind: string }) => d.kind === 'skip')).toBe(true);
      });

      it('rejects a goal override whose lift no longer exists, on preview, dry run and commit', async () => {
        const program = 'p-goal-dead-override';
        const fields = { liftOverrides: JSON.stringify({ '1': 'deleted-custom-lift-id' }) };

        const preview = (await importCsv(program, SQUATS, '?mode=preview&destination=strength-goals', fields)).json();
        expect(preview.preview).toBeNull();
        expect(preview.errors).toEqual([expect.objectContaining({ row: 1, code: 'unrecognized-lift' })]);

        for (const mode of ['dry-run', 'commit']) {
          const res = await importCsv(program, SQUATS, `?mode=${mode}&destination=strength-goals`, fields);
          expect(res.statusCode).toBe(400);
          expect(res.json().errors).toEqual([expect.objectContaining({ row: 1, code: 'unrecognized-lift' })]);
        }
        expect(await storedGoals(program)).toEqual([]);
      });

      it('rejects a malformed liftOverrides field on a goal preview', async () => {
        const res = await importCsv('p-goal-bad-overrides', SQUATS, '?mode=preview&destination=strength-goals', {
          liftOverrides: '[1]',
        });
        expect(res.statusCode).toBe(400);
      });
    });

    // #914: the slot map used for training-maxes preview/commit is now built fresh
    // per request from DEFAULT_SLOT_MAP + the user's custom lifts too (previously
    // only lift-records was custom-lift-aware, #911) — a CSV row whose raw text
    // matches an existing custom lift's name resolves to that lift's id instead of
    // passing through as raw display text. buildTrainingMaxPreview's delta `key`
    // carries the resolved `lift` value, so asserting on it proves resolution
    // without needing a separate read endpoint; `label` carries the name (#1125).
    it('resolves an existing custom lift by name for a training-maxes import', async () => {
      const created = await createCustomLift({
        name: 'TM Import Custom Lift',
        classification: 'compound',
      });
      expect(created.statusCode).toBe(201);
      const { id: customLiftId } = created.json();

      const CUSTOM_LIFT_TM_CSV = [
        'Date Updated,Lift,Weight',
        '12/29/2025,TM Import Custom Lift,90',
      ].join('\n');
      const res = (
        await importCsv(
          'p3-custom-lift-tm-preview',
          CUSTOM_LIFT_TM_CSV,
          '?mode=preview&destination=training-maxes',
        )
      ).json();
      expect(res.errors).toEqual([]);
      expect(res.preview).not.toBeNull();
      expect(res.preview.deltas).toHaveLength(1);
      expect(res.preview.deltas[0]).toMatchObject({
        kind: 'create',
        key: customLiftId,
        label: 'TM Import Custom Lift',
      });
    });

    // Same as above, for strength-goals.
    it('resolves an existing custom lift by name for a strength-goals import', async () => {
      const created = await createCustomLift({
        name: 'Goal Import Custom Lift',
        classification: 'compound',
      });
      expect(created.statusCode).toBe(201);
      const { id: customLiftId } = created.json();

      const CUSTOM_LIFT_GOALS_CSV = [
        'Weight,175,,,',
        'Start Date,10/24/2022,,,',
        "Today's Date,6/9/2026,,,",
        'Lift,Current TM,Intermediate,Advanced,Elite',
        'Goal Import Custom Lift,90,105,131.25,157.5',
      ].join('\n');
      const res = (
        await importCsv(
          'p3-custom-lift-goals-preview',
          CUSTOM_LIFT_GOALS_CSV,
          '?mode=preview&destination=strength-goals',
        )
      ).json();
      expect(res.errors).toEqual([]);
      expect(res.preview).not.toBeNull();
      expect(res.preview.deltas).toHaveLength(1);
      expect(res.preview.deltas[0]).toMatchObject({
        kind: 'create',
        key: customLiftId,
        label: 'Goal Import Custom Lift',
      });
    });

    // #914: this splitDest interaction was the second trigger discovered for this
    // issue (see effective-slot-map.util.ts's doc comment) — a splitDest commit
    // partitions a 1RM-noted lift-records row into a training-max write already
    // keyed by the row's resolved custom-lift id (lift-records has been
    // custom-lift-aware since #911). Before #914, a *separate* direct
    // training-maxes import of the same lift by display name would key it
    // differently (raw display text, since validateTrainingMaxImport wasn't yet
    // custom-lift-aware) — creating a duplicate entry instead of updating the one
    // the splitDest commit already wrote. Both paths must now agree.
    it('keys a splitDest training max the same way a direct training-maxes import of the same custom lift would', async () => {
      const program = 'p3-split-tm-custom-lift-parity';
      const created = await createCustomLift({
        name: 'Custom Front Squat',
        classification: 'compound',
      });
      expect(created.statusCode).toBe(201);
      const { id: customLiftId } = created.json();

      // Step 1: a splitDest lift-records commit with a 1RM-noted row for the
      // custom lift — partitions into training-maxes, keyed by the row's
      // already-resolved custom-lift id.
      const SPLIT_CUSTOM_LIFT_CSV = [
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-01,Custom Front Squat,1,300,1,1RM Test',
      ].join('\n');
      const splitRes = (
        await importCsv(
          program,
          SPLIT_CUSTOM_LIFT_CSV,
          '?mode=commit&destination=lift-records&splitDest=1',
        )
      ).json();
      expect(splitRes.split).toMatchObject({ destination: 'training-maxes', created: 1 });

      // Step 2: a direct training-maxes import naming the SAME custom lift by its
      // display name, with a different weight — must UPDATE the entry the
      // splitDest commit already created (same key), not create a second,
      // differently-keyed one.
      const DIRECT_TM_CSV = ['Date Updated,Lift,Weight', '1/2/2026,Custom Front Squat,315'].join('\n');
      const directRes = (
        await importCsv(program, DIRECT_TM_CSV, '?mode=commit&destination=training-maxes')
      ).json();
      expect(directRes).toMatchObject({ created: 0, updated: 1 });

      // Exactly one training max exists for this program, keyed by the custom
      // lift's id, holding the direct import's weight (315) — proving both paths
      // resolved to the same key rather than creating two entries.
      const maxes = (
        await app.getHttpAdapter().getInstance().inject({
          method: 'GET',
          url: `/programs/${program}/training-maxes`,
          headers: AUTH,
        })
      ).json() as Array<{ lift: string; weight: number }>;
      expect(maxes).toHaveLength(1);
      expect(maxes[0]).toMatchObject({ lift: customLiftId, weight: 315 });
    });

    it('excludes rows whose natural key matches excludeKeys', async () => {
      // Natural key for LIFT_CSV row: macrocycleNum:workoutNum:YYYYMMDD:lift:setNum
      // = 1:1:20260101:bench-press:1 (date joined the key in issue #884)
      const res = (
        await importCsv(
          'p3-lr-exclude',
          LIFT_CSV,
          '?mode=commit&destination=lift-records',
          { excludeKeys: JSON.stringify(['1:1:20260101:bench-press:1']) },
        )
      ).json();
      // Row was excluded — nothing created and nothing skipped
      expect(res.created).toBe(0);
      expect(res.skipped).toBe(0);
      expect(res.batchId).toBeTruthy();
      // The excluded row never reaches the classification pass, so it has no
      // skip detail entry either — excluded is not the same thing as skipped.
      expect(res.skippedDetail).toEqual([]);
    });

    // #1122: each destination's delta key has its own shape, and the wizard sends
    // it back verbatim. These tests take the key from a real preview rather than
    // spelling it out, so they pin the contract between the two modes.
    describe('excluding a row by the key its preview returned (#1122)', () => {
      const previewDeltas = async (program: string, csv: string, destination: ImportKind) => {
        const body = (
          await importCsv(program, csv, `?mode=preview&destination=${destination}`)
        ).json() as ImportPreviewResponse;
        expect(body.errors).toEqual([]);
        return body.preview!.deltas;
      };

      const readBack = async <T,>(program: string, resource: string): Promise<T[]> =>
        (
          await app.getHttpAdapter().getInstance().inject({
            method: 'GET',
            url: `/programs/${program}/${resource}`,
            headers: AUTH,
          })
        ).json() as T[];

      type SpecRow = { week: number; offset: number; lift: string; order: number; sets: number };
      const specKey = (r: SpecRow) => `${r.week}:${r.offset}:${r.lift}:${r.order}`;

      const SPEC_HEADER =
        'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation';
      const specCsv = (sets: number) =>
        [
          SPEC_HEADER,
          // Two rows share a lift, so excluding one by its key can't be mistaken
          // for excluding by lift name.
          `1,0,Bench P.,2.5,1,${sets},8,TRUE,.6,0.05,Band Flye`,
          `2,0,Bench P.,2.5,1,${sets},8,TRUE,.6,0.05,Band Flye`,
          `1,2,Squat,5,1,${sets},8,TRUE,.6,0.05,Band Flye`,
        ].join('\n');

      it('omits only the excluded program-spec row from the stored spec', async () => {
        const program = UUID_PROGRAM;
        const deltas = await previewDeltas(program, specCsv(3), 'program-spec');
        expect(deltas).toHaveLength(3);
        const excluded = deltas.find((d) => d.label.startsWith('Week 2'))!;

        const res = await importCsv(program, specCsv(3), '?mode=commit&destination=program-spec', {
          excludeKeys: JSON.stringify([excluded.key]),
        });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ created: 2, updated: 0, skipped: 0 });

        const stored = await readBack<SpecRow>(program, 'spec');
        expect(stored.map(specKey).sort()).toEqual(
          deltas
            .map((d) => d.key)
            .filter((k) => k !== excluded.key)
            .sort(),
        );
      });

      it('leaves a stored program-spec row unchanged when its update is excluded', async () => {
        const program = UUID_PROGRAM;
        await importCsv(program, specCsv(3), '?mode=commit&destination=program-spec');

        const deltas = await previewDeltas(program, specCsv(5), 'program-spec');
        expect(deltas.map((d) => d.kind)).toEqual(['update', 'update', 'update']);
        const excluded = deltas.find((d) => d.label.startsWith('Week 2'))!;

        const res = await importCsv(program, specCsv(5), '?mode=commit&destination=program-spec', {
          excludeKeys: JSON.stringify([excluded.key]),
        });
        expect(res.json()).toMatchObject({ created: 0, updated: 2, skipped: 0 });

        const stored = await readBack<SpecRow>(program, 'spec');
        const setsByKey = Object.fromEntries(stored.map((r) => [specKey(r), r.sets]));
        expect(setsByKey).toEqual(
          Object.fromEntries(deltas.map((d) => [d.key, d.key === excluded.key ? 3 : 5])),
        );
      });

      it('omits only the excluded training max', async () => {
        const program = 'p1122-tm-exclude';
        const csv = ['Date Updated,Lift,Weight', '12/29/2025,Bench P.,182.5', '12/29/2025,Squat,300'].join('\n');
        const deltas = await previewDeltas(program, csv, 'training-maxes');
        expect(deltas.map((d) => d.key).sort()).toEqual(['back-squat', 'bench-press']);

        const res = await importCsv(program, csv, '?mode=commit&destination=training-maxes', {
          excludeKeys: JSON.stringify(['bench-press']),
        });
        expect(res.json()).toMatchObject({ created: 1 });

        const stored = await readBack<{ lift: string }>(program, 'training-maxes');
        expect(stored.map((m) => m.lift)).toEqual(['back-squat']);
      });

      it('omits only the excluded strength goal', async () => {
        const program = 'p1122-sg-exclude';
        const deltas = await previewDeltas(program, GOALS_CSV, 'strength-goals');
        expect(deltas.map((d) => d.key)).toContain('bench-press');

        const res = await importCsv(program, GOALS_CSV, '?mode=commit&destination=strength-goals', {
          excludeKeys: JSON.stringify(['bench-press']),
        });
        expect(res.statusCode).toBe(200);

        const stored = await readBack<{ lift: string }>(program, 'strength-goals');
        const storedLifts = stored.map((g) => g.lift);
        expect(storedLifts).not.toContain('bench-press');
        expect(storedLifts).toContain('back-squat');
      });
    });

    it('routes 1RM rows to training-maxes without double-writing them as lift-records', async () => {
      const res = (
        await importCsv(
          'p3-lr-split',
          SPLIT_CSV,
          '?mode=commit&destination=lift-records&splitDest=1',
        )
      ).json();
      // Only the Bench P. row goes to lift-records; Squat 1RM goes to training-maxes only
      expect(res.created).toBe(1);
      expect(res.split).toMatchObject({ destination: 'training-maxes', created: 1 });
      expect(res.skippedDetail).toEqual([]);

      // Re-commit: Bench P. lift-record is skipped; Squat TM is also skipped — not created again
      const reCommit = (
        await importCsv(
          'p3-lr-split',
          SPLIT_CSV,
          '?mode=commit&destination=lift-records&splitDest=1',
        )
      ).json();
      expect(reCommit.skipped).toBe(1); // Bench P. as lift-record
      expect(reCommit.split).toMatchObject({ destination: 'training-maxes', skipped: 1 });
      // Squat was split away before reaching the lift-records commit path, so Bench
      // P. is the only (and thus row-1) entry in the batch skippedDetail reports
      // against — see ImportCommitResponse.skippedDetail on row numbering after
      // splitDest/excludeKeys filtering.
      expect(reCommit.skippedDetail).toEqual([
        {
          row: 1,
          naturalKey: '1:1:20260101:bench-press:1',
          label: 'Bench Press · macrocycle 1 workout 1 set 1 (20260101)',
        },
      ]);
    });

    it('undoes a created lift-record by deleting it', async () => {
      const commitRes = (
        await importCsv('p3-undo-lr', LIFT_CSV, '?mode=commit&destination=lift-records')
      ).json();
      expect(commitRes.created).toBe(1);
      const { batchId } = commitRes;

      const undoRes = (await undoImport('p3-undo-lr', batchId)).json();
      expect(undoRes.restored).toBe(1);
      expect(undoRes.skipped).toBe(0);
      expect(undoRes.flagged).toEqual([]);

      // After undo the row is gone — re-commit creates it again instead of skipping
      const reCommit = (
        await importCsv('p3-undo-lr', LIFT_CSV, '?mode=commit&destination=lift-records')
      ).json();
      expect(reCommit.created).toBe(1);
    });

    // #1739: undo deletes the rows it created, which can leave a row it can't restore alone in its
    // group. The row is flagged, as the update it can't undo is.
    it('flags a program-spec row an undo leaves alone in its group', async () => {
      const program = UUID_PROGRAM;
      const header = 'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation,Group';
      const commit = async (...rows: string[]) =>
        (await importCsv(program, [header, ...rows].join('\n'), '?mode=commit&destination=program-spec')).json();
      await commit('1,0,Squat,5,1,3,8,TRUE,.6,0.05,Band Flye,');
      const grouped = await commit('1,0,Squat,5,1,3,8,TRUE,.6,0.05,Band Flye,A', '1,0,Bench P.,2.5,2,3,8,TRUE,.6,0.05,Band Flye,A');
      expect(grouped).toMatchObject({ created: 1, updated: 1 });

      const undo = (await undoImport(program, grouped.batchId)).json();

      expect(undo).toMatchObject({ restored: 1, skipped: 1 });
      const [updated, alone] = undo.flagged;
      expect(updated.reason).toBe('program-spec row updates cannot be undone automatically');
      expect(alone).toEqual({
        key: updated.key,
        reason:
          'Week 1, offset 0: group A has only one lift. A group needs two or more: two make a superset, three or more a circuit. ' +
          'Undo deleted the rows grouped with it: edit the program to group it again or clear its group.',
      });
      expect(undo.flagged).toHaveLength(2);
    });

    // #1739: a partial file can re-letter one of a stored pair. The file's own groups are whole,
    // but the stored partner is left alone, which the commit refuses; the preview and the dry run
    // say so first, against the program's stored rows.
    it('reports at preview and dry run a stored group a partial program-spec file leaves with one row', async () => {
      const program = UUID_PROGRAM;
      const header = 'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation,Group';
      const csv = (...rows: string[]) => [header, ...rows].join('\n');
      const stored = await importCsv(
        program,
        csv('1,0,Squat,5,1,3,8,TRUE,.6,0.05,Band Flye,A', '1,0,Bench P.,2.5,2,3,8,TRUE,.6,0.05,Band Flye,A'),
        '?mode=commit&destination=program-spec',
      );
      expect(stored.statusCode).toBe(200);
      const partial = csv('1,0,Squat,5,1,3,8,TRUE,.6,0.05,Band Flye,B', '1,0,Deadlift,5,3,3,8,TRUE,.6,0.05,Band Flye,B');
      const error = {
        row: 1,
        field: 'group',
        code: 'group-too-small',
        message: 'Week 1, offset 0: group A has only one lift. A group needs two or more: two make a superset, three or more a circuit.',
      };

      const preview = (await importCsv(program, partial, '?mode=preview&destination=program-spec')).json();
      expect(preview.errors).toEqual([error]);
      expect(preview.preview).toBeNull();

      const dryRun = await importCsv(program, partial, '?mode=dry-run&destination=program-spec');
      expect(dryRun.statusCode).toBe(400);
      expect(dryRun.json().errors).toEqual([error]);
    });

    // #2697: a file's Warm-Up Of column stores what every row's warm-ups are of, and its Warm-Up %
    // reads named ramps and sets with reps. A file without the column keeps the stored basis, and a
    // partial file that would leave the program's rows on two bases is refused.
    it('stores Warm-Up Of from a file, keeps it without the column, and refuses a file that would split it', async () => {
      const program = UUID_PROGRAM;
      const header = 'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation';
      const stored = await importCsv(
        program,
        [
          `${header},Warm-Up Of`,
          '1,0,Squat,5,1,3,8,TRUE,"40x5, 50x4, 60x3",0.05,,training max',
          '1,0,Bench P.,2.5,2,3,8,TRUE,Medium,0.05,,training max',
        ].join('\n'),
        '?mode=commit&destination=program-spec',
      );
      expect(stored.statusCode).toBe(200);
      const spec = async () =>
        (
          await app.getHttpAdapter().getInstance().inject({ method: 'GET', url: `/programs/${program}/spec`, headers: AUTH })
        ).json() as Array<{ lift: string; warmUpPct: string; warmUpBasis?: string }>;
      expect((await spec()).map((r) => [r.lift, r.warmUpPct, r.warmUpBasis])).toEqual([
        ['Squat', '40x5, 50x4, 60x3', 'training_max'],
        ['Bench P.', 'Medium', 'training_max'],
      ]);

      const kept = await importCsv(program, [header, '1,0,Squat,5,1,4,8,TRUE,Heavy,0.05,'].join('\n'), '?mode=commit&destination=program-spec');
      expect(kept.statusCode).toBe(200);
      expect((await spec()).map((r) => r.warmUpBasis)).toEqual(['training_max', 'training_max']);

      const split = await importCsv(
        program,
        [`${header},Warm-Up Of`, '1,0,Squat,5,1,4,8,TRUE,Heavy,0.05,,top set'].join('\n'),
        '?mode=commit&destination=program-spec',
      );
      expect(split.statusCode).toBe(400);
      expect(split.json().errors).toEqual([expect.objectContaining({ row: 1, field: 'warmUpBasis', code: 'warm-up-of-mismatch' })]);
    });

    it('undoes an updated training max by restoring the prior weight', async () => {
      const program = 'p3-undo-tm';
      await importCsv(program, TM_CSV, '?mode=commit&destination=training-maxes');

      const TM_CSV_185 = ['Date Updated,Lift,Weight', '1/2/2026,Bench P.,185'].join('\n');
      const updateRes = (
        await importCsv(program, TM_CSV_185, '?mode=commit&destination=training-maxes')
      ).json();
      expect(updateRes.updated).toBe(1);
      const { batchId } = updateRes;

      const undoRes = (await undoImport(program, batchId)).json();
      expect(undoRes.restored).toBe(1);
      expect(undoRes.skipped).toBe(0);

      const maxes = (
        await app.getHttpAdapter().getInstance().inject({
          method: 'GET',
          url: `/programs/${program}/training-maxes`,
          headers: AUTH,
        })
      ).json() as Array<{ lift: string; weight: number }>;
      const byLift = Object.fromEntries(maxes.map((m) => [m.lift, m.weight]));
      expect(byLift['bench-press']).toBe(182.5); // restored to the value before the update
    });

    // #1405: once the wizard is gone, the import is found through the list and undone from there.
    it('lists a training-maxes import and undoes it from the list, restoring the prior maxes', async () => {
      const program = 'p1405-list-undo-tm';
      const inject = (method: 'GET' | 'POST', url: string) =>
        app.getHttpAdapter().getInstance().inject({ method, url, headers: AUTH });
      const listTm = async () =>
        (await inject('GET', `/programs/${program}/import/batches?destination=training-maxes`)).json() as Array<{
          id: string;
          program: string;
          createdAt: string;
          lifts: string[];
        }>;
      const readMaxes = async () =>
        Object.fromEntries(
          ((await inject('GET', `/programs/${program}/training-maxes`)).json() as Array<{ lift: string; weight: number }>).map(
            (m) => [m.lift, m.weight],
          ),
        );

      await importCsv(program, TM_CSV, '?mode=commit&destination=training-maxes');
      const before = await readMaxes();
      expect(before).toEqual({ 'bench-press': 182.5 });

      const update = (
        await importCsv(
          program,
          ['Date Updated,Lift,Weight', '1/2/2026,Bench P.,185', '1/2/2026,Squat,300'].join('\n'),
          '?mode=commit&destination=training-maxes',
        )
      ).json();
      expect(update).toMatchObject({ created: 1, updated: 1 });

      // Both imports are listed. Their order isn't asserted: two commits can share a millisecond.
      const listed = await listTm();
      expect(listed).toHaveLength(2);
      const listedUpdate = listed.find((b) => b.id === update.batchId);
      expect(listedUpdate).toMatchObject({ program, createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });
      const earlier = listed.find((b) => b.id !== update.batchId);
      // Each names the lifts whose maxes it wrote, sorted, as the maxes store them (#3302).
      expect(earlier?.lifts).toEqual(['bench-press']);
      expect(listedUpdate?.lifts).toEqual([...Object.keys(await readMaxes())].sort());
      // A training-maxes import touches no macrocycle, so the lift-records list doesn't show it.
      expect((await inject('GET', `/programs/${program}/import/batches`)).json()).toEqual([]);

      const undo = (await undoImport(program, listedUpdate?.id ?? '')).json();
      // One max it created is removed; the one it updated is put back (#3460).
      expect(undo).toMatchObject({ batchId: update.batchId, restored: 2, removed: 1, skipped: 0, flagged: [] });
      expect(await readMaxes()).toEqual(before);
      // Undone, it leaves the list.
      expect((await listTm()).map((b) => b.id)).toEqual([earlier?.id]);
    });

    it('refuses a list destination other than lift-records or training-maxes', async () => {
      const res = await app.getHttpAdapter().getInstance().inject({
        method: 'GET',
        url: '/programs/p1405-bad-destination/import/batches?destination=strength-goals',
        headers: AUTH,
      });
      expect(res.statusCode).toBe(400);
    });

    it('skips undo and flags when a training max was modified after the import', async () => {
      const program = 'p3-undo-tm-guard';
      // Step 1: create at 182.5
      await importCsv(program, TM_CSV, '?mode=commit&destination=training-maxes');
      // Step 2: update to 185 — this is the batch we will try to undo
      const TM_CSV_185 = ['Date Updated,Lift,Weight', '1/2/2026,Bench P.,185'].join('\n');
      const updateRes = (
        await importCsv(program, TM_CSV_185, '?mode=commit&destination=training-maxes')
      ).json();
      const batchId = updateRes.batchId;
      // Step 3: update to 190 — now the current value (190) no longer matches what
      // batchId wrote (185), so the post-edit guard must fire on undo
      const TM_CSV_190 = ['Date Updated,Lift,Weight', '1/3/2026,Bench P.,190'].join('\n');
      await importCsv(program, TM_CSV_190, '?mode=commit&destination=training-maxes');

      const undoRes = (await undoImport(program, batchId)).json();
      expect(undoRes.restored).toBe(0);
      expect(undoRes.skipped).toBe(1);
      expect(undoRes.flagged).toHaveLength(1);
      expect(undoRes.flagged[0].key).toBe('bench-press');
      expect(undoRes.flagged[0].reason).toContain('modified after import');
    });

    // #1148: the 1RM split writes training maxes under a lift-records batch, and undo used to
    // treat their keys as set keys, leaving the maxes in place.
    it('undoes the training maxes a 1RM split created or updated', async () => {
      const program = 'p1148-undo-split';
      await importCsv(program, TM_CSV, '?mode=commit&destination=training-maxes');
      const readMaxes = async () =>
        Object.fromEntries(
          (
            (
              await app.getHttpAdapter().getInstance().inject({
                method: 'GET',
                url: `/programs/${program}/training-maxes`,
                headers: AUTH,
              })
            ).json() as Array<{ lift: string; weight: number }>
          ).map((m) => [m.lift, m.weight]),
        );

      const commitRes = (
        await importCsv(
          program,
          [
            'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
            // Remapped on Review, so it reaches the split as a deadlift (#1159).
            '5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,300,1,1RM Test',
            '5-3-1,1,1,2026-01-01,Bench P.,1,200,1,1RM Test',
            '5-3-1,1,1,2026-01-01,Squat,1,250,1,1RM Test',
            '5-3-1,1,1,2026-01-01,Bench P.,2,150,5,',
          ].join('\n'),
          '?mode=commit&destination=lift-records&splitDest=1',
          { liftOverrides: JSON.stringify({ '1': 'Deadlift' }) },
        )
      ).json();
      expect(commitRes).toMatchObject({ created: 1, split: { created: 2, updated: 1 } });
      expect(await readMaxes()).toEqual({ 'bench-press': 200, 'back-squat': 250, deadlift: 300 });

      // Three training maxes and the one set.
      const undoRes = (await undoImport(program, commitRes.batchId)).json();
      expect(undoRes).toMatchObject({ restored: 4, skipped: 0, flagged: [] });
      expect(await readMaxes()).toEqual({ 'bench-press': 182.5 });
    });

    // #1235: a number stored before #1224 checked its range, or put back by
    // macrocycle_renumber_reverse(), can be negative. Undo read such keys as training maxes,
    // left the set in place and deleted the batch.
    it('undoes a set and a legacy row on a negative macrocycle number', async () => {
      const program = 'p1235-undo-negative';
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      const date = new Date('2026-03-02T00:00:00.000Z');
      await repos.macrocycle.create({ program, macrocycleNum: -2, startDate: date, status: 'completed', origin: 'legacy' });
      await repos.liftRecord.appendLiftRecords(program, [
        { program, macrocycleNum: -2, workoutNum: 1, date, lift: 'Bench Press', setNum: 1, weight: 200, reps: 5, notes: '' },
      ]);
      const batchId = 'batch-1235';
      await repos.importBatch.save({
        id: batchId,
        userId,
        program,
        destination: 'lift-records',
        createdAt: date,
        preImage: {
          '-2:1:20260302:Bench Press:1': { kind: 'created', wrote: { weight: 200, reps: 5, notes: '' } },
          'macrocycle-row:-2': { kind: 'created', wrote: { macrocycleNum: -2 } },
        },
      });

      const undoRes = (await undoImport(program, batchId)).json();
      expect(undoRes).toMatchObject({ restored: 1, skipped: 0, flagged: [] });
      expect(await repos.liftRecord.getAllLiftRecords(program)).toEqual([]);
      expect(await repos.macrocycle.list(program)).toEqual([]);
    });
  });

  // A commit must work however many rows were remapped or excluded (#1121). In the
  // query string, about 300 remapped rows overran Node's 16 KB header limit. inject()
  // never goes through Node's HTTP parser, so these use a real socket and the real
  // client: anything else would pass with the bug still present.
  describe('commit options sent through the real client (#1121)', () => {
    const REQUEST_TIMEOUT_MS = 60_000;
    const HEADER = 'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes';
    const setNums = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => i + 1);
    const csvFile = (lift: string) =>
      new File(
        [[HEADER, ...setNums.map((n) => `5-3-1,1,1,2026-01-01,${lift},${n},180,5,`)].join('\n')],
        'upload.csv',
        { type: 'text/csv' },
      );

    let client: ReturnType<typeof createApiClient>;

    beforeAll(async () => {
      await app.listen(0, '127.0.0.1');
      client = createApiClient({
        baseUrl: await app.getUrl(),
        getAuthHeaders: async () => AUTH,
        requestTimeoutMs: REQUEST_TIMEOUT_MS,
      });
    });

    it(`commits with ${MAX_IMPORT_ROWS} liftOverrides entries`, async () => {
      const created = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: '/lifts/custom',
        headers: { 'content-type': 'application/json', ...AUTH },
        payload: JSON.stringify({ name: 'Bulk Remap Lift', classification: 'accessory' }),
      });
      expect(created.statusCode).toBe(201);
      const { id: customLiftId } = created.json() as { id: string };

      const result = await client.commitImport(
        'p1121-overrides',
        csvFile('NOT_IN_SLOT_MAP'),
        'lift-records',
        { liftOverrides: Object.fromEntries(setNums.map((n) => [n, customLiftId])) },
      );

      expect(result).toMatchObject({ ok: true, data: { created: MAX_IMPORT_ROWS } });
    }, REQUEST_TIMEOUT_MS);

    it(`commits with ${MAX_IMPORT_ROWS} excludeKeys entries, honouring every one`, async () => {
      const result = await client.commitImport(
        'p1121-excludes',
        csvFile('Bench P.'),
        'lift-records',
        { excludeKeys: setNums.map((n) => `1:1:20260101:bench-press:${n}`) },
      );

      // Dropping the keys would show as 5,000 created rather than a failure.
      expect(result).toMatchObject({ ok: true, data: { created: 0 } });
    }, REQUEST_TIMEOUT_MS);
  });

  describe('commit options in the request body (#1121)', () => {
    const COMMIT = '?mode=commit&destination=lift-records';

    // The caps the form reader took over from req.file() on this endpoint.
    it('rejects an oversize file with 413', async () => {
      const res = await importCsv(
        'p1121-oversize-file',
        LIFT_CSV + '\n' + 'x'.repeat(MAX_IMPORT_FILE_BYTES),
        COMMIT,
      );
      expect(res.statusCode).toBe(413);
    });

    it('rejects a form with no file with 400', async () => {
      const boundary = '----SmartImportBoundary';
      const res = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/p1121-no-file/import${COMMIT}`,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, ...AUTH },
        payload: [
          `--${boundary}`,
          'Content-Disposition: form-data; name="excludeKeys"',
          '',
          '[]',
          `--${boundary}--`,
        ].join('\r\n'),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe('No file uploaded');
    });

    describe('form field count (#1146)', () => {
      const fieldsOf = (n: number) =>
        Object.fromEntries(Array.from({ length: n }, (_, i) => [`extra${i}`, 'x']));

      it.each(['fields-first', 'file-first'] as const)(
        'rejects too many fields with 413, %s',
        async (order) => {
          const res = await importCsv('p1146-many-fields', LIFT_CSV, COMMIT, fieldsOf(50), order);
          expect(res.statusCode).toBe(413);
        },
      );

      it('counts a repeated field name each time it is sent', async () => {
        const repeated = Array.from({ length: 50 }, () => ['notes', '1'] as [string, string]);
        const res = await importCsv('p1146-repeated-field', LIFT_CSV, COMMIT, repeated);
        expect(res.statusCode).toBe(413);
      });

      it('commits with both excludeKeys and liftOverrides', async () => {
        const res = await importCsv('p1146-both-fields', LIFT_CSV, COMMIT, {
          excludeKeys: JSON.stringify(['1:1:20260101:bench-press:1']),
          liftOverrides: JSON.stringify({ '1': 'bench-press' }),
        });
        expect(res.statusCode).toBe(200);
      });
    });

    it('reads a field sent after the file', async () => {
      const res = await importCsv(
        'p1121-field-after-file',
        LIFT_CSV,
        COMMIT,
        { excludeKeys: JSON.stringify(['1:1:20260101:bench-press:1']) },
        'file-first',
      );
      expect(res.statusCode).toBe(200);
      expect(res.json().created).toBe(0);
    });

    it('accepts a field larger than the 1 MiB multipart default', async () => {
      const unmatchedKeys = Array.from({ length: 5_000 }, (_, i) => `${'x'.repeat(300)}${i}`);
      const excludeKeys = JSON.stringify(['1:1:20260101:bench-press:1', ...unmatchedKeys]);
      expect(excludeKeys.length).toBeGreaterThan(1024 * 1024);

      const res = await importCsv('p1121-large-field', LIFT_CSV, COMMIT, { excludeKeys });

      expect(res.statusCode).toBe(200);
      expect(res.json().created).toBe(0);
    });

    // A cut-off exclusion list must never commit the rows it no longer names.
    it('rejects a field over the limit with 413 and writes nothing', async () => {
      const program = 'p1121-oversize-field';
      const excludeKeys = JSON.stringify([
        '1:1:20260101:bench-press:1',
        'x'.repeat(MAX_IMPORT_FILE_BYTES),
      ]);

      const res = await importCsv(program, LIFT_CSV, COMMIT, { excludeKeys });
      expect(res.statusCode).toBe(413);

      const retry = await importCsv(program, LIFT_CSV, COMMIT);
      expect(retry.json().created).toBe(1);
    });

    // Reading the whole form now reaches a part req.file() never looked at, and
    // multipart's limit error must surface as itself rather than as a 500.
    it('rejects a second file with 413', async () => {
      const boundary = '----SmartImportBoundary';
      const filePart = [
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="upload.csv"',
        'Content-Type: text/csv',
        '',
        LIFT_CSV,
      ];
      const res = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/p1121-two-files/import${COMMIT}`,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, ...AUTH },
        payload: [...filePart, ...filePart, `--${boundary}--`].join('\r\n'),
      });
      expect(res.statusCode).toBe(413);
    });

    it.each([
      ['excludeKeys', 'not json'],
      ['excludeKeys', '"a-string"'],
      ['excludeKeys', '[1]'],
      ['liftOverrides', 'not json'],
      ['liftOverrides', '["bench-press"]'],
      ['liftOverrides', 'null'],
      ['liftOverrides', '{"1":2}'],
    ])('rejects %s=%s with 400 and writes nothing', async (name, value) => {
      const program = `p1121-bad-${name}-${encodeURIComponent(value)}`;

      const res = await importCsv(program, LIFT_CSV, COMMIT, { [name]: value });
      expect(res.statusCode).toBe(400);

      const retry = await importCsv(program, LIFT_CSV, COMMIT);
      expect(retry.json().created).toBe(1);
    });

    // A browser tab opened before this change still sends these in the URL. Ignoring
    // them would commit the rows that tab's user excluded, so it is told to reload.
    it.each([
      ['excludeKeys', '1:1:20260101:bench-press:1'],
      ['liftOverrides', '{"1":"bench-press"}'],
    ])('rejects %s in the query string and writes nothing', async (name, value) => {
      const program = `p1121-legacy-${name}`;

      const res = await importCsv(
        program,
        LIFT_CSV,
        `${COMMIT}&${name}=${encodeURIComponent(value)}`,
      );
      expect(res.statusCode).toBe(400);
      expect(res.json().errors[0].message).toMatch(/reload/i);

      const retry = await importCsv(program, LIFT_CSV, COMMIT);
      expect(retry.json().created).toBe(1);
    });
  });

  // csv-parse's error for a short row used to reach the client as a 500 (#1497).
  describe('a file whose rows have different numbers of cells', () => {
    const RAGGED_CSV = [
      'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
      '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,',
      '5-3-1,1,1,2026-01-01,Bench P.,2,180',
    ].join('\n');
    const MESSAGE =
      'Line 3 has 7 cells, but the first row has 9. Every row of the file needs the same number of cells.';

    it.each(['?mode=preview', '?mode=commit&destination=lift-records', '?mode=dry-run&destination=lift-records'])(
      'is a 400 naming the line from import%s',
      async (query) => {
        const res = await importCsv('p1497-ragged', RAGGED_CSV, query);
        expect(res.statusCode).toBe(400);
        expect(res.json().message).toBe(MESSAGE);
      },
    );

    it('is a 400 naming the line from import/suggestions', async () => {
      const prior = process.env.IMPORT_ASSIGN_ENABLED;
      process.env.IMPORT_ASSIGN_ENABLED = 'true';
      try {
        const res = await importCsv('p1497-ragged', RAGGED_CSV, '/suggestions');
        expect(res.statusCode).toBe(400);
        expect(res.json().message).toBe(MESSAGE);
      } finally {
        if (prior === undefined) delete process.env.IMPORT_ASSIGN_ENABLED;
        else process.env.IMPORT_ASSIGN_ENABLED = prior;
      }
    });

    it('is a 400 naming the line from lift-records/import, and writes nothing', async () => {
      const boundary = '----RaggedBoundary';
      const res = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: '/programs/5-3-1/lift-records/import',
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, ...AUTH },
        payload: [
          `--${boundary}`,
          'Content-Disposition: form-data; name="file"; filename="upload.csv"',
          'Content-Type: text/csv',
          '',
          RAGGED_CSV,
          `--${boundary}--`,
        ].join('\r\n'),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe(MESSAGE);

      const records = await app.getHttpAdapter().getInstance().inject({
        method: 'GET',
        url: '/programs/5-3-1/lift-records',
        headers: AUTH,
      });
      expect(records.json()).toEqual([]);
    });

    it('still imports the same file once the short row is filled in', async () => {
      const fixed = RAGGED_CSV.replace(/,180$/, ',180,5,');
      const res = await importCsv('p1497-fixed', fixed, '?mode=commit&destination=lift-records');
      expect(res.statusCode).toBe(200);
      expect(res.json().created).toBe(2);
    });
  });

  describe('dry run (mode=dry-run) matches the commit (#1123)', () => {
    const HEADER = 'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes';
    const LIFTS = 'destination=lift-records&splitDest=1';
    const MAXES = 'destination=training-maxes';

    const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');
    const maxesCsv = (...rows: string[]) => ['Date Updated,Lift,Weight', ...rows].join('\n');

    /**
     * Runs the dry run, then the commit, with the same inputs, and returns the counts
     * both reported. Comparing against a real commit also proves the dry run wrote
     * nothing: a row it had written would come back from the commit as a skip.
     */
    const dryRunThenCommit = async (
      program: string,
      file: string,
      query: string,
      fields: Record<string, string> = {},
    ) => {
      const dryRun = await importCsv(program, file, `?mode=dry-run&${query}`, fields);
      expect(dryRun.statusCode).toBe(200);
      const commit = await importCsv(program, file, `?mode=commit&${query}`, fields);
      expect(commit.statusCode).toBe(200);
      const { destination, created, updated, skipped, changed, split } = commit.json();
      expect(dryRun.json()).toEqual({
        destination,
        created,
        updated,
        skipped,
        ...(changed !== undefined ? { changed } : {}),
        ...(split ? { split } : {}),
      });
      return commit.json();
    };

    // Through the repository: GET lift-records lists only the current macrocycle, which these programs lack.
    const storedRecords = async (program: string) => {
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id: userId, email: 'dev@example.com', provider: 'dev' });
      return repos.liftRecord.getLiftRecords(program, 1);
    };

    it('case 1: an excluded ordinary row is not counted', async () => {
      const res = await dryRunThenCommit(
        'p1123-case1',
        csv('5-3-1,1,1,2026-01-01,Bench P.,1,180,5,', '5-3-1,1,1,2026-01-01,Squat,1,250,5,'),
        LIFTS,
        { excludeKeys: JSON.stringify(['__row_2']) },
      );
      expect(res).toMatchObject({ created: 1, skipped: 0 });
    });

    it('case 2: a row remapped onto another row in the file counts as a skip', async () => {
      const res = await dryRunThenCommit(
        'p1123-case2-file',
        csv('5-3-1,1,1,2026-01-01,Bench P.,1,180,5,', '5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,180,5,'),
        LIFTS,
        { liftOverrides: JSON.stringify({ '2': 'bench-press' }) },
      );
      expect(res).toMatchObject({ created: 1, skipped: 1 });
    });

    it('case 2: a row remapped onto a stored row counts as a skip', async () => {
      const program = 'p1123-case2-stored';
      await importCsv(program, csv('5-3-1,1,1,2026-01-01,Bench P.,1,180,5,'), `?mode=commit&${LIFTS}`);
      const res = await dryRunThenCommit(
        program,
        csv('5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,180,5,'),
        LIFTS,
        { liftOverrides: JSON.stringify({ '1': 'bench-press' }) },
      );
      expect(res).toMatchObject({ created: 0, skipped: 1 });
    });

    it.each([
      ['the second', 2, 180],
      ['the first', 1, 185],
    ])('case 3: excluding %s of two same-key rows writes the other', async (_label, row, weight) => {
      const program = `p1123-case3-${row}`;
      const res = await dryRunThenCommit(
        program,
        csv('5-3-1,1,1,2026-01-01,Bench P.,1,180,5,', '5-3-1,1,1,2026-01-01,Bench P.,1,185,5,'),
        LIFTS,
        { excludeKeys: JSON.stringify([`__row_${row}`]) },
      );
      expect(res).toMatchObject({ created: 1, skipped: 0 });
      const stored = await storedRecords(program);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ lift: 'bench-press', weight });
    });

    it('case 4: a 1RM row counts as a training max only', async () => {
      const res = await dryRunThenCommit(
        'p1123-case4',
        csv('5-3-1,1,1,2026-01-01,Bench P.,1,180,5,', '5-3-1,1,1,2026-01-01,Squat,1,250,1,1RM Test'),
        LIFTS,
      );
      expect(res).toMatchObject({ created: 1, split: { created: 1 } });
    });

    it('case 5: an excluded 1RM row leaves nothing to route', async () => {
      const res = await dryRunThenCommit(
        'p1123-case5',
        csv('5-3-1,1,1,2026-01-01,Bench P.,1,180,5,', '5-3-1,1,1,2026-01-01,Squat,1,250,1,1RM Test'),
        LIFTS,
        { excludeKeys: JSON.stringify(['__row_2']) },
      );
      expect(res).toMatchObject({ created: 1 });
      expect(res.split).toBeUndefined();
    });

    it.each([
      ['with no other 1RM row', ['5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,250,1,1RM Test'], 1],
      [
        'with another 1RM row',
        ['5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,250,1,1RM Test', '5-3-1,1,1,2026-01-01,Bench P.,1,180,1,1RM Test'],
        2,
      ],
    ])('case 6: a remapped 1RM row routes to training maxes %s', async (_label, rows, maxes) => {
      const res = await dryRunThenCommit(`p1123-case6-${maxes}`, csv(...rows), LIFTS, {
        liftOverrides: JSON.stringify({ '1': 'Squat' }),
      });
      expect(res).toMatchObject({ created: 0, split: { created: maxes } });
    });

    it('case 7: a weight cleared from the rebuilt file is not counted', async () => {
      const program = 'p1123-case7-cleared';
      await importCsv(program, maxesCsv('12/29/2025,Bench P.,182.5'), `?mode=commit&${MAXES}`);
      // The wizard leaves a cleared row out of the file it rebuilds.
      const res = await dryRunThenCommit(program, maxesCsv('12/29/2025,Squat,300'), MAXES);
      expect(res).toMatchObject({ created: 1, updated: 0, skipped: 0 });
    });

    it('case 7: a weight edited back to the stored value counts as a skip', async () => {
      const program = 'p1123-case7-edited';
      await importCsv(program, maxesCsv('12/29/2025,Bench P.,182.5'), `?mode=commit&${MAXES}`);
      const res = await dryRunThenCommit(program, maxesCsv('12/29/2025,bench-press,182.5'), MAXES);
      expect(res).toMatchObject({ created: 0, updated: 0, skipped: 1 });
    });

    it('case 8: an unchanged training max counts as a skip', async () => {
      const program = 'p1123-case8';
      await importCsv(program, maxesCsv('12/29/2025,Bench P.,182.5'), `?mode=commit&${MAXES}`);
      const res = await dryRunThenCommit(
        program,
        maxesCsv('12/29/2025,Squat,300', '12/29/2025,bench-press,182.5'),
        MAXES,
      );
      expect(res).toMatchObject({ created: 1, updated: 0, skipped: 1 });
    });

    it('reports the same validation errors as the commit, with the row numbers from the file', async () => {
      const file = csv(
        '5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,180,5,',
        '5-3-1,1,1,2026-01-01,ALSO_NOT_IN_SLOT_MAP,1,180,5,',
      );
      const fields = { excludeKeys: JSON.stringify(['__row_1']) };
      const dryRun = await importCsv('p1123-errors', file, `?mode=dry-run&${LIFTS}`, fields);
      const commit = await importCsv('p1123-errors', file, `?mode=commit&${LIFTS}`, fields);
      expect(dryRun.statusCode).toBe(400);
      expect(dryRun.json()).toEqual(commit.json());
      expect(dryRun.json().errors).toEqual([expect.objectContaining({ row: 2 })]);
    });

    it('requires a destination', async () => {
      const res = await importCsv('p1123-no-destination', csv(), '?mode=dry-run');
      expect(res.statusCode).toBe(400);
    });

    it('excludes one strength-goal row by its position', async () => {
      const res = await dryRunThenCommit('p1123-goals', GOALS_CSV, 'destination=strength-goals', {
        excludeKeys: JSON.stringify(['__row_1']),
      });
      expect(res).toMatchObject({ created: 4, skipped: 0 });
    });

    it('excludes a program-spec row by its position', async () => {
      const res = await dryRunThenCommit(UUID_PROGRAM, SPEC_CSV, 'destination=program-spec', {
        excludeKeys: JSON.stringify(['__row_1']),
      });
      expect(res).toMatchObject({ created: 0, updated: 0, skipped: 0 });
    });

    it('gives every lift-record preview row its position in the file', async () => {
      const res = await importCsv(
        'p1123-row-index',
        csv(
          '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,',
          '5-3-1,1,1,2026-01-01,NOT_IN_SLOT_MAP,1,180,5,',
          '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,',
        ),
        '?mode=preview&destination=lift-records',
      );
      const { preview } = res.json() as ImportPreviewResponse;
      expect(preview?.deltas.map((d) => d.rowIndex).sort()).toEqual([1, 2, 3]);
    });
  });

  describe('Google Sheets workbook fetch (#1111)', () => {
    const SHEET_URL =
      'https://docs.google.com/spreadsheets/d/15s6_k614x9FzQtHxQDxh82CjDKYqHaS-VZtmS0he-8Q/edit?gid=1210109955#gid=1210109955';
    const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    const fetchSheet = (url: string) =>
      app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/${UUID_PROGRAM}/import/google-sheet`,
        headers: { 'content-type': 'application/json', ...AUTH },
        payload: JSON.stringify({ url }),
      });

    afterEach(() => jest.restoreAllMocks());

    it('classifies each tab and returns importable tabs as CSV the import endpoint accepts', async () => {
      const workbook = buildXlsx([
        { name: 'TOC', rows: [['Contents'], ['See tabs']] },
        { name: 'EMPTY_LOG', rows: [['Program', 'Cycle #', 'Workout #', 'Date', 'Lift', 'Set #', 'Weight', 'Reps', 'Notes']] },
        {
          name: 'LIFT_RECORDS',
          rows: [
            ['Program', 'Cycle #', 'Workout #', 'Date', 'Lift', 'Set #', 'Weight', 'Reps', 'Notes'],
            ['RPT', 38, 1, { date: dateSerial(2025, 12, 29) }, 'Bench P.', 1, 180, 8, null],
            ['RPT', 38, 1, { date: dateSerial(2025, 12, 29) }, 'Bench P.', 2, 170, 7, null],
            ['RPT', 38, 1, { date: dateSerial(2025, 12, 29) }, 'BB Row', 1, 175, 8, null],
          ],
        },
        {
          name: 'TRAINING_MAXES',
          rows: [
            ['Date Updated', 'Lift', 'Weight'],
            [{ date: dateSerial(2026, 9, 25) }, 'Bench P.', 172.5],
            [{ date: dateSerial(2026, 8, 15) }, 'BB Row', 190],
          ],
        },
      ]);
      const fetchSpy = jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(new Response(workbook, { headers: { 'content-type': XLSX_TYPE } }));

      const res = await fetchSheet(SHEET_URL);

      expect(res.statusCode).toBe(200);
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
        'https://docs.google.com/spreadsheets/d/15s6_k614x9FzQtHxQDxh82CjDKYqHaS-VZtmS0he-8Q/export?format=xlsx',
      );
      const { tabs } = res.json() as GoogleSheetWorkbookResponse;
      const byName = Object.fromEntries(tabs.map((t) => [t.name, t]));
      expect(byName['TOC']?.csv).toBeNull();
      expect(byName['TOC']?.skipReason).toBe('Not recognized as lift history, training maxes, strength goals or a program.');
      expect(byName['EMPTY_LOG']).toMatchObject({ csv: null, skipReason: 'Has no data rows.' });
      expect(byName['LIFT_RECORDS']?.classification.type).toBe('lift-records');
      expect(byName['TRAINING_MAXES']?.classification.type).toBe('training-maxes');

      // The returned CSV round-trips through the existing preview unchanged.
      const preview = (
        await importCsv(UUID_PROGRAM, byName['LIFT_RECORDS']?.csv ?? '', '?mode=preview')
      ).json() as ImportPreviewResponse;
      expect(preview.destination).toBe('lift-records');
      expect(preview.errors).toEqual([]);
      expect(preview.preview?.creates).toBe(3);
    });

    it('returns 422 with sharing instructions when the sheet is private', async () => {
      jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(new Response(null, { status: 307, headers: { location: 'https://accounts.google.com/ServiceLogin' } }));

      const res = await fetchSheet(SHEET_URL);

      expect(res.statusCode).toBe(422);
      expect(res.json().message).toContain('Anyone with the link');
    });

    it('offers a medium-confidence tab as its top-scoring kind, and a low-confidence tab as none', () => {
      const alternatives = (kinds: ImportKind[]) => kinds.map((type) => ({ type, confidence: 0.3, closeCall: false }));
      expect(
        suggestedKindFor({
          type: null,
          confidence: 0.75,
          bucket: 'medium',
          reasons: [],
          alternatives: alternatives(['training-maxes', 'strength-goals', 'program-spec']),
        }),
      ).toBe('lift-records');
      expect(
        suggestedKindFor({ type: null, confidence: 0.2, bucket: 'low', reasons: [], alternatives: alternatives(['lift-records']) }),
      ).toBeNull();
    });

    it('runs outside the per-request RLS transaction, since it does no DB work', () => {
      expect(Reflect.getMetadata(RLS_SKIP_TX, ImportController.prototype.fetchGoogleSheet)).toBe(true);
    });

    it('marks a tab over the row cap not importable, with a reason', async () => {
      const rows = [['Date Updated', 'Lift', 'Weight'], ...Array.from({ length: 5_001 }, (_, i) => ['1/1/2026', `Lift ${i}`, 100])];
      jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(new Response(buildXlsx([{ name: 'BIG', rows }]), { headers: { 'content-type': XLSX_TYPE } }));

      const res = await fetchSheet(SHEET_URL);

      expect(res.statusCode).toBe(200);
      const [big] = (res.json() as GoogleSheetWorkbookResponse).tabs;
      expect(big?.csv).toBeNull();
      expect(big?.skipReason).toBe('More than 5000 rows, the per-import limit.');
    });

    it('returns 413 when the workbook inflates past the size cap', async () => {
      const oversized = zipFixture({ 'xl/worksheets/sheet1.xml': new Uint8Array(MAX_XLSX_PART_BYTES + 1) });
      jest.spyOn(global, 'fetch').mockResolvedValue(new Response(oversized, { headers: { 'content-type': XLSX_TYPE } }));

      expect((await fetchSheet(SHEET_URL)).statusCode).toBe(413);
    });

    it('returns 502 when Google sends something that is not a workbook', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValue(new Response('not a zip', { headers: { 'content-type': XLSX_TYPE } }));

      expect((await fetchSheet(SHEET_URL)).statusCode).toBe(502);
    });

    it('returns 400 and fetches nothing for a link that is not a Google Sheet', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch');

      const res = await fetchSheet('https://example.com/spreadsheets/d/15s6_k614x9FzQtHxQDxh82CjDKYqHaS-VZtmS0he-8Q');

      expect(res.statusCode).toBe(400);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});
