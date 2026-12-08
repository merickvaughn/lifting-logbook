import { PROGRAM_GROUP_PATTERN, singletonGroups } from '@src/core';

// The one rule for a group letter, shared by the spec import, the API's DTO and the parser (#1739).
describe('PROGRAM_GROUP_PATTERN (#1739)', () => {
  it.each(['A', 'M', 'Z'])('accepts %j', (group) => expect(PROGRAM_GROUP_PATTERN.test(group)).toBe(true));
  it.each(['a', 'AA', '', ' A', '1', 'Ä'])('refuses %j', (group) => expect(PROGRAM_GROUP_PATTERN.test(group)).toBe(false));
});

// A program day's rows with one group letter form a superset or circuit, so one row alone is none (#1739).
describe('singletonGroups (#1739)', () => {
  const row = (week: number, offset: number, group?: string | null) => ({ week, offset, group });

  it('reports nothing for groups of two and three, and for rows in no group', () => {
    const rows = [row(1, 0, 'A'), row(1, 0, 'A'), row(1, 0, 'B'), row(1, 0, 'B'), row(1, 0, 'B'), row(1, 0), row(1, 0, null)];
    expect(singletonGroups(rows)).toEqual([]);
  });

  it('reports a group with one row on its day, naming the day and the row', () => {
    const rows = [row(1, 0, 'A'), row(1, 0, 'A'), row(2, 2, 'A'), row(2, 2)];
    expect(singletonGroups(rows)).toEqual([
      {
        week: 2,
        offset: 2,
        group: 'A',
        index: 2,
        message:
          'Week 2, offset 2: group A has only one lift. A group needs two or more: two make a superset, three or more a circuit.',
      },
    ]);
  });

  it('counts a letter per day, so the same letter on another week or offset is another group', () => {
    const rows = [row(1, 0, 'A'), row(1, 1, 'A'), row(2, 0, 'A')];
    expect(singletonGroups(rows).map((s) => [s.week, s.offset, s.index])).toEqual([
      [1, 0, 0],
      [1, 1, 1],
      [2, 0, 2],
    ]);
  });
});
