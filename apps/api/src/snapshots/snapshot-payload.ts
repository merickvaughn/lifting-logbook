import { promisify } from 'node:util';
import { isDate } from 'node:util/types';
import { gunzip as gunzipCallback, gzip as gzipCallback } from 'node:zlib';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { OverwriteChanges, StoredSnapshot } from '../ports/IDataSnapshotRepository';
import { TrainingData } from '../ports/ITrainingDataRepository';

// The async calls, so compressing a long history doesn't block the event loop while its
// transaction holds the locks.
const gzip = promisify(gzipCallback);
const gunzip = promisify(gunzipCallback);

/**
 * A snapshot's rows as stored in `data_snapshot.rows` (#1309, proposal decision 21): JSON with
 * each `Date` written as `{"$date": ISO}`, so it comes back a `Date`, gzip-compressed.
 * `version` lets a later release read an older snapshot during its 30 days.
 */
const PAYLOAD_VERSION = 1;

interface Payload {
  version: number;
  data: TrainingData;
  /** An overwrite's changes (#1182). A clear's payload has none. */
  overwrite?: OverwriteChanges;
}

/** A snapshot's rows, and an overwrite's changes beside them. */
export type SnapshotContents = Pick<StoredSnapshot, 'data' | 'overwrite'>;

/** Rows revived between two yields to the event loop. */
const ROWS_PER_TURN = 2_000;

/**
 * `value` with each `{"$date": ISO}` in it, as `encodeSnapshotRows` writes a `Date`, made a `Date`
 * again, in place. A walk after a plain `JSON.parse` rather than a reviver, which calls back on
 * every value and took about 880 ms on a 78,000-set payload (#1350).
 */
function reviveDates(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = reviveDates(value[i]);
    return value;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 1 && keys[0] === '$date' && typeof record['$date'] === 'string') return new Date(record['$date']);
  for (const key of keys) record[key] = reviveDates(record[key]);
  return record;
}

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function encodeSnapshotRows({ data, overwrite }: SnapshotContents): Promise<Buffer> {
  const payload: Payload = { version: PAYLOAD_VERSION, data, ...(overwrite ? { overwrite } : {}) };
  // `this[key]` is the value before `Date.prototype.toJSON` turned it into a string. `isDate`
  // rather than `instanceof`, which misses a Date made in another realm, such as one a Jest
  // sandbox's caller passed in.
  const json = JSON.stringify(payload, function (this: Record<string, unknown>, key: string, value: unknown) {
    const raw = this[key];
    return isDate(raw) ? { $date: raw.toISOString() } : value;
  });
  return gzip(Buffer.from(json, 'utf8'));
}

export async function decodeSnapshotRows(rows: Buffer): Promise<SnapshotContents> {
  const payload = JSON.parse((await gunzip(rows)).toString('utf8')) as Payload;
  if (payload.version !== PAYLOAD_VERSION) {
    throw new Error(`snapshot payload version ${payload.version} is not one this release reads`);
  }
  // A long history's rows are revived a turn at a time, so other requests run in between.
  for (const table of Object.values(payload.data) as unknown[][]) {
    for (let i = 0; i < table.length; i++) {
      if (i > 0 && i % ROWS_PER_TURN === 0) await nextTurn();
      table[i] = reviveDates(table[i]);
    }
  }
  reviveDates(payload.overwrite);
  // A snapshot taken before workout end marks (#2850) holds none. Every workout it logged was
  // finished or given up, so each is marked ended, as the migration marked the stored ones.
  payload.data.workoutEndMarks ??= endMarksOf(payload.data.liftRecords);
  return { data: payload.data, ...(payload.overwrite ? { overwrite: payload.overwrite } : {}) };
}

/**
 * One end mark per workout the sets were logged in, as of the last of them where known (the latest
 * `createdAt`), else now, as the migration's `COALESCE(MAX("createdAt"), CURRENT_TIMESTAMP)`.
 * Non-cycle workouts get none, as the migration gives them none: their numbers are reused once
 * deleted, and nothing would clear a mark left on one.
 */
function endMarksOf(liftRecords: TrainingData['liftRecords']): TrainingData['workoutEndMarks'] {
  const marks = new Map<string, { program: string; macrocycleNum: number; workoutNum: number; savedAt?: Date }>();
  for (const { program, macrocycleNum, workoutNum, createdAt } of liftRecords) {
    // A stored set always has both numbers; the row type marks them optional for other tables.
    if (macrocycleNum === undefined || workoutNum === undefined || program === NON_CYCLE_PROGRAM) continue;
    const key = `${program}:${macrocycleNum}:${workoutNum}`;
    const mark = marks.get(key) ?? { program, macrocycleNum, workoutNum };
    if (isDate(createdAt) && (mark.savedAt === undefined || createdAt > mark.savedAt)) mark.savedAt = createdAt;
    marks.set(key, mark);
  }
  const now = new Date();
  return [...marks.values()].map(({ savedAt, ...mark }) => ({ ...mark, endedAt: savedAt ?? now }));
}
