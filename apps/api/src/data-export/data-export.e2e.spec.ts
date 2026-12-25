// In-memory E2E for Download My Data (#947): auth, the archive, the empty account, what's logged,
// and CSV files going back through /import. Table coverage and tenant isolation are proven against
// Postgres in data-export.db.e2e.spec.ts.
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { InjectOptions } from 'fastify';
import { strFromU8, unzipSync } from 'fflate';
import type { ImportCommitResponse, ImportPreviewResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';

const PROGRAM = 'data-export-e2e';
const SECRET_NOTE = 'private-note-from-the-lifter';
const LIFT_RECORD_HEADER = 'Program,Macrocycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes';

describe('Download My Data HTTP (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;

  const auth = (user: string) => ({ authorization: `Bearer ${user}` });
  const inject = (options: InjectOptions) => app.getHttpAdapter().getInstance().inject(options);
  const exportFor = (user: string) =>
    inject({ method: 'GET', url: '/users/me/export', headers: auth(user) });

  const unzip = (body: Buffer): Record<string, string> =>
    Object.fromEntries(
      Object.entries(unzipSync(new Uint8Array(body))).map(([path, bytes]) => [path, strFromU8(bytes)]),
    );

  const upload = (user: string, mode: 'preview' | 'commit', csv: string, destination?: string) => {
    const boundary = '----DataExportBoundary';
    const payload = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="upload.csv"',
      'Content-Type: text/csv',
      '',
      csv,
      `--${boundary}--`,
      '',
    ].join('\r\n');
    const target = destination ? `&destination=${destination}` : '';
    return inject({
      method: 'POST',
      url: `/programs/${PROGRAM}/import?mode=${mode}${target}`,
      headers: { ...auth(user), 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
  };

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('refuses a request with no token', async () => {
    const res = await inject({ method: 'GET', url: '/users/me/export' });
    expect(res.statusCode).toBe(401);
  });

  it('sends a dated zip attachment', async () => {
    const res = await exportFor('export-empty');

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="lifting-logbook-export-\d{4}-\d{2}-\d{2}\.zip"$/,
    );
  });

  it('gives an empty account a valid archive', async () => {
    const files = unzip((await exportFor('export-empty')).rawPayload);

    expect(Object.keys(files).sort()).toEqual([
      'complexes.csv',
      'custom-lifts.csv',
      'groups.csv',
      'lift-records.csv',
      'logbook.json',
      'program-spec.csv',
      'strength-goals.csv',
      'training-maxes.csv',
    ]);
    const logbook = JSON.parse(files['logbook.json']!);
    expect(logbook.schemaVersion).toBe(1);
    expect(Number.isNaN(Date.parse(logbook.exportedAt))).toBe(false);
    expect(logbook.tables.liftRecords).toEqual([]);
    expect(logbook.tables.focusBlocks).toEqual([]);
    for (const table of ['supplementDayTypes', 'supplementItems', 'supplementDoses', 'supplementMixParts', 'supplementChanges']) {
      expect(logbook.tables[table]).toEqual([]);
    }
  });

  it('includes the supplement stack and its change log in logbook.json (#1374)', async () => {
    const user = 'export-supplements';
    const write = (method: 'POST' | 'PUT', url: string, body: unknown) =>
      inject({ method, url, headers: { ...auth(user), 'content-type': 'application/json' }, payload: JSON.stringify(body) });
    expect((await write('PUT', '/supplements/settings?today=2026-11-20', { dayTypes: [{ id: 'lift', name: 'Lift' }] })).statusCode).toBe(200);
    for (const name of ['Citrulline', 'Beta-alanine']) {
      const res = await write('POST', '/supplements/items?today=2026-11-20', {
        name,
        manufacturer: 'Nutricost',
        purpose: 'Pump',
        doses: [{ slot: 'pre', amount: '1', servings: 1, dayTypes: ['lift'] }],
      });
      expect(res.statusCode).toBe(201);
    }
    const ids = (await inject({ method: 'GET', url: '/supplements', headers: auth(user) }))
      .json<{ items: { id: string }[] }>()
      .items.map((i) => i.id);
    expect((await write('POST', '/supplements/mixes?today=2026-11-20', { name: 'Pump', itemIds: ids })).statusCode).toBe(201);

    const { tables } = JSON.parse(String(unzip((await exportFor(user)).rawPayload)['logbook.json']));
    expect(tables.supplementDayTypes).toEqual([{ id: 'lift', name: 'Lift', position: 0 }]);
    // The mix, then the two items folded into it.
    expect(tables.supplementItems.map((i: { name: string; foldedInto: string | null }) => [i.name, i.foldedInto !== null])).toEqual([
      ['Pump', false],
      ['Citrulline', true],
      ['Beta-alanine', true],
    ]);
    // The item's own columns go out whole, the manufacturer and purpose with them (#2214).
    expect(tables.supplementItems[1]).toMatchObject({ manufacturer: 'Nutricost', purpose: 'Pump' });
    expect(tables.supplementDoses).toHaveLength(3);
    expect(tables.supplementMixParts).toHaveLength(2);
    expect(tables.supplementChanges.map((c: { type: string }) => c.type)).toEqual(['day_types_set', 'added', 'added', 'mix_created']);
  });

  // spec: requirement-250
  it('includes the age, Physique settings and maintenance range, the age date as the Prisma export writes it (#2275)', async () => {
    const user = 'export-physique';
    const saved = await inject({
      method: 'PATCH',
      url: '/users/me/settings/physique?today=2026-01-05',
      headers: { ...auth(user), 'content-type': 'application/json' },
      payload: JSON.stringify({
        age: 38,
        settings: { leftRight: { thresholdPercent: 4 } },
        maintenanceRange: { bottom: 72.5, top: 79.4, unit: 'kg' },
      }),
    });
    expect(saved.statusCode).toBe(200);
    const { tables } = JSON.parse(String(unzip((await exportFor(user)).rawPayload)['logbook.json']));
    // data-export.db.e2e.spec.ts asserts the same fields from Postgres; the range is #2874's.
    expect(tables.userSettings).toMatchObject({
      age: 38,
      ageSetOn: '2026-01-05T00:00:00.000Z',
      physiqueSettings: { leftRight: { thresholdPercent: 4 } },
      maintenanceRangeBottom: 72.5,
      maintenanceRangeTop: 79.4,
      maintenanceRangeUnit: 'kg',
    });
  });

  it('logs row counts, never row contents', async () => {
    const user = 'export-logging';
    const seeded = await upload(
      user,
      'commit',
      `${LIFT_RECORD_HEADER}\n${PROGRAM},1,1,2026-01-05,Squat,1,200,5,${SECRET_NOTE}\n`,
      'lift-records',
    );
    expect(seeded.statusCode).toBeLessThan(300);

    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const res = await exportFor(user);
    const logged = JSON.stringify(log.mock.calls);
    log.mockRestore();

    expect(unzip(res.rawPayload)['lift-records.csv']).toContain(SECRET_NOTE);
    expect(logged).toContain('Data export started');
    expect(logged).toContain('Data export finished');
    expect(logged).toMatch(/"liftRecords":1/);
    expect(logged).not.toContain(SECRET_NOTE);
    expect(logged).not.toContain('Squat');
  });

  it('writes a custom lift by name, and leaves the user id out of logbook.json', async () => {
    const user = 'export-custom-lift';
    const created = await inject({
      method: 'POST',
      url: '/lifts/custom',
      headers: { ...auth(user), 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'Zercher Squat', classification: 'compound' }),
    });
    expect(created.statusCode).toBeLessThan(300);
    const { id } = created.json() as { id: string };

    const files = unzip((await exportFor(user)).rawPayload);
    const logbook = JSON.parse(files['logbook.json']!);

    expect(logbook.tables.customLifts).toEqual([expect.objectContaining({ id, name: 'Zercher Squat' })]);
    expect(files['logbook.json']).not.toContain('"userId"');
  });

  it('keeps a deleted custom lift, as the Prisma export does, so its sets keep a name (#1293)', async () => {
    const user = 'export-deleted-custom-lift';
    const created = await inject({
      method: 'POST',
      url: '/lifts/custom',
      headers: { ...auth(user), 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'Zercher Squat', classification: 'compound' }),
    });
    const { id } = created.json() as { id: string };
    expect((await inject({ method: 'DELETE', url: `/lifts/custom/${id}`, headers: auth(user) })).statusCode).toBe(204);

    const files = unzip((await exportFor(user)).rawPayload);
    const logbook = JSON.parse(files['logbook.json']!);

    expect(logbook.tables.customLifts).toEqual([expect.objectContaining({ id, name: 'Zercher Squat', archivedAt: expect.any(String) })]);
    // The importable file leaves it out, so importing the export doesn't bring it back.
    expect(files['custom-lifts.csv'] ?? '').not.toContain('Zercher Squat');
  });

  it('includes complexes in logbook.json, a custom component by its id (#1506)', async () => {
    const user = 'export-complex';
    const lift = await inject({
      method: 'POST',
      url: '/lifts/custom',
      headers: { ...auth(user), 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'Hang Power Clean Pull', classification: 'compound' }),
    });
    const { id: liftId } = lift.json() as { id: string };
    const created = await inject({
      method: 'POST',
      url: '/lifts/complexes',
      headers: { ...auth(user), 'content-type': 'application/json' },
      payload: JSON.stringify({
        name: 'Bear complex',
        components: [
          { lift: 'Hang Power Clean Pull', reps: 1 },
          { lift: 'Front Squat', reps: 1 },
        ],
      }),
    });
    expect(created.statusCode).toBe(201);

    const logbook = JSON.parse(unzip((await exportFor(user)).rawPayload)['logbook.json']!);

    expect(logbook.tables.barbellComplexes).toEqual([
      expect.objectContaining({
        name: 'Bear complex',
        components: [
          { lift: liftId, reps: 1 },
          { lift: 'Front Squat', reps: 1 },
        ],
      }),
    ]);
    expect(logbook.tables.barbellComplexes[0]).not.toHaveProperty('userId');
  });

  it.each([
    ['lift-records.csv', 'lift-records'],
    ['training-maxes.csv', 'training-maxes'],
    ['strength-goals.csv', 'strength-goals'],
  ])('sends %s back through /import, classified and with no errors', async (file, kind) => {
    const source = `export-source-${kind}`;
    const target = `export-target-${kind}`;
    const seed: Record<string, string> = {
      // `Calf Raises` is a built-in preset's own name for a catalog lift, stored as written.
      'lift-records': `${LIFT_RECORD_HEADER}\n${PROGRAM},1,1,2026-01-05,Squat,1,200,5,\n${PROGRAM},1,1,2026-01-05,Calf Raises,1,150,5,\n`,
      'training-maxes': 'Date Updated,Lift,Weight\n2026-01-05,Squat,300\n2026-01-05,Bench Press,200\n',
      'strength-goals':
        "Today's Date,2026-01-05,,,\nLift,Current TM,Intermediate,Advanced,Elite\nSquat,,400,,\nBench Press,,300,,\nGoal Date,N/A,,,\n",
    };
    const seeded = await upload(source, 'commit', seed[kind]!, kind);
    expect(seeded.statusCode).toBeLessThan(300);
    const switched = await inject({
      method: 'PATCH',
      url: '/users/me/settings',
      headers: { ...auth(source), 'content-type': 'application/json' },
      payload: JSON.stringify({ activeProgram: PROGRAM }),
    });
    expect(switched.statusCode).toBeLessThan(300);

    const csv = unzip((await exportFor(source)).rawPayload)[file]!;
    const res = await upload(target, 'preview', csv);

    expect(res.statusCode).toBeLessThan(300);
    const preview = res.json() as ImportPreviewResponse;
    expect(preview.classification.type).toBe(kind);
    expect(preview.destination).toBe(kind);
    expect(preview.errors).toEqual([]);
    // `errors` can't catch a lift it doesn't recognize: that row is only marked for a decision.
    expect(preview.preview?.unresolved).toBe(0);

    const committed = await upload(target, 'commit', csv, kind);
    expect(committed.statusCode).toBeLessThan(300);
    expect((committed.json() as ImportCommitResponse).created).toBeGreaterThan(0);
  });
});
