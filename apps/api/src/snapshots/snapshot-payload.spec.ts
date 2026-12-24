import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { TRAINING_TABLES, TrainingData } from '../ports/ITrainingDataRepository';
import { decodeSnapshotRows, encodeSnapshotRows } from './snapshot-payload';

const empty = (): TrainingData =>
  Object.fromEntries(TRAINING_TABLES.map((t) => [t, []])) as unknown as TrainingData;

describe('snapshot payload (#1309)', () => {
  it('brings dates back as dates and leaves strings that look like dates alone', async () => {
    const data = empty();
    data.liftRecords.push({ program: '5-3-1', date: new Date('2025-06-02T00:00:00.000Z'), notes: '2025-06-02T00:00:00.000Z' });

    const [row] = (await decodeSnapshotRows(await encodeSnapshotRows({ data }))).data.liftRecords;

    expect(row?.['date']).toEqual(new Date('2025-06-02T00:00:00.000Z'));
    expect(row?.['notes']).toBe('2025-06-02T00:00:00.000Z');
  });

  it('keeps a date made in another realm, as structuredClone makes under Jest', async () => {
    const data = empty();
    data.macrocycles.push({ program: '5-3-1', startDate: runInNewContext('new Date("2025-01-06T00:00:00.000Z")') as Date });

    const decoded = (await decodeSnapshotRows(await encodeSnapshotRows({ data }))).data;

    expect(decoded.macrocycles[0]?.['startDate']).toEqual(new Date('2025-01-06T00:00:00.000Z'));
  });

  // #2850: a snapshot taken before end marks has no such table; its logged workouts were all
  // finished or given up, so each comes back ended, once, as the migration marked stored ones:
  // as of its last set's save time where known, and non-cycle workouts not at all.
  it('marks each workout of a snapshot taken before end marks as ended', async () => {
    const { workoutEndMarks: _none, ...before } = empty();
    const saved = (iso: string) => ({ $date: iso });
    before.liftRecords.push(
      { program: '5-3-1', macrocycleNum: 1, workoutNum: 1, setNum: 1, createdAt: saved('2025-06-02T10:00:00.000Z') },
      { program: '5-3-1', macrocycleNum: 1, workoutNum: 1, setNum: 2, createdAt: saved('2025-06-02T10:05:00.000Z') },
      { program: '5-3-1', macrocycleNum: 2, workoutNum: 1, setNum: 1, createdAt: null },
      { program: 'non-cycle', macrocycleNum: 0, workoutNum: 1, setNum: 1, createdAt: saved('2025-06-03T10:00:00.000Z') },
    );
    const json = JSON.stringify({ version: 1, data: before });

    const startedAt = Date.now();
    const decoded = await decodeSnapshotRows(gzipSync(Buffer.from(json)));

    const marks = decoded.data.workoutEndMarks;
    expect(marks.map(({ program, macrocycleNum, workoutNum }) => [program, macrocycleNum, workoutNum])).toEqual([
      ['5-3-1', 1, 1],
      ['5-3-1', 2, 1],
    ]);
    expect(marks[0]?.['endedAt']).toEqual(new Date('2025-06-02T10:05:00.000Z'));
    // No save time on its sets, so it is ended as of the decode.
    const unknownSave = marks[1]?.['endedAt'];
    expect(unknownSave instanceof Date && unknownSave.getTime() >= startedAt).toBe(true);
  });

  it('keeps the end marks a snapshot holds, adding none', async () => {
    const data = empty();
    data.liftRecords.push({ program: '5-3-1', macrocycleNum: 1, workoutNum: 1, setNum: 1 });

    const decoded = await decodeSnapshotRows(await encodeSnapshotRows({ data }));

    expect(decoded.data.workoutEndMarks).toEqual([]);
  });

  it('decodes a payload the encoder before #1350 wrote', async () => {
    // Written by `encodeSnapshotRows` as it was before decoding stopped using a reviver, gzip aside.
    const json =
      '{"version":1,"data":{' +
      TRAINING_TABLES.filter((t) => t !== 'liftRecords').map((t) => `"${t}":[]`).join(',') +
      ',"liftRecords":[{"program":"5-3-1","date":{"$date":"2025-06-02T00:00:00.000Z"},"notes":"2025-06-02T00:00:00.000Z"}]},' +
      '"overwrite":{"macrocycles":[],"dashboards":[{"program":"5-3-1","macrocycleId":"m1","macrocycleDate":{"$date":"2025-05-05T00:00:00.000Z"},"macrocycleStartWeekday":"Monday","to":{"$date":"2025-06-02T00:00:00.000Z"}}]}}';

    const decoded = await decodeSnapshotRows(gzipSync(Buffer.from(json)));

    expect(decoded.data.liftRecords).toEqual([
      { program: '5-3-1', date: new Date('2025-06-02T00:00:00.000Z'), notes: '2025-06-02T00:00:00.000Z' },
    ]);
    expect(decoded.overwrite?.dashboards[0]).toEqual({
      program: '5-3-1',
      macrocycleId: 'm1',
      macrocycleDate: new Date('2025-05-05T00:00:00.000Z'),
      macrocycleStartWeekday: 'Monday',
      to: new Date('2025-06-02T00:00:00.000Z'),
    });
  });

  it('lets other work run while it brings a long history’s dates back (#1350)', async () => {
    const data = empty();
    for (let i = 0; i < 10_000; i++) data.liftRecords.push({ program: '5-3-1', date: new Date(Date.UTC(2020, 0, 1 + i)), setNum: 1 });
    const rows = await encodeSnapshotRows({ data });
    let ranDuringDecode = false;
    const parse = JSON.parse.bind(JSON);
    // Once the payload is parsed, queue other work; it runs before decoding ends only if decoding yields.
    const spy = jest.spyOn(JSON, 'parse').mockImplementation((...args: Parameters<typeof JSON.parse>) => {
      setImmediate(() => (ranDuringDecode = true));
      return parse(...args);
    });

    const decoded = await decodeSnapshotRows(rows).finally(() => spy.mockRestore());

    expect(ranDuringDecode).toBe(true);
    expect(decoded.data.liftRecords[9_999]?.['date']).toEqual(new Date(Date.UTC(2020, 0, 10_000)));
  });

  it('refuses a payload version this release doesn’t read', async () => {
    const rows = gzipSync(Buffer.from(JSON.stringify({ version: 2, data: empty() })));

    await expect(decodeSnapshotRows(rows)).rejects.toThrow('snapshot payload version 2 is not one this release reads');
  });
});
