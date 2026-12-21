import { Logger } from '@nestjs/common';
import { CustomProgramSpecRow, GroupTiming, LastSetPlan } from '@lifting-logbook/types';
import type { LiftingProgramSpec } from '@lifting-logbook/core';
import { InvalidRequestError } from '../ports/errors';
import {
  StoredSpecRow,
  assertGroupsHaveMembers,
  assertOneWarmUpBasis,
  groupColumn,
  groupTimingColumn,
  holdsMaxColumn,
  lastSetColumn,
  loadPctColumn,
  progressionColumns,
  readStoredGroupTiming,
  readStoredLastSet,
  storedGroupErrors,
  storedRow,
  toLiftingSpec,
  toSpecRow,
  warmUpBasisColumn,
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

const CAP: GroupTiming = { kind: 'cap', seconds: 900 };
const EVERY: GroupTiming = { kind: 'interval', seconds: 60, rounds: 10 };

const PLAN: LastSetPlan = { style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'first' };

const STORED: StoredSpecRow = {
  ...ROW,
  weekType: null,
  progression: 'amrap_gated',
  repsLow: 3,
  loadPct: 0.8,
  holdsMax: true,
  group: 'A',
  groupTiming: CAP,
  lastSet: PLAN,
  ascending: null,
  setReps: [],
  modifications: ['paused'],
  warmUpBasis: null,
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

  describe('groupTimingColumn (#2064)', () => {
    it('keeps the stored timing while the row stays in a group, sets a sent one, and clears on null', () => {
      expect(groupTimingColumn(ROW, STORED)).toEqual(CAP);
      expect(groupTimingColumn({ ...ROW, groupTiming: EVERY }, STORED)).toEqual(EVERY);
      expect(groupTimingColumn({ ...ROW, groupTiming: null }, STORED)).toBeNull();
      expect(groupTimingColumn(ROW)).toBeNull();
    });

    it('drops a kept timing with the group, so a row taken out of its group has none', () => {
      expect(groupTimingColumn({ ...ROW, group: null }, STORED)).toBeNull();
    });

    it("drops a kept timing when the row moves to another group, so it doesn't bring its old group's", () => {
      // STORED is in group A.
      expect(groupTimingColumn({ ...ROW, group: 'B' }, STORED)).toBeNull();
    });

    describe('a stored value that is not a timing in bounds', () => {
      let warn: jest.SpyInstance;
      beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      });
      afterEach(() => warn.mockRestore());

      it('reads the database text, and warns naming the program and the row for one out of bounds', () => {
        expect(readStoredGroupTiming({ groupTiming: 'every 60s x10' })).toEqual(EVERY);
        const row = { ...STORED, id: 'row-1', programId: 'prog-1', groupTiming: 'cap 99m' };
        expect(toSpecRow(row).groupTiming).toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
          "Stored group timing isn't a timing in bounds and reads as none (#2064): program prog-1, row row-1",
        );
      });

      it('stays quiet for none', () => {
        expect(readStoredGroupTiming({ groupTiming: null })).toBeNull();
        expect(warn).not.toHaveBeenCalled();
      });
    });
  });

  describe('lastSetColumn (#1740)', () => {
    it('keeps the stored plan when the row leaves it out, sets a sent one, and clears on null', () => {
      const restPause: LastSetPlan = { style: 'rest_pause', stages: 3, reps: 3, restSeconds: 15, rule: 'all' };
      expect(lastSetColumn(ROW, STORED)).toEqual(PLAN);
      expect(lastSetColumn({ ...ROW, lastSet: restPause }, STORED)).toEqual(restPause);
      expect(lastSetColumn({ ...ROW, lastSet: null }, STORED)).toBeNull();
      expect(lastSetColumn(ROW)).toBeNull();
    });

    it('reads a stored value that is not a whole plan as none', () => {
      expect(toSpecRow({ ...STORED, lastSet: { style: 'drop', stages: 2 } }).lastSet).toBeUndefined();
      expect(toLiftingSpec({ ...STORED, lastSet: 'drop' }).lastSet).toBeUndefined();
    });

    // The next save would write null over it, so a failing stored plan is logged, by ids only.
    describe('a stored value that fails the plan check', () => {
      let warn: jest.SpyInstance;
      beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      });
      afterEach(() => warn.mockRestore());

      it('warns naming the program and the row, and nothing else', () => {
        const row = { ...STORED, id: 'row-1', programId: 'prog-1', lastSet: { style: 'drop', stages: 2 } };
        expect(readStoredLastSet(row)).toBeNull();
        expect(toLiftingSpec(row).lastSet).toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalledWith(
          'Stored last-set plan fails the plan check and reads as none (#1740): program prog-1, row row-1',
        );
      });

      it('stays quiet for no plan and for a whole one', () => {
        expect(readStoredLastSet({ lastSet: null })).toBeNull();
        expect(readStoredLastSet({ lastSet: PLAN, id: 'row-1', programId: 'prog-1' })).toEqual(PLAN);
        expect(warn).not.toHaveBeenCalled();
      });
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
          'Week 1, offset 0: group A has only one lift. A group needs two or more: two make a superset, three or more a circuit.',
        ),
      );
    });
  });

  describe('assertGroupsHaveMembers: group timings (#2064)', () => {
    const at = (order: number, group: string | null, groupTiming: GroupTiming | null) =>
      storedRow({ ...ROW, order, group, groupTiming });

    it('accepts a group whose rows agree', () => {
      expect(() => assertGroupsHaveMembers([at(1, 'A', CAP), at(2, 'A', CAP), at(3, null, null)])).not.toThrow();
    });

    it('refuses rows of a group that disagree, and a timing on a row in no group', () => {
      expect(() => assertGroupsHaveMembers([at(1, 'A', CAP), at(2, 'A', EVERY)])).toThrow(
        new InvalidRequestError(
          "Week 1, offset 0: group A's rows give different timings. Every row of a group gives the same Group Timing.",
        ),
      );
      expect(() => assertGroupsHaveMembers([at(1, 'A', null), at(2, 'A', null), at(3, null, CAP)])).toThrow(InvalidRequestError);
    });
  });

  describe('warm-up basis (#2697)', () => {
    it('keeps a stored basis when the row sends none, and sets or clears it when the row sends one', () => {
      const tm = { ...STORED, warmUpBasis: 'training_max' };
      expect(warmUpBasisColumn(ROW, tm)).toBe('training_max');
      expect(warmUpBasisColumn({ ...ROW, warmUpBasis: 'top_set' }, tm)).toBeNull();
      expect(warmUpBasisColumn({ ...ROW, warmUpBasis: null }, tm)).toBeNull();
      expect(warmUpBasisColumn({ ...ROW, warmUpBasis: 'training_max' }, STORED)).toBe('training_max');
      expect(warmUpBasisColumn(ROW)).toBeNull();
    });

    it('stores and reads back the training-max basis, and leaves the top set out', () => {
      const stored = storedRow({ ...ROW, warmUpBasis: 'training_max' });
      expect(stored.warmUpBasis).toBe('training_max');
      expect(toSpecRow(stored).warmUpBasis).toBe('training_max');
      expect(toLiftingSpec(stored).warmUpBasis).toBe('training_max');
      expect('warmUpBasis' in toSpecRow(storedRow({ ...ROW, warmUpBasis: 'top_set' }))).toBe(false);
    });

    it('refuses a program whose rows give different bases, and counts null as the top set', () => {
      const at = (order: number, warmUpBasis: string | null) => ({ ...storedRow({ ...ROW, order }), warmUpBasis });
      expect(() => assertOneWarmUpBasis([at(1, null), at(2, 'top_set')])).not.toThrow();
      expect(() => assertOneWarmUpBasis([at(1, 'training_max'), at(2, 'training_max')])).not.toThrow();
      expect(() => assertOneWarmUpBasis([at(1, 'training_max'), at(2, null)])).toThrow(
        new InvalidRequestError(
          'Warm-up percentages must be of the same thing on every row of a program: the top set or the training max',
        ),
      );
    });

    it('reports an import that would leave the stored rows on another basis', () => {
      const spec = (order: number, fields: Partial<LiftingProgramSpec> = {}): LiftingProgramSpec =>
        ({ ...toLiftingSpec(storedRow({ ...ROW, order, lift: `Lift ${order}` })), ...fields });
      const stored = [spec(1), spec(2)];
      expect(storedGroupErrors(stored, [spec(1, { warmUpBasis: 'training_max' })])).toEqual([
        expect.objectContaining({ row: 1, field: 'warmUpBasis', code: 'warm-up-of-mismatch' }),
      ]);
      expect(
        storedGroupErrors(stored, [spec(1, { warmUpBasis: 'training_max' }), spec(2, { warmUpBasis: 'training_max' })]),
      ).toEqual([]);
      // A file with no Warm-Up Of column keeps every stored row's basis.
      expect(storedGroupErrors(stored, [spec(3)])).toEqual([]);
      // And a row it adds takes the program's, so it can't split a training-max program.
      const tm = [spec(1, { warmUpBasis: 'training_max' }), spec(2, { warmUpBasis: 'training_max' })];
      expect(storedGroupErrors(tm, [spec(3)])).toEqual([]);
    });

    it('gives a row written without a basis the program basis when it has no stored row', () => {
      expect(warmUpBasisColumn(ROW, undefined, 'training_max')).toBe('training_max');
      expect(warmUpBasisColumn(ROW, STORED, 'training_max')).toBeNull();
      expect(warmUpBasisColumn({ ...ROW, warmUpBasis: 'top_set' }, undefined, 'training_max')).toBeNull();
      expect(storedRow(ROW, undefined, 'training_max').warmUpBasis).toBe('training_max');
    });
  });

  describe('storedGroupErrors: group timings (#2064)', () => {
    const spec = (order: number, fields: Partial<LiftingProgramSpec>): LiftingProgramSpec =>
      ({ ...toLiftingSpec(storedRow({ ...ROW, order, lift: `Lift ${order}` })), ...fields });

    it("reports a file row that joins a stored timed group with another timing, against the file's row", () => {
      const stored = [spec(1, { group: 'A', groupTiming: CAP }), spec(2, { group: 'A', groupTiming: CAP })];
      // A file with no Group Timing column keeps the stored timings; its new row 3 has none.
      const { groupTiming: _t, ...noColumn } = spec(3, { group: 'A' });
      expect(storedGroupErrors(stored, [noColumn])).toEqual([
        expect.objectContaining({ row: 1, field: 'groupTiming', code: 'group-timing-mismatch' }),
      ]);
      expect(storedGroupErrors(stored, [spec(3, { group: 'A', groupTiming: CAP })])).toEqual([]);
    });

    it('lets a file with no Group Timing column clear a group, taking its stored timing with it', () => {
      const stored = [spec(1, { group: 'A', groupTiming: CAP }), spec(2, { group: 'A', groupTiming: CAP })];
      const clear = (order: number) => {
        const { groupTiming: _t, ...row } = spec(order, { group: null });
        return row;
      };
      expect(storedGroupErrors(stored, [clear(1), clear(2)])).toEqual([]);
    });

    it('lets a file with no Group Timing column move a timed group to an untimed letter', () => {
      const stored = [
        spec(1, { group: 'A', groupTiming: CAP }), spec(2, { group: 'A', groupTiming: CAP }),
        spec(3, { group: 'B', groupTiming: null }), spec(4, { group: 'B', groupTiming: null }),
      ];
      const toB = (order: number) => {
        const { groupTiming: _t, ...row } = spec(order, { group: 'B' });
        return row;
      };
      expect(storedGroupErrors(stored, [toB(1), toB(2)])).toEqual([]);
    });
  });

  describe('storedRow and the read mappings', () => {
    it('round-trips a row through its stored columns', () => {
      const sent = { weekType: 'test', loadPct: 0.9, lastSet: PLAN, modifications: ['tempo'], ascending: true, setReps: [5, 3, 1], group: 'A', groupTiming: EVERY };
      const stored = storedRow({ ...ROW, ...sent });
      const expected = { ...ROW, ...sent };
      expect(toSpecRow(stored)).toEqual(expected);
      expect(toLiftingSpec(stored)).toEqual(expected);
    });

    // #973: every write stores a movement name or nothing.
    it.each([['compound'], [' Isolation '], ['none'], ['N/A']])('stores the activation %p as none', (activation) => {
      expect(storedRow({ ...ROW, activation }).activation).toBe('');
    });

    it('stores an activation movement as given', () => {
      expect(storedRow({ ...ROW, activation: 'Glute Bridge' }).activation).toBe('Glute Bridge');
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
