// In-memory E2E for the `groups` import (#1742), as complex-import.e2e.spec.ts is for complexes: a
// group the account can't take is reported in the preview and skipped, not failed, and undo removes
// what the import created. The round trip from one account to another runs against Postgres in
// data-export.db.e2e.spec.ts.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { InjectOptions } from 'fastify';
import type {
  ImportCommitResponse,
  ImportPreviewResponse,
  ImportUndoResponse,
  SavedGroupResponse,
} from '@lifting-logbook/types';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';

const PROGRAM = '5-3-1';
const USER = 'saved-group-import-e2e';

// The first hook boots the whole app, which a loaded win32 full run takes past the 15 s default
// (#1891, #1901). The DB suites give their beforeAll the same 30 s.
const APP_HOOK_TIMEOUT_MS = 30_000;

// One group per outcome: a name the account uses with other lifts, the same name with the same
// lifts (case differs), a complex's name, a lift the account lacks, a lift twice once resolved (the
// lifter's alias `Zercher` means Zercher Hold), and one that imports.
const FILE = [
  'Saved Group,Position,Lift',
  'ARMS,1,Dip',
  'ARMS,2,Face Pull',
  'Push pull,1,Bench Press',
  'Push pull,2,Barbell Row',
  'bear,1,Deadlift',
  'bear,2,Front Squat',
  'Ghost,1,Deadlift',
  'Ghost,2,Muscle Snatchy',
  'Twice,1,Zercher Hold',
  'Twice,2,Zercher',
  'Zercher Pair,2,Front Squat',
  'Zercher Pair,1,Zercher Hold',
  '',
].join('\n');

