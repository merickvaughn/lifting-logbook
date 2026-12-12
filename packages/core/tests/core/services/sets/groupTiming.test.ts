import {
  formatGroupTiming,
  groupTimingConflicts,
  keptGroupTiming,
  parseGroupTiming,
  readGroupTiming,
} from '@src/core';

const cap = { kind: 'cap' as const, seconds: 900 };
const every = { kind: 'interval' as const, seconds: 60, rounds: 10 };

// A group's timing as a spec file and the database write it (#2064).
describe('parseGroupTiming and formatGroupTiming (#2064)', () => {
  it.each([
    ['cap 15m', cap],
    ['cap 90s', { kind: 'cap', seconds: 90 }],
    ['every 60s x10', every],
  ])('reads %j and writes it back unchanged', (text, timing) => {
    expect(parseGroupTiming(text)).toEqual({ timing });
    expect(formatGroupTiming(timing as typeof cap)).toBe(text);
  });

  it('writes a cap of whole minutes in minutes', () => {
    expect(formatGroupTiming({ kind: 'cap', seconds: 120 })).toBe('cap 2m');
  });

  it.each(['cap 0m', 'cap 59s', 'cap 3601s', 'every 0s x10', 'every 60s x0', 'cap', 'every 60s', '15m'])(
    'refuses %j',
    (text) => expect(parseGroupTiming(text)).toHaveProperty('problem'),
  );

  it('accepts the bounds themselves: a cap of 1 and 60 minutes, 600 seconds, 25 rounds', () => {
    for (const text of ['cap 1m', 'cap 60m', 'every 600s x1', 'every 1s x25'])
      expect(parseGroupTiming(text)).toHaveProperty('timing');
  });
});

// Tabata-style work/rest timing (#2150).
describe('a work/rest timing (#2150)', () => {
  const tabata = { kind: 'workrest' as const, workSeconds: 20, restSeconds: 10, rounds: 8 };

  it('reads 20s on 10s off x8 in any case and spacing, and writes it back unchanged', () => {
    expect(parseGroupTiming('20s on 10s off x8')).toEqual({ timing: tabata });
    expect(parseGroupTiming('  20S ON 10s  OFF x 8 ')).toEqual({ timing: tabata });
    expect(formatGroupTiming(tabata)).toBe('20s on 10s off x8');
    expect(readGroupTiming(formatGroupTiming(tabata))).toEqual(tabata);
  });

  it.each([
    ['0s on 10s off x8', "A work/rest timing's work runs from 1 to 600 seconds"],
    ['20s on 0s off x8', "A work/rest timing's rest runs from 1 to 600 seconds"],
    ['601s on 10s off x8', "A work/rest timing's work runs from 1 to 600 seconds"],
    ['20s on 10s off x26', 'A work/rest timing runs for 1 to 25 rounds'],
    ['20s on 10s off x0', 'A work/rest timing runs for 1 to 25 rounds'],
  ])('refuses %j with its bound', (text, problem) => {
    expect(parseGroupTiming(text)).toEqual({ problem });
  });

  it.each(['20s on x8', '20s 10s x8', '20s on 10s off'])('refuses %j as unreadable', (text) => {
    expect(parseGroupTiming(text)).toEqual({ problem: expect.stringContaining('<seconds>s on <seconds>s off x<rounds>') });
  });

  it('accepts the bounds themselves: 1 and 600 seconds of each, 1 and 25 rounds', () => {
    for (const text of ['1s on 1s off x1', '600s on 600s off x25']) expect(parseGroupTiming(text)).toHaveProperty('timing');
  });

  it('reads a stored work/rest timing, and one missing a field as none', () => {
    expect(readGroupTiming({ ...tabata })).toEqual(tabata);
    expect(readGroupTiming({ kind: 'workrest', workSeconds: 20, rounds: 8 })).toBeNull();
  });
});

describe('readGroupTiming (#2064)', () => {
  it('reads stored text and a stored timing, and anything else as none', () => {
    expect(readGroupTiming('every 60s x10')).toEqual(every);
    expect(readGroupTiming({ ...cap })).toEqual(cap);
    expect(readGroupTiming('cap 99m')).toBeNull();
    expect(readGroupTiming({ kind: 'interval', seconds: 60 })).toBeNull();
    expect(readGroupTiming(null)).toBeNull();
  });
});

describe('keptGroupTiming (#2064)', () => {
  it('stores a timing sent, keeps a stored one only while the row is in its stored group', () => {
    expect(keptGroupTiming(every, cap, 'A', 'A')).toEqual(every);
    expect(keptGroupTiming(null, cap, 'A', 'A')).toBeNull();
    expect(keptGroupTiming(undefined, cap, 'A', 'A')).toEqual(cap);
    expect(keptGroupTiming(undefined, cap, null, 'A')).toBeNull();
  });

  // A row moved from timed group A to group B doesn't bring A's timing into B.
  it('drops a stored timing when the row moves to another group', () => {
    expect(keptGroupTiming(undefined, cap, 'B', 'A')).toBeNull();
    expect(keptGroupTiming(undefined, cap, 'A', null)).toBeNull();
  });
});

describe('groupTimingConflicts (#2064)', () => {
  const at = (group: string | null, groupTiming: typeof cap | typeof every | null, offset = 0) => ({
    week: 1,
    offset,
    group,
    groupTiming,
  });

  it('passes groups whose rows agree, and the same letter on another day with its own timing', () => {
    expect(groupTimingConflicts([at('A', cap), at('A', cap), at('A', every, 1), at('A', every, 1), at(null, null)])).toEqual([]);
  });

  it('reports a timing on a row in no group, and a row of a group that disagrees', () => {
    expect(groupTimingConflicts([at(null, cap), at('A', cap), at('A', null), at('B', every), at('B', cap)])).toEqual([
      expect.objectContaining({ index: 0, code: 'group-timing-no-group' }),
      expect.objectContaining({ index: 2, code: 'group-timing-mismatch' }),
      expect.objectContaining({ index: 4, code: 'group-timing-mismatch' }),
    ]);
  });
});
