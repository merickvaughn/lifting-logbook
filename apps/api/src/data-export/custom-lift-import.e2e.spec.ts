// In-memory E2E for the `custom-lifts` import (#1531): a lift the account can't take is reported in
// the preview and skipped, not duplicated, and undo removes what the import created. The round trip
// from one account to another runs against Postgres in data-export.db.e2e.spec.ts.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { InjectOptions } from 'fastify';
import type {
  CustomLiftResponse,
  ImportCommitResponse,
  ImportPreviewResponse,
  ImportUndoResponse,
} from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';

const PROGRAM = '5-3-1';
const HEADER = 'Custom Lift,Classification,Patterns,Joint Actions,Complexity,Bodyweight';

// One lift per outcome: a name the account uses in another case and with another definition, one it
// has exactly, a built-in lift's name, a complex's name, a second spelling of a name earlier in the
// file, and two that import.
const FILE = [
  HEADER,
  'zercher hold,compound,carry,,simple,FALSE',
  'Sled Push,accessory,push,,simple,FALSE',
  'squat,compound,squat,,compound,FALSE',
  'BEAR,accessory,,,simple,FALSE',
  'Ring Dip,compound,push; vertical,extension; flexion,compound,TRUE',
  'RING DIP,accessory,,,simple,FALSE',
  'Hip Thrust Hold,accessory,hinge,extension,simple,FALSE',
  '',
].join('\n');