describe('groups import (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;
  let zercherId: string;

  const auth = { authorization: `Bearer ${USER}` };
  const inject = (options: InjectOptions) => app.getHttpAdapter().getInstance().inject(options);
  const json = (method: 'POST' | 'GET' | 'PATCH', url: string, body?: unknown) =>
    inject({
      method,
      url,
      headers: { ...auth, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const upload = (mode: 'preview' | 'dry-run' | 'commit', csv: string, destination?: string, fields: Record<string, string> = {}) => {
    const boundary = '----SavedGroupImportBoundary';
    return inject({
      method: 'POST',
      url: `/programs/${PROGRAM}/import?mode=${mode}${destination ? `&destination=${destination}` : ''}`,
      headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: [
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="groups.csv"',
        'Content-Type: text/csv',
        '',
        csv,
        ...Object.entries(fields).flatMap(([name, value]) => [
          `--${boundary}`,
          `Content-Disposition: form-data; name="${name}"`,
          '',
          value,
        ]),
        `--${boundary}--`,
        '',
      ].join('\r\n'),
    });
  };
  const groups = async () => (await json('GET', '/lifts/groups')).json<SavedGroupResponse[]>();
  const undo = async (batchId: string) =>
    (await inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${batchId}/undo`, headers: auth })).json<ImportUndoResponse>();

  beforeAll(async () => {
    app = await createTestApp();

    const lift = await json('POST', '/lifts/custom', { name: 'Zercher Hold', classification: 'accessory' });
    expect(lift.statusCode).toBe(201);
    zercherId = lift.json<{ id: string }>().id;
    const repos = await app
      .get<IRepositoryFactory>(REPOSITORY_FACTORY)
      .forUser({ id: USER, email: `${USER}@example.com`, provider: 'dev' });
    await repos.liftAlias.save([{ name: 'Zercher', liftId: zercherId }]);
    expect((await json('POST', '/lifts/groups', { name: 'Arms', lifts: ['Dip', 'Hammer Curl'] })).statusCode).toBe(201);
    expect((await json('POST', '/lifts/groups', { name: 'Push Pull', lifts: ['Bench Press', 'Barbell Row'] })).statusCode).toBe(201);
    const complex = { name: 'Bear', components: [{ lift: 'Deadlift', reps: 1 }, { lift: 'Front Squat', reps: 1 }] };
    expect((await json('POST', '/lifts/complexes', complex)).statusCode).toBe(201);
  }, APP_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
  });

  it('classifies the file and reports each group it would skip, and why', async () => {
    const res = await upload('preview', FILE);

    expect(res.statusCode).toBe(200);
    const body = res.json<ImportPreviewResponse>();
    expect(body.classification.type).toBe('groups');
    expect(body.errors).toEqual([]);
    const byLabel = Object.fromEntries((body.preview?.deltas ?? []).map((d) => [d.label, d]));
    expect(byLabel['ARMS']).toMatchObject({ kind: 'skip', message: expect.stringContaining('already have a superset or circuit named "Arms"') });
    // The same lifts under the same name: already imported, so skipped with nothing to say.
    expect(byLabel['Push pull']).toMatchObject({ kind: 'skip' });
    expect(byLabel['Push pull']?.message).toBeUndefined();
    expect(byLabel['bear']).toMatchObject({ kind: 'skip', message: expect.stringContaining('already have a complex named "Bear"') });
    expect(byLabel['Ghost']).toMatchObject({ kind: 'skip', message: expect.stringContaining('"Muscle Snatchy"') });
    expect(byLabel['Twice']).toMatchObject({ kind: 'skip', message: 'Zercher Hold is in the group twice. A group has each lift once.' });
    expect(byLabel['Zercher Pair']).toMatchObject({ kind: 'create', after: 'Zercher Hold, Front Squat' });
    expect(body.preview?.unknownLifts).toEqual([{ spelling: 'Muscle Snatchy', keys: ['Ghost'] }]);
  });

  it('fails a group the file defines badly as a row error, not a skip', async () => {
    const res = await upload('preview', 'Saved Group,Position,Lift\nSolo,1,Deadlift\n', 'groups');

    expect(res.statusCode).toBe(200);
    expect(res.json<ImportPreviewResponse>().errors).toEqual([
      expect.objectContaining({ row: 1, code: 'saved-group-lifts-invalid' }),
    ]);
  });

  it('commits the one group it can, with the custom lift by id, and undo removes it', async () => {
    const res = await upload('commit', FILE, 'groups');

    expect(res.statusCode).toBe(200);
    const commit = res.json<ImportCommitResponse>();
    expect(commit).toMatchObject({ destination: 'groups', created: 1, updated: 0, skipped: 5 });
    expect((await groups()).find((g) => g.name === 'Zercher Pair')?.lifts).toEqual([
      { lift: zercherId, name: 'Zercher Hold' },
      { lift: 'Front Squat', name: 'Front Squat' },
    ]);
    // The account's own groups are as they were.
    expect((await groups()).find((g) => g.name === 'Arms')?.lifts.map((l) => l.lift)).toEqual(['Dip', 'Hammer Curl']);

    expect(await undo(commit.batchId)).toMatchObject({ restored: 1, skipped: 0 });
    expect((await groups()).map((g) => g.name).sort()).toEqual(['Arms', 'Push Pull']);
  });

  it("maps a lift the account lacks to Review's choice, and excludes a group by its name", async () => {
    const res = await upload('commit', FILE, 'groups', {
      liftNames: JSON.stringify({ 'Muscle Snatchy': 'Power Clean' }),
      excludeKeys: JSON.stringify(['Zercher Pair']),
    });

    expect(res.statusCode).toBe(200);
    const commit = res.json<ImportCommitResponse>();
    expect(commit).toMatchObject({ created: 1 });
    const names = (await groups()).map((g) => g.name);
    expect(names).not.toContain('Zercher Pair');
    expect((await groups()).find((g) => g.name === 'Ghost')?.lifts.map((l) => l.lift)).toEqual(['Deadlift', 'Power Clean']);
    expect(await undo(commit.batchId)).toMatchObject({ restored: 1, skipped: 0 });
  });

  // A lift mapped at Review onto one already in the group makes the group name one lift twice. Only
  // that group is skipped; the file's other groups import (#1742 review, finding 2).
  it('skips a group Review maps onto a lift it already has, and imports the rest of the file', async () => {
    const mapped = { liftNames: JSON.stringify({ 'Muscle Snatchy': 'Deadlift' }) };
    const dryRun = await upload('dry-run', FILE, 'groups', mapped);
    expect(dryRun.statusCode).toBe(200);
    expect(dryRun.json<ImportCommitResponse>()).toMatchObject({ created: 1, skipped: 5 });

    const res = await upload('commit', FILE, 'groups', mapped);

    expect(res.statusCode).toBe(200);
    const commit = res.json<ImportCommitResponse>();
    expect(commit).toMatchObject({ created: 1, skipped: 5 });
    const names = (await groups()).map((g) => g.name);
    expect(names).toContain('Zercher Pair');
    expect(names).not.toContain('Ghost');
    expect(await undo(commit.batchId)).toMatchObject({ restored: 1, skipped: 0 });
  });

  it('previews a group naming one lift twice as a skip saying why, not a row error', async () => {
    const res = await upload('preview', 'Saved Group,Position,Lift\nGhost,1,Deadlift\nGhost,2,Deadlift\nPair,1,Dip\nPair,2,Squat\n', 'groups');

    expect(res.statusCode).toBe(200);
    const body = res.json<ImportPreviewResponse>();
    expect(body.errors).toEqual([]);
    const byLabel = Object.fromEntries((body.preview?.deltas ?? []).map((d) => [d.label, d]));
    expect(byLabel['Ghost']).toMatchObject({ kind: 'skip', message: 'Deadlift is in the group twice. A group has each lift once.' });
    expect(byLabel['Pair']).toMatchObject({ kind: 'create' });
  });

  it('keeps a group the lifter changed after the import when the import is undone', async () => {
    const commit = (await upload('commit', FILE, 'groups')).json<ImportCommitResponse>();
    const zercher = (await groups()).find((g) => g.name === 'Zercher Pair');
    expect((await json('PATCH', `/lifts/groups/${zercher?.id}`, { lifts: ['Front Squat', 'Zercher Hold'] })).statusCode).toBe(200);

    expect(await undo(commit.batchId)).toMatchObject({
      restored: 0,
      skipped: 1,
      flagged: [{ key: zercher?.id, reason: 'saved group modified after import' }],
    });
    expect((await groups()).map((g) => g.name)).toContain('Zercher Pair');
  });

  // A deleted lift is kept (#1137), so the kept group names it (#2568), not by its id.
  it('shows a deleted custom lift in a kept group by its name', async () => {
    const lift = (await json('POST', '/lifts/custom', { name: 'Gone Lift', classification: 'accessory' })).json<{ id: string }>();
    const created = await json('POST', '/lifts/groups', { name: 'Leftover', lifts: ['Gone Lift', 'Squat'] });
    expect(created.statusCode).toBe(201);
    expect((await inject({ method: 'DELETE', url: `/lifts/custom/${lift.id}`, headers: auth })).statusCode).toBe(204);

    const res = await upload(
      'preview',
      'Saved Group,Position,Lift\nLeftover,1,Dip\nLeftover,2,Squat\nFresh,1,Gone Lift\nFresh,2,Squat\n',
      'groups',
    );

    expect(res.statusCode).toBe(200);
    const deltas = res.json<ImportPreviewResponse>().preview?.deltas;
    expect(deltas?.find((d) => d.label === 'Leftover')).toMatchObject({ kind: 'skip', before: 'Gone Lift, Squat' });
    // A name still resolves against live lifts only, so the deleted one isn't on the account.
    expect(deltas?.find((d) => d.label === 'Fresh')).toMatchObject({
      kind: 'skip',
      message: expect.stringContaining('no lift named "Gone Lift"'),
    });
    const group = created.json<SavedGroupResponse>();
    expect((await inject({ method: 'DELETE', url: `/lifts/groups/${group.id}`, headers: auth })).statusCode).toBe(204);
  });
});
