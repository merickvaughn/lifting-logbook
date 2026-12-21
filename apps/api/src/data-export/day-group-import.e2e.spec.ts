// In-memory E2E for `day-groups.csv` (#1845): Download My Data writes a program's day groups beside
// its spec, the `day-groups` import reports each group the create route would refuse as a skip
// saying why, undo removes what it created, and exporting then importing into an empty account
// groups the same lifts on the same days.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { InjectOptions } from 'fastify';
import { strFromU8, unzipSync } from 'fflate';
import type {
  CustomLiftResponse,
  ImportCommitResponse,
  ImportPreviewResponse,
  ImportUndoResponse,
  ProgramDayGroupResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';
import {
  MACROCYCLE_ID_HEADER,
} from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

// Leangains plans days at offsets 0, 2 and 4: Days 1, 2 and 3. Day 1 has Bench Press and Cable Row.
const PROGRAM = 'leangains';

describe('day-groups.csv (e2e, in-memory adapters, #1845)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  /** Each test acts as its own user, since the in-memory factory keeps a bundle per user. */
  const as = (user: string) => {
    const headers: Record<string, string> = { authorization: `Bearer ${user}` };
    const inject = (options: InjectOptions) =>
      app.getHttpAdapter().getInstance().inject({ ...options, headers: { ...headers, ...options.headers } });
    const json = (method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown) =>
      inject({
        method,
        url,
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) }),
      });
    const upload = (mode: 'preview' | 'commit', csv: string, destination?: string, fields: Record<string, string> = {}) => {
      const boundary = '----DayGroupImportBoundary';
      return inject({
        method: 'POST',
        url: `/programs/${PROGRAM}/import?mode=${mode}${destination ? `&destination=${destination}` : ''}`,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: [
          `--${boundary}`,
          'Content-Disposition: form-data; name="file"; filename="day-groups.csv"',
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
    const dayGroup = async (offset: number, lifts: { lift: string; occurrence?: number }[], program = PROGRAM) => {
      const res = await json('POST', `/programs/${program}/day-groups`, { offset, lifts });
      expect(res.statusCode).toBe(201);
      return res.json<ProgramDayGroupResponse>();
    };
    const dayGroups = async () => (await json('GET', `/programs/${PROGRAM}/day-groups`)).json<ProgramDayGroupResponse[]>();
    const files = async (): Promise<Record<string, string>> => {
      const res = await json('GET', '/users/me/export');
      expect(res.statusCode).toBe(200);
      return Object.fromEntries(
        Object.entries(unzipSync(new Uint8Array(res.rawPayload))).map(([path, bytes]) => [path, strFromU8(bytes)]),
      );
    };
    const undo = async (batchId: string) =>
      (await json('POST', `/programs/${PROGRAM}/import/${batchId}/undo`)).json<ImportUndoResponse>();
    /** Workout `n` of the program, each lift with its group letter and whether a day group made it. */
    const workout = async (n: number) => {
      if (headers[MACROCYCLE_ID_HEADER] === undefined) {
        expect((await json('POST', `/programs/${PROGRAM}/switch`)).statusCode).toBe(200);
        headers[MACROCYCLE_ID_HEADER] = (await json('GET', `/programs/${PROGRAM}/workouts/1`)).json<WorkoutResponse>().macrocycleId;
      }
      const res = await json('GET', `/programs/${PROGRAM}/workouts/${n}`);
      expect(res.statusCode).toBe(200);
      return res.json<WorkoutResponse>().lifts.map((l) => [l.lift, l.group, l.dayGroupId !== undefined]);
    };
    return { json, upload, dayGroup, dayGroups, files, undo, workout };
  };

  it("writes each program's groups to its own day-groups.csv, custom lifts by name and occurrences from 1", async () => {
    const user = as('day-groups-export');
    const lift = (await user.json('POST', '/lifts/custom', { name: 'Zercher Lunge', classification: 'accessory' })).json<CustomLiftResponse>();
    await user.dayGroup(0, [{ lift: 'Bench Press' }, { lift: 'Cable Row', occurrence: 1 }]);
    await user.dayGroup(2, [{ lift: 'Squat' }, { lift: lift.id }, { lift: 'Leg Curl' }]);
    await user.dayGroup(0, [{ lift: 'Squat' }, { lift: 'Deadlift' }], 'rpt');

    const files = await user.files();

    // Leangains is the root program, the first by name with no active program saved.
    const lines = (path: string) => (files[path] ?? '').split(/\r?\n/).filter((line) => line !== '');
    expect(lines('day-groups.csv')).toEqual([
      'Day Offset,Lift 1,Occurrence 1,Lift 2,Occurrence 2,Lift 3,Occurrence 3',
      '0,Bench Press,1,Cable Row,2,,',
      '2,Squat,1,Zercher Lunge,1,Leg Curl,1',
    ]);
    const others = Object.keys(files).filter((path) => path.endsWith('/day-groups.csv'));
    expect(others).toHaveLength(1);
    expect(lines(others[0] as string)).toEqual(['Day Offset,Lift 1,Occurrence 1,Lift 2,Occurrence 2', '0,Squat,1,Deadlift,1']);
  });

  it('writes no day-groups.csv for an account without groups', async () => {
    const user = as('day-groups-export-none');
    await user.dayGroup(0, [{ lift: 'Bench Press' }, { lift: 'Cable Row' }]);
    const [group] = await user.dayGroups();
    expect((await user.json('DELETE', `/programs/${PROGRAM}/day-groups/${group?.id}`)).statusCode).toBe(204);

    expect(Object.keys(await user.files()).filter((path) => path.endsWith('day-groups.csv'))).toEqual([]);
  });

  // One row per refusal the create route makes, then one the program already has and one that imports.
  const FILE = [
    'Day Offset,Lift 1,Occurrence 1,Lift 2,Occurrence 2,Lift 3,Occurrence 3',
    '1,Squat,,Leg Curl,,,',
    '4,Squat,,,,,',
    '2,Squat,,Back Squat,,,',
    '2,Squat,,Bnech Press,,,',
    '0,Bench Press,,Leg Curl,,,',
    '0,Bench Press,,Cable Row,,,',
    '2,Squat,,Leg Curl,,Calf Raise,',
    '2,Squat,2,Calf Raise,,,',
    '2,Calf Raise,,Deadlift,,,',
    '',
  ].join('\n');

  it('previews each group the program would refuse as a skip saying why, by its program day', async () => {
    const user = as('day-groups-import-preview');
    await user.dayGroup(0, [{ lift: 'Bench Press' }, { lift: 'Cable Row' }]);

    const res = await user.upload('preview', FILE);

    expect(res.statusCode).toBe(200);
    const body = res.json<ImportPreviewResponse>();
    expect(body.classification.type).toBe('day-groups');
    expect(body.errors).toEqual([]);
    expect(body.preview?.deltas.map((d) => [d.label, d.kind, d.message])).toEqual([
      ['Day offset 1: Squat, Leg Curl', 'skip', 'This program has no day at Day Offset 1; its days are at 0, 2, 4'],
      ['Day 3: Squat', 'skip', 'A group has 2 to 10 lifts: two make a superset, three or more a circuit.'],
      ['Day 2: Squat, Back Squat', 'skip', 'Back Squat is in the group twice. A group has each lift once.'],
      ['Day 2: Squat, Bnech Press', 'skip', 'This account has no lift named "Bnech Press"'],
      ['Day 1: Bench Press, Leg Curl', 'skip', 'Bench Press is already in a group on this day'],
      // The same group the program has: that file was imported already, so nothing to say.
      ['Day 1: Bench Press, Cable Row', 'skip', undefined],
      ['Day 2: Squat, Leg Curl, Calf Raise', 'create', undefined],
      // A later occurrence of Squat is another member; Calf Raise is in the file's earlier group.
      ['Day 2: Squat (2), Calf Raise', 'skip', 'Calf Raise is already in a group on this day'],
      ['Day 2: Calf Raise, Deadlift', 'skip', 'Calf Raise is already in a group on this day'],
    ]);
    expect(body.preview).toMatchObject({ creates: 1, skips: 8 });
    expect(body.preview?.unknownLifts).toBeUndefined();
  });

  it('skips a group of more than ten lifts for its size, rather than cutting it short', async () => {
    const user = as('day-groups-import-eleven');
    const lifts = ['Squat', 'Leg Curl', 'Deadlift', 'Bench Press', 'Barbell Row', 'Dip', 'Chin-up', 'Calf Raise', 'Face Pull', 'Hammer Curl', 'Front Squat'];
    const csv = `Day Offset,${lifts.map((_, i) => `Lift ${i + 1}`).join(',')}\n2,${lifts.join(',')}\n`;

    const res = await user.upload('preview', csv, 'day-groups');

    expect(res.statusCode).toBe(200);
    expect(res.json<ImportPreviewResponse>().preview?.deltas).toEqual([
      expect.objectContaining({ kind: 'skip', message: 'A group has 2 to 10 lifts: two make a superset, three or more a circuit.' }),
    ]);
  });

  it('fails a row with a bad day offset or occurrence as a row error', async () => {
    const user = as('day-groups-import-errors');
    const res = await user.upload('preview', 'Day Offset,Lift 1,Occurrence 1,Lift 2,Occurrence 2\n-1,Squat,1,Dip,1\n0,Squat,0,Dip,1\n', 'day-groups');

    expect(res.statusCode).toBe(200);
    expect(res.json<ImportPreviewResponse>().errors.map((e) => [e.row, e.code])).toEqual([
      [1, 'day-group-invalid'],
      [2, 'day-group-invalid'],
    ]);
  });

  it('commits the groups it can, excludes one by its key, and undo removes what it created', async () => {
    const user = as('day-groups-import-commit');
    await user.dayGroup(0, [{ lift: 'Bench Press' }, { lift: 'Cable Row' }]);
    const csv = 'Day Offset,Lift 1,Occurrence 1,Lift 2,Occurrence 2\n2,Squat,1,Leg Curl,1\n4,Deadlift,1,Chin-up,2\n0,Bench Press,1,Cable Row,1\n';

    const res = await user.upload('commit', csv, 'day-groups', { excludeKeys: JSON.stringify(['Day offset 4: Deadlift, Chin-up (2)']) });

    expect(res.statusCode).toBe(200);
    const commit = res.json<ImportCommitResponse>();
    expect(commit).toMatchObject({ destination: 'day-groups', created: 1, skipped: 1 });
    expect((await user.dayGroups()).map((g) => [g.offset, g.lifts.map((l) => l.lift)])).toEqual([
      [0, ['Bench Press', 'Cable Row']],
      [2, ['Squat', 'Leg Curl']],
    ]);

    expect(await user.undo(commit.batchId)).toMatchObject({ restored: 1, skipped: 0 });
    expect((await user.dayGroups()).map((g) => g.offset)).toEqual([0]);
  });

  it('keeps nothing to undo for a group deleted since the import, and says so', async () => {
    const user = as('day-groups-import-undo-deleted');
    const commit = (await user.upload('commit', 'Day Offset,Lift 1,Lift 2\n2,Squat,Leg Curl\n', 'day-groups')).json<ImportCommitResponse>();
    const [group] = await user.dayGroups();
    expect((await user.json('DELETE', `/programs/${PROGRAM}/day-groups/${group?.id}`)).statusCode).toBe(204);

    expect(await user.undo(commit.batchId)).toMatchObject({
      restored: 0,
      skipped: 1,
      flagged: [{ key: group?.id, reason: 'day group no longer exists' }],
    });
  });

  // A name resolves against live lifts only, so no row can match a stored group whose member was
  // deleted, and the preview has no `before` to name that member in (#2568).
  it("doesn't resolve a deleted custom lift a stored group names", async () => {
    const user = as('day-groups-import-deleted-lift');
    const lift = (await user.json('POST', '/lifts/custom', { name: 'Gone Lift', classification: 'accessory' })).json<CustomLiftResponse>();
    await user.dayGroup(2, [{ lift: lift.id }, { lift: 'Squat' }]);
    expect((await user.json('DELETE', `/lifts/custom/${lift.id}`)).statusCode).toBe(204);

    const res = await user.upload('preview', 'Day Offset,Lift 1,Lift 2\n2,Gone Lift,Squat\n', 'day-groups');

    const deltas = res.json<ImportPreviewResponse>().preview?.deltas;
    expect(deltas).toEqual([expect.objectContaining({ kind: 'skip', message: 'This account has no lift named "Gone Lift"' })]);
    expect(deltas?.[0]).not.toHaveProperty('before');
  });

  it('round-trips every group into an empty account, which groups the same lifts on the same days', async () => {
    const from = as('day-groups-round-trip-from');
    const lift = (await from.json('POST', '/lifts/custom', { name: 'Zercher Lunge', classification: 'accessory' })).json<CustomLiftResponse>();
    await from.dayGroup(0, [{ lift: 'Bench Press' }, { lift: 'Cable Row' }]);
    await from.dayGroup(2, [{ lift: 'Squat' }, { lift: 'Leg Curl' }]);
    await from.dayGroup(4, [{ lift: lift.id }, { lift: 'Deadlift', occurrence: 1 }]);
    const files = await from.files();

    const to = as('day-groups-round-trip-to');
    expect((await to.upload('commit', files['custom-lifts.csv'] as string, 'custom-lifts')).statusCode).toBe(200);
    // The wizard reads the exported file as day groups on its own.
    const preview = (await to.upload('preview', files['day-groups.csv'] as string)).json<ImportPreviewResponse>();
    expect(preview.classification.type).toBe('day-groups');
    const commit = await to.upload('commit', files['day-groups.csv'] as string, 'day-groups');
    expect(commit.json<ImportCommitResponse>()).toMatchObject({ destination: 'day-groups', created: 3, skipped: 0 });

    const members = (groups: ProgramDayGroupResponse[]) => groups.map((g) => [g.offset, g.lifts.map((l) => [l.name, l.occurrence])]);
    expect(members(await to.dayGroups())).toEqual(members(await from.dayGroups()));
    for (const n of [1, 2, 3]) expect(await to.workout(n)).toEqual(await from.workout(n));
    expect((await from.workout(1)).filter(([, , byDayGroup]) => byDayGroup)).toHaveLength(2);
  });
});
