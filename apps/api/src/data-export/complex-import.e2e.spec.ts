// In-memory E2E for the `complexes` import (#1514): a complex the account can't take is reported in
// the preview and skipped, not failed, and undo removes what the import created. The round trip
// from one account to another runs against Postgres in data-export.db.e2e.spec.ts.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { InjectOptions } from 'fastify';
import type {
  BarbellComplexResponse,
  ImportCommitResponse,
  ImportPreviewResponse,
  ImportUndoResponse,
} from '@lifting-logbook/types';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';
import { createCustomProgram } from '../testing/custom-program';

const PROGRAM = '5-3-1';
const USER = 'complex-import-e2e';

// The first hook boots the whole app. Loading AppModule's imports is most of that, about 10 s on
// a busy Windows machine even after #2006 stopped it loading the OpenTelemetry SDK, so a loaded
// win32 full run can take it past the 15 s default. saved-group-import.e2e.spec.ts and the DB
// suites give their beforeAll the same 30 s (#1901).
const APP_HOOK_TIMEOUT_MS = 30_000;

// One complex per outcome: a name the account uses with other lifts, the same name with the same
// lifts (case differs), a lift's name, a lift the account lacks, and one that imports.
const FILE = [
  'Complex,Component,Lift,Reps',
  'BEAR,1,Deadlift,2',
  'BEAR,2,Squat,2',
  'Pull Flow,1,Romanian Deadlift,5',
  'Pull Flow,2,Front Squat,5',
  'squat,1,Deadlift,1',
  'squat,2,Front Squat,1',
  'Ghost,1,Deadlift,3',
  'Ghost,2,Muscle Snatchy,3',
  'Zercher Pair,2,Front Squat,4',
  'Zercher Pair,1,Zercher Hold,6',
  '',
].join('\n');

