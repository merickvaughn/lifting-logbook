import type { TrainingMax } from '@lifting-logbook/core';
import type { PrismaExecutor } from '../adapters/prisma/prisma-tx.util';
import { PrismaCustomProgramRepository } from '../adapters/prisma/custom-program.repository';
import type { RepositoryBundle } from '../ports/factory';
import { assignImportDate, assignLifts, assignProgramOptions, importAssignEnabled, splitMaxCounts } from './import-assign';
import { InvalidRequestError } from '../ports/errors';

describe('import-assign helpers (#1253)', () => {
  describe('importAssignEnabled', () => {
    const saved = process.env.IMPORT_ASSIGN_ENABLED;
    afterEach(() => {
      if (saved === undefined) delete process.env.IMPORT_ASSIGN_ENABLED;
      else process.env.IMPORT_ASSIGN_ENABLED = saved;
    });

    it('is on only for "true"', () => {
      delete process.env.IMPORT_ASSIGN_ENABLED;
      expect(importAssignEnabled()).toBe(false);
      process.env.IMPORT_ASSIGN_ENABLED = '1';
      expect(importAssignEnabled()).toBe(false);
      process.env.IMPORT_ASSIGN_ENABLED = 'true';
      expect(importAssignEnabled()).toBe(true);
    });
  });

  describe('assignImportDate', () => {
    // 23:30 UTC on 10 March 2026: a lifter in the US is still on the 10th, one in Auckland on the 11th.
    const now = new Date('2026-03-10T23:30:00Z');

    it("takes the lifter's day within one of the server's", () => {
      expect(assignImportDate('2026-03-09', now).toISOString()).toBe('2026-03-09T00:00:00.000Z');
      expect(assignImportDate('2026-03-11', now).toISOString()).toBe('2026-03-11T00:00:00.000Z');
    });

    it("uses the server's day when none is sent", () => {
      expect(assignImportDate(undefined, now).toISOString()).toBe('2026-03-10T00:00:00.000Z');
    });

    it('refuses a day further off, or something that is not a date', () => {
      expect(() => assignImportDate('2026-03-12', now)).toThrow(InvalidRequestError);
      expect(() => assignImportDate('2026-03-08', now)).toThrow(InvalidRequestError);
      expect(() => assignImportDate('03/10/2026', now)).toThrow(InvalidRequestError);
      // February 30 would otherwise roll into March 2, within a day of a March 1 server.
      expect(() => assignImportDate('2026-02-30', new Date('2026-03-01T12:00:00Z'))).toThrow(InvalidRequestError);
    });
  });

  describe('PrismaCustomProgramRepository.listKnownPrograms', () => {
    it('names each custom program, asks only for this user, and reads in a fixed order', async () => {
      const findMany = jest.fn().mockResolvedValue([
        { id: 'c1', name: 'My Split', specs: [{ week: 1, offset: 0, lift: 'Squat', wtDecrementPct: 0 }] },
      ]);
      const db = { customProgram: { findMany } } as unknown as PrismaExecutor;

      const programs = await new PrismaCustomProgramRepository(db, 'user-1').listKnownPrograms();

      const query = findMany.mock.calls[0]?.[0];
      expect(query.where).toEqual({ userId: 'user-1' });
      expect(query.orderBy).toEqual({ createdAt: 'desc' });
      expect(query.select.specs.orderBy).toEqual([{ week: 'asc' }, { offset: 'asc' }, { order: 'asc' }, { id: 'asc' }]);
      expect(programs).toEqual([expect.objectContaining({ id: 'c1', name: 'My Split' })]);
      const options = assignProgramOptions(programs);
      expect(options[options.length - 1]).toEqual({ id: 'c1', name: 'My Split', workouts: null, weeks: 1 });
    });

    // #1552: a program's set length is its run's length when the importer matches against it.
    it("reports a custom program's set macrocycle length as its weeks and workouts", async () => {
      const findMany = jest.fn().mockResolvedValue([
        {
          id: 'c1',
          name: 'RPT',
          lengthWeeks: 12,
          specs: [{ week: 1, offset: 0, lift: 'Squat', wtDecrementPct: 0.1 }],
        },
      ]);
      const db = { customProgram: { findMany } } as unknown as PrismaExecutor;

      const [program] = await new PrismaCustomProgramRepository(db, 'user-1').listKnownPrograms();

      expect(findMany.mock.calls[0]?.[0].select.lengthWeeks).toBe(true);
      expect(program).toEqual(expect.objectContaining({ lengthWeeks: 12, workoutCount: 12 }));
    });
  });

  describe('splitMaxCounts', () => {
    const max = (lift: string, day: number, weight: number) => ({
      lift,
      weight,
      dateUpdated: new Date(Date.UTC(2026, 0, day)),
    });
    // 5-3-1 covers January 1 to 15, rpt January 16 to 31.
    const stretches = [
      { program: '5-3-1', startDate: new Date(Date.UTC(2026, 0, 1)), endDate: new Date(Date.UTC(2026, 0, 15)) },
      { program: 'rpt', startDate: new Date(Date.UTC(2026, 0, 16)), endDate: new Date(Date.UTC(2026, 0, 31)) },
    ];

    it("judges each program's newest row, though another program holds the lift's newest overall", async () => {
      // 5-3-1's stored Squat max is dated January 8: its January 5 row is older, its January 10 row isn't.
      const stored: Record<string, TrainingMax[]> = { '5-3-1': [max('Squat', 8, 300)], rpt: [] };
      const repos = { trainingMax: { getTrainingMaxes: async (p: string) => stored[p] ?? [] } };

      const counts = await splitMaxCounts(
        [max('Squat', 20, 330), max('Squat', 5, 310), max('Squat', 10, 320)],
        stretches,
        'rpt',
        repos as unknown as Pick<RepositoryBundle, 'trainingMax'>,
      );

      // rpt's January 20 row has no stored max to match, and 5-3-1's January 10 row changes its max.
      expect(counts).toEqual({ changes: 2, olderThanCurrent: 0 });
    });
  });

  describe('assignLifts (#1212)', () => {
    const programs = [
      { id: 'rpt', lifts: new Set(['bench-press', 'deadlift']), workoutCount: 24, lengthWeeks: 8, setOrder: new Map() },
      { id: 'c1', lifts: new Set(['bench-press', 'Sled Push']), workoutCount: 0, lengthWeeks: 1, setOrder: new Map() },
    ];
    const settings = {
      liftMeta: [{ lift: 'face-pull', progression: 'manual' as const }],
      userDefault: { type: 'linear' as const },
      defaultWeightIncrement: null,
      customLifts: [{ id: 'u1', name: 'Sled Push' }],
    };

    it('lists each lift once by name, with the programs that plan it and its preselected progression', () => {
      // `bench-press` and `Bench Press` are two spellings of one lift; the id reads as its display name.
      const lifts = assignLifts(
        ['bench-press', 'Bench Press', 'Face Pull', 'Sled Push', 'Leg Curl'],
        programs,
        settings,
        new Map([['bench-press', 'Bench Press']]),
      );
      expect(lifts).toEqual([
        // With no row, a change is saved under the display name the lift editor reads.
        { name: 'Bench Press', metadataLift: 'Bench Press', programs: ['rpt', 'c1'], progression: 'linear' },
        // Its own row wins over the default and is saved under the spelling it was saved with.
        { name: 'Face Pull', metadataLift: 'face-pull', programs: [], progression: 'manual' },
        { name: 'Sled Push', metadataLift: 'Sled Push', programs: ['c1'], progression: 'linear' },
        { name: 'Leg Curl', metadataLift: 'Leg Curl', programs: [], progression: 'linear' },
      ]);
    });

    it("takes the catalog's when the lifter has no default", () => {
      const [legCurl] = assignLifts(['Leg Curl'], programs, { ...settings, userDefault: null }, new Map());
      expect(legCurl?.progression).toBe('double');
    });
  });
});