describe('custom-lifts import (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;
  // Each test has its own account, seeded the same way, so none depends on what another left.
  let accounts = 0;
  let user = '';

  const auth = () => ({ authorization: `Bearer ${user}` });
  const inject = (options: InjectOptions) => app.getHttpAdapter().getInstance().inject(options);
  const json = (method: 'POST' | 'GET' | 'PATCH', url: string, body?: unknown) =>
    inject({
      method,
      url,
      headers: { ...auth(), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const upload = (mode: 'preview' | 'commit', csv: string, destination?: string, excludeKeys?: string[]) => {
    const boundary = '----CustomLiftImportBoundary';
    const parts = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="custom-lifts.csv"',
      'Content-Type: text/csv',
      '',
      csv,
      ...(excludeKeys
        ? [`--${boundary}`, 'Content-Disposition: form-data; name="excludeKeys"', '', JSON.stringify(excludeKeys)]
        : []),
      `--${boundary}--`,
      '',
    ];
    return inject({
      method: 'POST',
      url: `/programs/${PROGRAM}/import?mode=${mode}${destination ? `&destination=${destination}` : ''}`,
      headers: { ...auth(), 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: parts.join('\r\n'),
    });
  };
  const undo = (batchId: string) =>
    inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${batchId}/undo`, headers: auth() });
  const lifts = async () => (await json('GET', '/lifts/custom')).json<CustomLiftResponse[]>();

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    user = `custom-lift-import-e2e-${++accounts}`;
    for (const body of [
      { name: 'Zercher Hold', classification: 'accessory' },
      {
        name: 'Sled Push',
        classification: 'accessory',
        movementProfile: { patterns: ['push'], jointActions: [], complexity: 'simple' },
      },
    ]) {
      expect((await json('POST', '/lifts/custom', body)).statusCode).toBe(201);
    }
    const complex = { name: 'Bear', components: [{ lift: 'Deadlift', reps: 1 }, { lift: 'Front Squat', reps: 1 }] };
    expect((await json('POST', '/lifts/complexes', complex)).statusCode).toBe(201);
  });

  afterAll(async () => {
    await app.close();
  });

  it('classifies the file and reports each lift it would skip, and why', async () => {
    const res = await upload('preview', FILE);

    expect(res.statusCode).toBe(200);
    const body = res.json<ImportPreviewResponse>();
    expect(body.classification.type).toBe('custom-lifts');
    expect(body.errors).toEqual([]);
    expect(body.preview?.deltas.map((d) => [d.key, d.kind, d.message])).toEqual([
      // The account's own lift, matched ignoring case, is kept and not duplicated.
      ['zercher hold', 'skip', 'You already have a custom lift named "Zercher Hold", which is kept as it is'],
      // The same lift exactly: already imported, so skipped with nothing to say.
      ['Sled Push', 'skip', undefined],
      ['squat', 'skip', `"squat" is a built-in lift's name`],
      ['BEAR', 'skip', `"BEAR" is a complex's name on this account`],
      ['Ring Dip', 'create', undefined],
      ['RING DIP', 'skip', 'This file also has a custom lift named "Ring Dip", which is imported instead'],
      ['Hip Thrust Hold', 'create', undefined],
    ]);
    expect(body.preview?.deltas[0]).toMatchObject({ before: 'accessory', after: 'compound · carry' });
    expect(body.preview?.deltas[4]?.after).toBe('compound · push, vertical · extension, flexion · multi-joint · bodyweight');
    expect(body.preview).toMatchObject({ creates: 2, skips: 5, unresolved: 0 });
  });

  it('skips a lift the lifter deleted, which stays deleted, rather than bring it back (#1293)', async () => {
    const zercher = (await lifts()).find((l) => l.name === 'Zercher Hold');
    expect((await inject({ method: 'DELETE', url: `/lifts/custom/${zercher?.id}`, headers: auth() })).statusCode).toBe(204);

    const preview = (await upload('preview', FILE)).json<ImportPreviewResponse>();
    expect(preview.preview?.deltas[0]).toMatchObject({
      key: 'zercher hold',
      kind: 'skip',
      message: 'You deleted a custom lift named "Zercher Hold", which stays deleted',
    });
    const commit = (await upload('commit', FILE, 'custom-lifts')).json<ImportCommitResponse>();
    expect(commit).toMatchObject({ created: 2, skipped: 5 });
    expect((await lifts()).map((l) => l.name)).not.toContain('Zercher Hold');
  });

  it('fails a row the file defines badly as a row error, not a skip', async () => {
    const res = await upload('preview', `${HEADER}\nOdd,isolation,,,,\n`, 'custom-lifts');

    expect(res.statusCode).toBe(200);
    expect(res.json<ImportPreviewResponse>().errors).toEqual([
      expect.objectContaining({ row: 1, code: 'classification-invalid' }),
    ]);
  });

  it('reads a built-in name behind an apostrophe and whitespace as that name, and skips it', async () => {
    const res = await upload('preview', `${HEADER}\n"'\tSquat",compound,,,simple,FALSE\n`, 'custom-lifts');

    expect(res.json<ImportPreviewResponse>().preview?.deltas.map((d) => [d.key, d.kind, d.message])).toEqual([
      ['Squat', 'skip', `"Squat" is a built-in lift's name`],
    ]);
  });

  // #1555: an export from before the catalog had a lift can hold a custom lift by its name. It is
  // skipped like any built-in name, and the file's other rows that name it then name the catalog lift.
  it('skips a custom lift named like any catalog lift, not only a slot-map name', async () => {
    const file = `${HEADER}\nPower Clean,compound,,,simple,FALSE\nfront squat,compound,,,simple,FALSE\n`;
    const res = await upload('preview', file, 'custom-lifts');

    expect(res.json<ImportPreviewResponse>().preview?.deltas.map((d) => [d.key, d.kind, d.message])).toEqual([
      ['Power Clean', 'skip', `"Power Clean" is a built-in lift's name`],
      ['front squat', 'skip', `"front squat" is a built-in lift's name`],
    ]);
  });

  it('commits the lifts it can, leaves the account\'s own as they were, and undo removes them', async () => {
    const res = await upload('commit', FILE, 'custom-lifts');

    expect(res.statusCode).toBe(200);
    const commit = res.json<ImportCommitResponse>();
    expect(commit).toMatchObject({ destination: 'custom-lifts', created: 2, updated: 0, skipped: 5 });
    const after = await lifts();
    expect(after.map((l) => l.name).sort()).toEqual(['Hip Thrust Hold', 'Ring Dip', 'Sled Push', 'Zercher Hold']);
    expect(after.find((l) => l.name === 'Ring Dip')).toMatchObject({
      classification: 'compound',
      movementProfile: { patterns: ['push', 'vertical'], jointActions: ['extension', 'flexion'], complexity: 'compound' },
      isBodyweightComponent: true,
    });
    expect(after.find((l) => l.name === 'Zercher Hold')?.classification).toBe('accessory');

    const res2 = await undo(commit.batchId);
    expect(res2.statusCode).toBe(200);
    expect(res2.json<ImportUndoResponse>()).toMatchObject({ restored: 2, skipped: 0 });
    expect((await lifts()).map((l) => l.name).sort()).toEqual(['Sled Push', 'Zercher Hold']);
  });

  it('keeps a lift excluded at Review, or changed after the import when the import is undone', async () => {
    const commit = (await upload('commit', FILE, 'custom-lifts', ['Hip Thrust Hold'])).json<ImportCommitResponse>();
    expect(commit).toMatchObject({ created: 1 });
    const ringDip = (await lifts()).find((l) => l.name === 'Ring Dip');
    expect((await lifts()).map((l) => l.name)).not.toContain('Hip Thrust Hold');
    expect((await json('PATCH', `/lifts/custom/${ringDip?.id}`, { classification: 'accessory' })).statusCode).toBe(200);

    expect((await undo(commit.batchId)).json<ImportUndoResponse>()).toMatchObject({
      restored: 0,
      skipped: 1,
      flagged: [{ key: ringDip?.id, reason: 'custom lift modified after import' }],
    });
    expect((await lifts()).map((l) => l.name)).toContain('Ring Dip');
  });

  it('excluding a lift imports the file\'s later spelling of it in its place, as for complexes', async () => {
    const commit = (await upload('commit', FILE, 'custom-lifts', ['Ring Dip'])).json<ImportCommitResponse>();

    expect(commit).toMatchObject({ created: 2 });
    const names = (await lifts()).map((l) => l.name);
    expect(names).toContain('RING DIP');
    expect(names).not.toContain('Ring Dip');
  });

  it('keeps a lift the account has used since the import when the import is undone', async () => {
    const commit = (await upload('commit', FILE, 'custom-lifts')).json<ImportCommitResponse>();
    const hipThrust = (await lifts()).find((l) => l.name === 'Hip Thrust Hold');
    const complex = { name: 'Hinge Pair', components: [{ lift: 'Hip Thrust Hold', reps: 5 }, { lift: 'Deadlift', reps: 1 }] };
    expect((await json('POST', '/lifts/complexes', complex)).statusCode).toBe(201);

    expect((await undo(commit.batchId)).json<ImportUndoResponse>()).toMatchObject({
      restored: 1,
      skipped: 1,
      flagged: [{ key: hipThrust?.id, reason: 'custom lift in use since import' }],
    });
    expect((await lifts()).map((l) => l.name).sort()).toEqual(['Hip Thrust Hold', 'Sled Push', 'Zercher Hold']);
  });
});
