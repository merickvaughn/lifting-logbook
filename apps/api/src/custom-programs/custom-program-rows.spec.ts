import { CustomProgramSpecRow } from '@lifting-logbook/types';
import { InvalidRequestError } from '../ports/errors';
import {
  StoredSpecRow,
  assertGroupsHaveMembers,
  groupColumn,
  holdsMaxColumn,
  loadPctColumn,
  progressionColumns,
  storedRow,
  toLiftingSpec,
  toSpecRow,
} from './custom-program-rows';

const ROW: CustomProgramSpecRow = {
  week: 1,
  offset: 0,
  lift: 'Squat',
  increment: 5,
  order: 1,
  sets: 5,
  reps: 5,
  amrap: false,
  warmUpPct: '0.65',
  wtDecrementPct: 0,
  activation: 'main',
};

const STORED: StoredSpecRow = {
  ...ROW,
  weekType: null,
  progression: 'amrap_gated',
  repsLow: 3,
  loadPct: 0.8,
  holdsMax: true,
  group: 'A',
  modifications: ['paused'],
};

// Both custom-program adapters store a row through these helpers (#1667), so these rules hold for
// the Prisma and in-memory adapters alike.
describe('custom-program-rows', () => {
  describe('progressionColumns (#1210)', () => {
    it('keeps the stored values for fields the row leaves out', () => {
      expect(progressionColumns(ROW, STORED)).toEqual({ progression: 'amrap_gated', repsLow: 3, modifications: ['paused'] });
    });

    it('clears a field the row sends as null', () => {
      expect(progressionColumns({ ...ROW, progression: null, repsLow: null }, STORED)).toMatchObject({
        progression: null,
        repsLow: null,
      });
    });

    it('clears a kept repsLow above the new reps', () => {
      expect(progressionColumns({ ...ROW, reps: 2 }, STORED).repsLow).toBeNull();
    });

    it('stores null and none with no stored row', () => {
      expect(progressionColumns(ROW)).toEqual({ progression: null, repsLow: null, modifications: [] });
    });
  });

  describe('loadPctColumn (#1526) and holdsMaxColumn (#1527)', () => {
    it('keep the stored value when the row leaves the field out', () => {
      expect(loadPctColumn(ROW, STORED)).toBe(0.8);
      expect(holdsMaxColumn(ROW, STORED)).toBe(true);
    });

    it('clear the stored value when the row sends null', () => {
      expect(loadPctColumn({ ...ROW, loadPct: null }, STORED)).toBeNull();
      expect(holdsMaxColumn({ ...ROW, holdsMax: null }, STORED)).toBeNull();
    });

    it('store false for holdsMax as null, one meaning for "moves the max"', () => {
      expect(holdsMaxColumn({ ...ROW, holdsMax: false })).toBeNull();
    });
  });

  describe('groupColumn (#1739)', () => {
    it('keeps the stored group when the row leaves it out, sets a sent one, and clears on null', () => {
      expect(groupColumn(ROW, STORED)).toBe('A');
      expect(groupColumn({ ...ROW, group: 'B' }, STORED)).toBe('B');
      expect(groupColumn({ ...ROW, group: null }, STORED)).toBeNull();
      expect(groupColumn(ROW)).toBeNull();
    });
  });

  describe('assertGroupsHaveMembers (#1739)', () => {
    const at = (order: number, group: string | null, offset = 0) => storedRow({ ...ROW, order, offset, group });

    it('accepts groups of two or more, and rows in no group', () => {
      expect(() => assertGroupsHaveMembers([at(1, 'A'), at(2, 'A'), at(3, null)])).not.toThrow();
    });

    it('refuses a group with one row on its day, naming the day', () => {
      expect(() => assertGroupsHaveMembers([at(1, 'A'), at(2, 'A', 1)])).toThrow(
        new InvalidRequestError(
          'Week 1, Day 1 (offset 0): group A has only one lift. A group needs two or more: two make a superset, three or more a circuit.',
        ),
      );
    });
  });

  describe('storedRow and the read mappings', () => {
    it('round-trips a row through its stored columns', () => {
      const stored = storedRow({ ...ROW, weekType: 'test', loadPct: 0.9, modifications: ['tempo'] });
      expect(toSpecRow(stored)).toEqual({ ...ROW, weekType: 'test', loadPct: 0.9, modifications: ['tempo'] });
      expect(toLiftingSpec(stored)).toEqual({ ...ROW, weekType: 'test', loadPct: 0.9, modifications: ['tempo'] });
    });

    it("doesn't share the modifications array with the request or the response", () => {
      const sent = ['tempo'];
      const stored = storedRow({ ...ROW, modifications: sent });
      sent.push('paused');
      expect(stored.modifications).toEqual(['tempo']);
      toSpecRow(stored).modifications?.push('paused');
      toLiftingSpec(stored).modifications?.push('paused');
      expect(stored.modifications).toEqual(['tempo']);
    });
  });
});
