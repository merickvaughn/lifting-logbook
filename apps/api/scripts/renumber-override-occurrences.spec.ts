import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { OverrideRow, RecordRow, planWorkout, readBackup } from './renumber-override-occurrences';

let ids = 0;
const replace = (lift: string, replacedBy: string, extra: Partial<OverrideRow> = {}): OverrideRow => ({
  id: `o${++ids}`,
  lift,
  action: 'replace',
  replacedBy,
  occurrence: 0,
  replacedByOccurrence: null,
  ...extra,
});
const DEPLOYED_ON = new Date('2026-12-08T00:00:00Z');
const BEFORE = new Date('2026-12-01T00:00:00Z');
const set = (id: string, lift: string, occurrence: number, complex: string | null = null, date = BEFORE): RecordRow => ({
  id,
  lift,
  occurrence,
  complex,
  date,
});
const plan = (dayLifts: string[], rows: OverrideRow[], records: RecordRow[]) => planWorkout(dayLifts, rows, records, DEPLOYED_ON);

describe('planWorkout (#1637)', () => {
  it('changes nothing on a workout with no replace saved before #1637', () => {
    expect(plan(['Squat'], [replace('Squat', 'Front Squat', { replacedByOccurrence: 0 })], [set('r1', 'Squat', 0)])).toEqual({
      backfills: [],
      moves: [],
    });
  });

  it('backfills a swap to a lift the day doesn’t plan, moving no set', () => {
    const swap = replace('Bench Press', 'Row');
    expect(plan(['Squat', 'Bench Press'], [swap], [set('r1', 'Row', 0)])).toEqual({
      backfills: [{ id: swap.id, replacedByOccurrence: 0 }],
      moves: [],
    });
  });

  it('trades the sets of two slots whose numbers changed places: a swap ahead of the spec lift', () => {
    // Before #1637: [Squat 0 (← Bench Press), Squat 1]. Now the spec Squat is 0 and the swap 1.
    const swap = replace('Bench Press', 'Squat');
    const result = plan(['Bench Press', 'Squat'], [swap], [set('swapped', 'Squat', 0), set('spec', 'Squat', 1), set('bench', 'Bench Press', 0)]);
    expect(result).toEqual({
      backfills: [{ id: swap.id, replacedByOccurrence: 1 }],
      moves: [
        { id: 'swapped', from: 0, to: 1 },
        { id: 'spec', from: 1, to: 0 },
      ],
    });
  });

  it('moves the sets of a swap between two spec rows of the lift, and of the second spec row', () => {
    // Before: Squat 0, 1 (← Bench Press), 2. Now: 0, 2 (← Bench Press), 1.
    const swap = replace('Bench Press', 'Squat');
    const result = plan(['Squat', 'Bench Press', 'Squat'], [swap], [set('a', 'Squat', 0), set('b', 'Squat', 1), set('c', 'Squat', 2)]);
    expect(result.backfills).toEqual([{ id: swap.id, replacedByOccurrence: 2 }]);
    expect(result.moves).toEqual([
      { id: 'b', from: 1, to: 2 },
      { id: 'c', from: 2, to: 1 },
    ]);
  });

  it('moves a set stored under the lift’s catalog id, and leaves a complex set alone', () => {
    const swap = replace('Bench Press', 'Squat');
    const result = plan(['Bench Press', 'Squat'], [swap], [set('by-id', 'back-squat', 0), set('complex', 'Squat', 0, 'Squat complex')]);
    expect(result.moves).toEqual([{ id: 'by-id', from: 0, to: 1 }]);
  });

  it('backfills but moves no set on a workout that already has a row saved after #1637', () => {
    const legacy = replace('Bench Press', 'Squat');
    const result = plan(
      ['Bench Press', 'Squat'],
      [legacy, replace('Squat', 'Front Squat', { occurrence: 1, replacedByOccurrence: 0 })],
      [set('a', 'Squat', 0)],
    );
    expect(result).toEqual({ backfills: [{ id: legacy.id, replacedByOccurrence: 1 }], moves: [], skipped: 'already-new' });
  });

  it('adds a row for each other occurrence a replace acted on before #1637', () => {
    // Before #1637 a replace acted on every occurrence of its lift; now a row acts on one.
    const swap = replace('Squat', 'Front Squat', { createdAt: BEFORE });
    const result = plan(['Squat', 'Bench Press', 'Squat'], [swap], [set('a', 'Front Squat', 1)]);
    expect(result).toEqual({
      backfills: [{ id: swap.id, replacedByOccurrence: 0 }],
      retargets: [],
      inserts: [{ ...swap, id: `${swap.id}~01`, occurrence: 1, replacedByOccurrence: 1, after: swap.id }],
      moves: [],
    });
  });

  it('adds a row for each other occurrence a remove dropped before #1637', () => {
    const drop: OverrideRow = { ...replace('Squat', ''), action: 'remove', replacedBy: null };
    const result = plan(['Squat', 'Bench Press', 'Squat'], [drop], []);
    expect(result).toEqual({
      backfills: [],
      retargets: [],
      inserts: [{ ...drop, id: `${drop.id}~01`, occurrence: 1, after: drop.id }],
      moves: [],
    });
  });

  it('leaves a remove written from the deploy on as it is', () => {
    const drop: OverrideRow = { ...replace('Squat', ''), action: 'remove', replacedBy: null, createdAt: DEPLOYED_ON };
    expect(plan(['Squat', 'Bench Press', 'Squat'], [drop], [])).toEqual({ backfills: [], moves: [], skipped: 'already-new' });
  });

  it('backfills but rebuilds nothing when two rows share a write time, so their order isn’t known', () => {
    const swap = replace('Squat', 'Front Squat', { createdAt: BEFORE });
    const other = replace('Bench Press', 'Row', { createdAt: BEFORE });
    const result = plan(['Squat', 'Bench Press', 'Squat'], [swap, other], []);
    expect(result).toEqual({
      backfills: [
        { id: swap.id, replacedByOccurrence: 0 },
        { id: other.id, replacedByOccurrence: 0 },
      ],
      moves: [],
      skipped: 'plan-differs',
    });
  });

  it('rotates three slots of one lift whose numbers all changed', () => {
    // Before: Squat 0 (← Bench Press), 1, 2. Now: Squat 2 (← Bench Press), 0, 1.
    const swap = replace('Bench Press', 'Squat');
    const result = plan(['Bench Press', 'Squat', 'Squat'], [swap], [set('swapped', 'Squat', 0), set('spec', 'Squat', 1)]);
    expect(result.skipped).toBeUndefined();
    expect(result.moves.map((m) => [m.id, m.from, m.to])).toEqual([
      ['swapped', 0, 2],
      ['spec', 1, 0],
    ]);
  });

  it('moves no set when one would land on an occurrence whose own sets stay', () => {
    // Before #1637 the day listed [B 0 (in C's slot)]; now that swap is B 1. A set already stored at
    // B 1 isn't one the plan moves, so moving B 0 onto it would merge two slots' sets.
    const swap = replace('C', 'B');
    const result = plan(['C'], [replace('B', 'A'), replace('A', 'B'), swap], [set('swapped', 'B', 0), set('held', 'B', 1)]);
    expect(result.skipped).toBe('occurrence-taken');
    expect(result.moves).toEqual([]);
    expect(result.backfills).toContainEqual({ id: swap.id, replacedByOccurrence: 1 });
  });

  it('moves no set onto the key of a complex’s set', () => {
    // A complex's set shares the natural key, and an import can store one at a low occurrence.
    const swap = replace('Bench Press', 'Squat');
    const records = [{ ...set('ordinary', 'Squat', 0), setNum: 1 }, { ...set('in-complex', 'Squat', 1, 'Complex A'), setNum: 1 }];
    const result = plan(['Bench Press', 'Squat'], [swap], records);
    expect(result).toEqual({ backfills: [{ id: swap.id, replacedByOccurrence: 1 }], moves: [], skipped: 'occurrence-taken' });
  });

  it('moves no set an import’s undo still finds by its key', () => {
    const swap = replace('Bench Press', 'Squat');
    const records = [set('swapped', 'Squat', 0), set('own', 'Squat', 1)];
    const result = planWorkout(['Bench Press', 'Squat'], [swap], records, DEPLOYED_ON, new Set(['own']));
    expect(result).toEqual({ backfills: [{ id: swap.id, replacedByOccurrence: 1 }], moves: [], skipped: 'in-import-batch' });
  });

  it('moves no set once the lift has a set logged on or after the deploy date', () => {
    // Sets logged since then used the new numbers, which can't be told apart from the old ones.
    const swap = replace('Bench Press', 'Squat');
    const records = [set('swapped', 'Squat', 0), set('new', 'Squat', 1, null, DEPLOYED_ON)];
    const result = plan(['Bench Press', 'Squat'], [swap], records);
    expect(result).toEqual({ backfills: [{ id: swap.id, replacedByOccurrence: 1 }], moves: [], skipped: 'logged-since-deploy' });
  });
});

describe('readBackup', () => {
  const file = (data: unknown) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renumber-backup-'));
    const p = path.join(dir, 'b.json');
    fs.writeFileSync(p, JSON.stringify(data));
    return p;
  };

  it('reads a well-formed backup', () => {
    const backup = {
      capturedAt: 'now',
      overrides: [{ id: 'o1', replacedByOccurrence: null }],
      retargeted: [{ id: 'o2', occurrence: 0 }],
      created: ['o2~01'],
      records: [{ id: 'r1', occurrence: 1 }],
    };
    expect(readBackup(file(backup))).toEqual(backup);
  });

  it('refuses a file that isn’t one, so --restore never acts on it', () => {
    expect(() => readBackup(file({ overrides: [{ id: 1 }] }))).toThrow('is not a renumber-override-occurrences backup');
  });
});