describe('complexes import (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;
  let zercherId: string;

  const auth = { authorization: `Bearer ${USER}` };
  const inject = (options: InjectOptions) => app.getHttpAdapter().getInstance().inject(options);
  const json = (method: 'POST' | 'GET', url: string, body?: unknown) =>
    inject({
      method,
      url,
      headers: { ...auth, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const upload = (mode: 'preview' | 'commit', csv: string, destination?: string) => {
    const boundary = '----ComplexImportBoundary';
    return inject({
      method: 'POST',
      url: `/programs/${PROGRAM}/import?mode=${mode}${destination ? `&destination=${destination}` : ''}`,
      headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: [
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="complexes.csv"',
        'Content-Type: text/csv',
        '',
        csv,
        `--${boundary}--`,
        '',
      ].join('\r\n'),
    });
  };
  // The lifter's own: the list also holds the built-in complexes (#1818).
  const complexes = async () =>
    (await json('GET', '/lifts/complexes')).json<BarbellComplexResponse[]>().filter((c) => !c.builtIn);

  beforeAll(async () => {
    app = await createTestApp();

    const lift = await json('POST', '/lifts/custom', { name: 'Zercher Hold', classification: 'accessory' });
    expect(lift.statusCode).toBe(201);
    zercherId = lift.json<{ id: string }>().id;
    for (const body of [
      { name: 'Bear', components: [{ lift: 'Deadlift', reps: 1 }, { lift: 'Front Squat', reps: 1 }] },
      { name: 'Pull flow', components: [{ lift: 'Romanian Deadlift', reps: 5 }, { lift: 'Front Squat', reps: 5 }] },
    ]) {
      expect((await json('POST', '/lifts/complexes', body)).statusCode).toBe(201);
    }
  }, APP_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
  });

  it('classifies the file and reports each complex it would skip, and why', async () => {
    const res = await upload('preview', FILE);

    expect(res.statusCode).toBe(200);
    const body = res.json<ImportPreviewResponse>();
    expect(body.classification.type).toBe('complexes');
    expect(body.errors).toEqual([]);
    const byLabel = Object.fromEntries((body.preview?.deltas ?? []).map((d) => [d.label, d]));
    expect(byLabel['BEAR']).toMatchObject({ kind: 'skip', message: expect.stringContaining('already have a complex named "Bear"') });
    // The same lifts under the same name: already imported, so skipped with nothing to say.
    expect(byLabel['Pull Flow']).toMatchObject({ kind: 'skip' });
    expect(byLabel['Pull Flow']?.message).toBeUndefined();
    expect(byLabel['squat']).toMatchObject({ kind: 'skip', message: expect.stringContaining("lift's name") });
    expect(byLabel['Ghost']).toMatchObject({ kind: 'skip', message: expect.stringContaining('"Muscle Snatchy"') });
    expect(byLabel['Zercher Pair']).toMatchObject({ kind: 'create', after: 'Zercher Hold × 6, Front Squat × 4' });
    expect(body.preview).toMatchObject({ creates: 1, skips: 4, unresolved: 0 });
  });

  it("skips a complex named like a built-in one, saying the name comes with the app (#1818)", async () => {
    const res = await upload('preview', 'Complex,Component,Lift,Reps\njavorek complex 1,1,Deadlift,3\njavorek complex 1,2,Front Squat,3\n', 'complexes');

    expect(res.statusCode).toBe(200);
    expect(res.json<ImportPreviewResponse>().preview?.deltas).toEqual([
      expect.objectContaining({ kind: 'skip', message: expect.stringContaining('comes with the app') }),
    ]);
  });

  it('fails a complex the file defines badly as a row error, not a skip', async () => {
    const res = await upload('preview', 'Complex,Component,Lift,Reps\nSolo,1,Deadlift,3\n', 'complexes');

    expect(res.statusCode).toBe(200);
    expect(res.json<ImportPreviewResponse>().errors).toEqual([
      expect.objectContaining({ row: 1, code: 'complex-name-invalid' }),
    ]);
  });

  it('commits the one complex it can, with the custom lift by id, and undo removes it', async () => {
    const res = await upload('commit', FILE, 'complexes');

    expect(res.statusCode).toBe(200);
    const commit = res.json<ImportCommitResponse>();
    expect(commit).toMatchObject({ destination: 'complexes', created: 1, updated: 0, skipped: 4 });
    const zercher = (await complexes()).find((c) => c.name === 'Zercher Pair');
    expect(zercher?.components).toEqual([
      { lift: zercherId, reps: 6, name: 'Zercher Hold' },
      { lift: 'Front Squat', reps: 4, name: 'Front Squat' },
    ]);
    // The account's own complexes are as they were.
    expect((await complexes()).find((c) => c.name === 'Bear')?.components.map((c) => c.reps)).toEqual([1, 1]);

    const undo = await inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${commit.batchId}/undo`, headers: auth });
    expect(undo.statusCode).toBe(200);
    expect(undo.json<ImportUndoResponse>()).toMatchObject({ restored: 1, skipped: 0 });
    expect((await complexes()).map((c) => c.name).sort()).toEqual(['Bear', 'Pull flow']);
  });

  // A file from before the timing and max columns (#1558): FILE has neither.
  it('imports a file without the timing and max columns as complexes without them', async () => {
    const commit = (await upload('commit', FILE, 'complexes')).json<ImportCommitResponse>();

    const zercher = (await complexes()).find((c) => c.name === 'Zercher Pair');
    expect(zercher).toMatchObject({ interval: null, trainingMax: null });
    const undo = await inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${commit.batchId}/undo`, headers: auth });
    expect(undo.json<ImportUndoResponse>()).toMatchObject({ restored: 1, skipped: 0 });
  });

  it("imports a complex's interval timing and own training max, and undo removes it (#1558)", async () => {
    const timed = (rounds: number) =>
      [
        'Complex,Component,Lift,Reps,Work Seconds,Rest Seconds,Rounds,Training Max',
        `Timed Pair,1,Deadlift,1,60,30,${rounds},95.5`,
        `Timed Pair,2,Front Squat,1,60,30,${rounds},95.5`,
        '',
      ].join('\n');
    const preview = (await upload('preview', timed(10), 'complexes')).json<ImportPreviewResponse>();
    expect(preview.errors).toEqual([]);
    expect(preview.preview?.deltas).toEqual([
      expect.objectContaining({
        kind: 'create',
        after: 'Deadlift × 1, Front Squat × 1; 60 s work, 30 s rest, 10 rounds; training max 95.5 lbs',
      }),
    ]);

    const commit = (await upload('commit', timed(10), 'complexes')).json<ImportCommitResponse>();
    expect(commit).toMatchObject({ created: 1 });
    expect((await complexes()).find((c) => c.name === 'Timed Pair')).toMatchObject({
      interval: { workSeconds: 60, restSeconds: 30, rounds: 10 },
      trainingMax: 95.5,
    });

    // The same file again is already imported; other timing under the name is the account's to keep.
    const again = (await upload('preview', timed(10), 'complexes')).json<ImportPreviewResponse>().preview?.deltas;
    expect(again).toEqual([expect.objectContaining({ kind: 'skip' })]);
    expect(again?.[0]?.message).toBeUndefined();
    const other = (await upload('preview', timed(12), 'complexes')).json<ImportPreviewResponse>().preview?.deltas;
    expect(other).toEqual([
      expect.objectContaining({ kind: 'skip', message: expect.stringContaining('already have a complex named "Timed Pair"') }),
    ]);

    // Undo compares the complex with the timing and max the import wrote, so it is unchanged.
    const undo = await inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${commit.batchId}/undo`, headers: auth });
    expect(undo.json<ImportUndoResponse>()).toMatchObject({ restored: 1, skipped: 0 });
    expect((await complexes()).map((c) => c.name)).not.toContain('Timed Pair');
  });

  it('fails a complex whose rows give it half its timing as a row error (#1558)', async () => {
    const res = await upload(
      'preview',
      'Complex,Component,Lift,Reps,Work Seconds,Rest Seconds,Rounds\nHalf,1,Deadlift,1,60,,10\nHalf,2,Squat,1,60,,10\n',
      'complexes',
    );

    expect(res.json<ImportPreviewResponse>().errors).toEqual([
      expect.objectContaining({ row: 1, code: 'complex-interval-invalid' }),
      expect.objectContaining({ row: 2, code: 'complex-interval-invalid' }),
    ]);
  });

  it('keeps a complex the lifter changed after the import when the import is undone', async () => {
    const commit = (await upload('commit', FILE, 'complexes')).json<ImportCommitResponse>();
    const zercher = (await complexes()).find((c) => c.name === 'Zercher Pair');
    const patch = await inject({
      method: 'PATCH',
      url: `/lifts/complexes/${zercher?.id}`,
      headers: { ...auth, 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'Zercher Trio' }),
    });
    expect(patch.statusCode).toBe(200);

    const undo = await inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${commit.batchId}/undo`, headers: auth });
    expect(undo.json<ImportUndoResponse>()).toMatchObject({
      restored: 0,
      skipped: 1,
      flagged: [{ key: zercher?.id, reason: 'complex modified after import' }],
    });
    expect((await complexes()).map((c) => c.name)).toContain('Zercher Trio');
  });

  it('keeps a complex the lifter timed after the import when the import is undone (#1556)', async () => {
    const commit = (await upload('commit', FILE, 'complexes')).json<ImportCommitResponse>();
    const zercher = (await complexes()).find((c) => c.name === 'Zercher Pair');
    const patch = await inject({
      method: 'PATCH',
      url: `/lifts/complexes/${zercher?.id}`,
      headers: { ...auth, 'content-type': 'application/json' },
      payload: JSON.stringify({ interval: { workSeconds: 60, restSeconds: 30, rounds: 10 } }),
    });
    expect(patch.statusCode).toBe(200);

    const undo = await inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${commit.batchId}/undo`, headers: auth });
    expect(undo.json<ImportUndoResponse>()).toMatchObject({
      restored: 0,
      skipped: 1,
      flagged: [{ key: zercher?.id, reason: 'complex modified after import' }],
    });
    expect((await complexes()).find((c) => c.name === 'Zercher Pair')?.interval).toEqual({
      workSeconds: 60,
      restSeconds: 30,
      rounds: 10,
    });
    // The account is shared with the tests below, whose imports create `Zercher Pair` afresh.
    expect((await inject({ method: 'DELETE', url: `/lifts/complexes/${zercher?.id}`, headers: auth })).statusCode).toBe(204);
  });

  it('keeps a complex the lifter gave its own training max after the import when the import is undone (#1571)', async () => {
    const commit = (await upload('commit', FILE, 'complexes')).json<ImportCommitResponse>();
    const zercher = (await complexes()).find((c) => c.name === 'Zercher Pair');
    const patch = await inject({
      method: 'PATCH',
      url: `/lifts/complexes/${zercher?.id}`,
      headers: { ...auth, 'content-type': 'application/json' },
      payload: JSON.stringify({ trainingMax: 67.5 }),
    });
    expect(patch.statusCode).toBe(200);

    const undo = await inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${commit.batchId}/undo`, headers: auth });
    expect(undo.json<ImportUndoResponse>()).toMatchObject({
      restored: 0,
      skipped: 1,
      flagged: [{ key: zercher?.id, reason: 'complex modified after import' }],
    });
    expect((await complexes()).find((c) => c.name === 'Zercher Pair')?.trainingMax).toBe(67.5);
    // The account is shared with the tests below, whose imports create `Zercher Pair` afresh.
    expect((await inject({ method: 'DELETE', url: `/lifts/complexes/${zercher?.id}`, headers: auth })).statusCode).toBe(204);
  });

  // The round trip's commit, into a named custom program, is in data-export.db.e2e.spec.ts.
  it("previews a program-spec row naming a complex by the account's complex, or says it has none", async () => {
    const spec = [
      'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation,Week Type',
      '1,0,complex:pull FLOW,5,1,3,1,FALSE,,0,,training',
      '1,0,complex:Nothing Here,5,2,3,1,FALSE,,0,,training',
      '',
    ].join('\n');
    const res = await upload('preview', spec, 'program-spec');

    expect(res.statusCode).toBe(200);
    const preview = res.json<ImportPreviewResponse>();
    expect(preview.errors).toEqual([]);
    const [found, missing] = preview.preview?.deltas ?? [];
    const pullFlow = (await complexes()).find((c) => c.name === 'Pull flow');
    // Keyed by the account's complex id, as the commit stores it, and labelled by its name.
    expect(found).toMatchObject({ key: `1:0:complex:${pullFlow?.id}:1`, label: 'Week 1, Day 1 · Pull flow (#1)' });
    expect(found?.message).toBeUndefined();
    expect(missing).toMatchObject({ message: expect.stringContaining('no complex named "Nothing Here"') });
  });

  // Download My Data says to import complexes.csv before the program spec that names its complexes,
  // so undoing the complexes import afterwards mustn't leave that row naming a deleted one (#1547).
  it('keeps a complex a program row names when the import that created it is undone', async () => {
    const commit = (await upload('commit', FILE, 'complexes')).json<ImportCommitResponse>();
    const zercher = (await complexes()).find((c) => c.name === 'Zercher Pair');
    expect(zercher).toBeDefined();
    const customProgram = await createCustomProgram(app, USER);
    const boundary = '----ComplexSpecBoundary';
    const spec = await inject({
      method: 'POST',
      url: `/programs/${customProgram}/import?mode=commit&destination=program-spec`,
      headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: [
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="program-spec.csv"',
        'Content-Type: text/csv',
        '',
        'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation,Week Type\n' +
          '1,0,complex:Zercher Pair,5,1,3,1,FALSE,,0,,training\n',
        `--${boundary}--`,
        '',
      ].join('\r\n'),
    });
    expect(spec.json<ImportCommitResponse>()).toMatchObject({ created: 1 });

    const undo = await inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${commit.batchId}/undo`, headers: auth });
    expect(undo.json<ImportUndoResponse>()).toMatchObject({
      restored: 0,
      skipped: 1,
      flagged: [{ key: zercher?.id, reason: 'complex in use since import' }],
    });
    expect((await complexes()).find((c) => c.name === 'Zercher Pair')?.id).toBe(zercher?.id);
  });

  // The API keeps complex names apart by case, so an account can hold `Duo` and `duo` (#1514).
  it('keeps complexes whose names differ only in case apart, in both files', async () => {
    // The API refuses a second complex differing only in case (#1532), so the pair an account named
    // before that holds is seeded through the repository.
    const repos = await app
      .get<IRepositoryFactory>(REPOSITORY_FACTORY)
      .forUser({ id: USER, email: `${USER}@example.com`, provider: 'dev' });
    for (const name of ['Duo', 'duo']) {
      await repos.barbellComplex.create({ name, components: [{ lift: 'Deadlift', reps: 2 }, { lift: 'Squat', reps: 2 }], interval: null, trainingMax: null });
    }
    const spec = [
      'Week,Offset,Lift,Increment,Order,Sets,Reps,AMRAP?,Warm-Up %,WT Decrement %,Activation,Week Type',
      '1,0,complex:duo,5,1,3,1,FALSE,,0,,training',
      '1,0,complex:Duo,5,2,3,1,FALSE,,0,,training',
      '',
    ].join('\n');
    const specDeltas = (await upload('preview', spec, 'program-spec')).json<ImportPreviewResponse>().preview?.deltas;
    expect(specDeltas?.map((d) => d.label)).toEqual(['Week 1, Day 1 · duo (#1)', 'Week 1, Day 1 · Duo (#2)']);

    // A file naming both: each is the account's own, so both skip silently, and two new complexes
    // differing only in case import the first and say why the second is skipped.
    const file = [
      'Complex,Component,Lift,Reps',
      'Duo,1,Deadlift,2', 'Duo,2,Squat,2', 'duo,1,Deadlift,2', 'duo,2,Squat,2',
      'Trio #2,1,Deadlift,3', 'Trio #2,2,Squat,3', 'trio #2,1,Deadlift,4', 'trio #2,2,Squat,4',
      '',
    ].join('\n');
    const deltas = (await upload('preview', file, 'complexes')).json<ImportPreviewResponse>().preview?.deltas ?? [];
    expect(deltas.map((d) => [d.key, d.kind, d.message])).toEqual([
      ['Duo', 'skip', undefined],
      ['duo', 'skip', undefined],
      ['Trio #2', 'create', undefined],
      ['trio #2', 'skip', 'This file also has a complex named "Trio #2", which is imported instead'],
    ]);

    // Excluding the first by its whole name, "#2" and all, imports the second in its place.
    const commit = await inject({
      method: 'POST',
      url: `/programs/${PROGRAM}/import?mode=commit&destination=complexes`,
      headers: { ...auth, 'content-type': 'multipart/form-data; boundary=----X' },
      payload: [
        '------X',
        'Content-Disposition: form-data; name="file"; filename="complexes.csv"',
        'Content-Type: text/csv',
        '',
        file,
        '------X',
        'Content-Disposition: form-data; name="excludeKeys"',
        '',
        JSON.stringify(['Trio #2']),
        '------X--',
        '',
      ].join('\r\n'),
    });
    expect(commit.json<ImportCommitResponse>()).toMatchObject({ created: 1 });
    const names = (await complexes()).map((c) => c.name);
    expect(names).toContain('trio #2');
    expect(names).not.toContain('Trio #2');
  });

  // Settings → Groups lists complexes beside saved supersets and circuits, so one name can't be both (#1742).
  it("skips a complex named like one of the account's supersets or circuits, ignoring case", async () => {
    expect((await json('POST', '/lifts/groups', { name: 'Arms', lifts: ['Dip', 'Hammer Curl'] })).statusCode).toBe(201);

    const res = await upload('preview', 'Complex,Component,Lift,Reps\nARMS,1,Deadlift,2\nARMS,2,Squat,2\n', 'complexes');

    expect(res.statusCode).toBe(200);
    expect(res.json<ImportPreviewResponse>().preview?.deltas).toEqual([
      expect.objectContaining({ key: 'ARMS', kind: 'skip', message: 'You already have a superset or circuit named "Arms"' }),
    ]);
  });

  // A deleted lift is kept (#1137), so the kept complex names it (#2568), not by its id (#1742).
  it('shows a deleted custom lift in a kept complex by its name', async () => {
    const lift = (await json('POST', '/lifts/custom', { name: 'Gone Lift', classification: 'accessory' })).json<{ id: string }>();
    const body = { name: 'Leftover', components: [{ lift: 'Gone Lift', reps: 2 }, { lift: 'Squat', reps: 2 }] };
    expect((await json('POST', '/lifts/complexes', body)).statusCode).toBe(201);
    expect((await inject({ method: 'DELETE', url: `/lifts/custom/${lift.id}`, headers: auth })).statusCode).toBe(204);

    const res = await upload(
      'preview',
      'Complex,Component,Lift,Reps\nLeftover,1,Dip,2\nLeftover,2,Squat,2\nFresh,1,Gone Lift,2\nFresh,2,Squat,2\n',
      'complexes',
    );

    expect(res.json<ImportPreviewResponse>().preview?.deltas).toEqual([
      expect.objectContaining({ kind: 'skip', before: 'Gone Lift × 2, Squat × 2', after: 'Dip × 2, Squat × 2' }),
      // A name still resolves against live lifts only, so the deleted one isn't on the account.
      expect.objectContaining({ label: 'Fresh', kind: 'skip', message: expect.stringContaining('no lift named "Gone Lift"') }),
    ]);
  });
});
