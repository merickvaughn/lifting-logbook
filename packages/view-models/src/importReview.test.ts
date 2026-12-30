import type { CustomLiftResponse, ImportDelta, ImportUnknownLift } from '@lifting-logbook/types';
import {
  buildLiftLookup,
  mapMaxLifts,
  mapUnknownLifts,
  pendingUnknownLifts,
  resolveLiftValue,
  reviewCounts,
  rowLiftText,
  visibleDeltas,
} from './importReview';
import type { EditableMax } from './trainingMaxCommit';

const custom = (id: string, name: string): CustomLiftResponse => ({ id, name }) as CustomLiftResponse;

const delta = (key: string, extra: Partial<ImportDelta> = {}): ImportDelta => ({ key, label: key, kind: 'create', ...extra });

describe('visibleDeltas', () => {
  const rows = [
    delta('new'),
    delta('upd', { kind: 'update' }),
    delta('skip', { kind: 'skip' }),
    delta('amb', { status: 'ambiguous' }),
    delta('inc', { kind: 'update', status: 'incomplete' }),
  ];
  const keys = (filter: Parameters<typeof visibleDeltas>[1], snapshot: string[] = []) =>
    visibleDeltas(rows, filter, new Set(snapshot)).map((d) => d.key);

  it('counts a flagged row under its flag, not as a new row or an update', () => {
    expect(keys('all')).toEqual(['new', 'upd', 'skip', 'amb', 'inc']);
    expect(keys('new')).toEqual(['new']);
    expect(keys('updates')).toEqual(['upd']);
    expect(keys('skips')).toEqual(['skip']);
    expect(keys('ambiguous')).toEqual(['amb']);
    expect(keys('incomplete')).toEqual(['inc']);
  });

  it('lists the needs-lift snapshot, not whatever needs a lift now', () => {
    expect(keys('needs-lift', ['amb', 'new'])).toEqual(['new', 'amb']);
  });
});

describe('resolving a row lift text', () => {
  const lookup = buildLiftLookup([custom('c1', 'Zercher Squat'), custom('c2', 'squat')]);

  it('takes an exact match as written, before any case-insensitive one', () => {
    expect(resolveLiftValue(lookup, '  Squat ')).toBe('Squat');
    expect(resolveLiftValue(lookup, 'squat')).toBe('squat');
    expect(resolveLiftValue(lookup, 'c1')).toBe('c1');
  });

  it('gives the canonical spelling for other casings, and nothing for blank or unknown text', () => {
    expect(resolveLiftValue(lookup, 'zercher squat')).toBe('Zercher Squat');
    expect(resolveLiftValue(lookup, '   ')).toBeUndefined();
    expect(resolveLiftValue(lookup, 'Snatch Balance Nope')).toBeUndefined();
  });

  it('resolves nothing for a casing two lifts share, so the lifter picks one', () => {
    expect(resolveLiftValue(lookup, 'SQUAT')).toBeUndefined();
  });

  it("keeps a cleared input empty instead of falling back to the file's text", () => {
    const row = delta('r', { rowIndex: 3, originalLift: 'Squats' });
    expect(rowLiftText(new Map([[3, '']]), row)).toBe('');
    expect(rowLiftText(new Map(), row)).toBe('Squats');
  });
});

describe('reviewCounts', () => {
  it('counts incomplete rows and the ambiguous rows whose text names no lift, leaving out excluded ones', () => {
    const rows = [
      delta('a1', { status: 'ambiguous', rowIndex: 1 }),
      delta('a2', { status: 'ambiguous', rowIndex: 2 }),
      delta('a3', { status: 'ambiguous', rowIndex: 3 }),
      delta('i1', { status: 'incomplete' }),
      delta('i2', { status: 'incomplete' }),
    ];
    const text: Record<string, string> = { a1: 'Squat', a2: 'Squatz', a3: 'Squatz' };
    const counts = reviewCounts(
      rows,
      new Set(['a3', 'i2']),
      (d) => text[d.key] ?? '',
      (raw) => (raw === 'Squat' ? 'Squat' : undefined),
    );
    expect([...counts.needsLiftKeys]).toEqual(['a2']);
    expect(counts.incomplete).toBe(1);
    expect(counts.excluded).toBe(2);
  });
});

describe('mapMaxLifts', () => {
  const max = (lift: string, weight: string): EditableMax => ({ lift, label: lift, weight }) as EditableMax;
  const resolve = (raw: string) => (raw === 'Back Squat' || raw === 'Deadlift' ? raw : undefined);

  it('maps a row whose text names a lift and counts one whose text names none', () => {
    const result = mapMaxLifts(
      [max('Squats', '300'), max('Pulls', '400'), max('Bench Press', '200')],
      new Map([['Squats', 'Back Squat'], ['Pulls', 'Deadlfit']]),
      new Set(),
      [],
      resolve,
    );
    expect([...result.mappedMaxLifts]).toEqual([['Squats', 'Back Squat']]);
    expect(result.unmatchedMaxCount).toBe(1);
    expect(result.maxLiftClashes.size).toBe(0);
  });

  it('holds a mapped row that lands on a lift another sent row sets, naming that row', () => {
    const result = mapMaxLifts(
      [max('Squats', '300'), max('Back Squat', '310')],
      new Map([['Squats', 'Back Squat']]),
      new Set(),
      [],
      resolve,
    );
    expect([...result.maxLiftClashes]).toEqual([['Squats', 'Back Squat']]);
  });

  it("doesn't clash with a row whose weight was cleared, since it isn't sent", () => {
    const result = mapMaxLifts(
      [max('Squats', '300'), max('Back Squat', '')],
      new Map([['Squats', 'Back Squat']]),
      new Set(),
      [],
      resolve,
    );
    expect(result.maxLiftClashes.size).toBe(0);
  });
});

describe('unknown lift names', () => {
  const unknown = (spelling: string, keys: string[]): ImportUnknownLift => ({ spelling, keys }) as ImportUnknownLift;

  it('drops a name whose rows are all excluded', () => {
    const pending = pendingUnknownLifts([unknown('Pullz', ['r1', 'r2']), unknown('Rowz', ['r3'])], new Set(['r1', 'r3']));
    expect(pending.map((u) => u.spelling)).toEqual(['Pullz']);
  });

  it('maps the names whose text resolves and counts the rest as unmapped', () => {
    const result = mapUnknownLifts(
      [unknown('Pullz', ['r1']), unknown('Rowz', ['r2'])],
      new Map([['Pullz', 'Deadlift']]),
      (raw) => (raw === 'Deadlift' ? raw : undefined),
    );
    expect([...result.mappedUnknownLifts]).toEqual([['Pullz', 'Deadlift']]);
    expect(result.unmappedUnknownCount).toBe(1);
  });
});
