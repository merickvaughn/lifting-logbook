import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { MacrocycleOrigin } from '@lifting-logbook/types';
import { LIFT_NAMES } from '@lifting-logbook/types/values';
import { InMemoryMacrocycleRepository, macrocycleRowFixture } from '../adapters/in-memory/macrocycle.adapter';
import { InMemoryWorkoutLiftOverrideRepository } from '../adapters/in-memory/workout-lift-override.adapter';
import { MacrocycleRow } from '../ports/IMacrocycleRepository';
import { IMacrocycleDashboardRepository } from '../ports/IMacrocycleDashboardRepository';
import { ILiftingProgramSpecRepository } from '../ports/ILiftingProgramSpecRepository';
import { IWorkoutLiftOverrideRepository } from '../ports/IWorkoutLiftOverrideRepository';
import { IRepositoryFactory } from '../ports/factory';
import { LIFT_CATALOG, MAX_LIFT_OCCURRENCE, liftIdFor } from '@lifting-logbook/core';
import { LiftOverrideLimitError, ProgramNotFoundError } from '../ports/errors';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { ManageLiftsController } from './manage-lifts.controller';
import { rejectionBody } from '../testing/request-error-body';

const MOCK_USER_A = { id: 'user-a', email: 'a@example.com', provider: 'dev' };

const macrocycleRow = (macrocycleNum: number, origin: MacrocycleOrigin): MacrocycleRow =>
  macrocycleRowFixture(macrocycleNum, { origin, status: origin === 'live' ? 'in-progress' : 'completed' });

const STUB_SPEC = [{ lift: 'Squat' }] as unknown as Awaited<
  ReturnType<ILiftingProgramSpecRepository['getProgramSpec']>
>;

describe('ManageLiftsController', () => {
  let controller: ManageLiftsController;
  let liftOverrideRepoA: jest.Mocked<IWorkoutLiftOverrideRepository>;
  let liftOverrideRepoB: jest.Mocked<IWorkoutLiftOverrideRepository>;
  let specRepoA: jest.Mocked<ILiftingProgramSpecRepository>;
  let specRepoB: jest.Mocked<ILiftingProgramSpecRepository>;
  let dashboardRepoA: jest.Mocked<IMacrocycleDashboardRepository>;
  let dashboardRepoB: jest.Mocked<IMacrocycleDashboardRepository>;
  let factory: jest.Mocked<IRepositoryFactory>;
  let macrocycleRepoA: InMemoryMacrocycleRepository;
  let liftRecordRepoA: { getLiftRecords: jest.Mock };

  beforeEach(async () => {
    liftOverrideRepoA = {
      getOverrides: jest.fn().mockResolvedValue([]),
      getOverridesForMacrocycle: jest.fn().mockResolvedValue(new Map()),
      upsertOverride: jest.fn().mockResolvedValue(undefined),
      lockOverrides: jest.fn().mockResolvedValue(undefined),
      restoreOccurrence: jest.fn().mockResolvedValue(undefined),
      dropOverrides: jest.fn().mockResolvedValue(undefined),
      deleteOverride: jest.fn().mockResolvedValue(undefined),
    };
    liftOverrideRepoB = {
      getOverrides: jest.fn().mockResolvedValue([]),
      getOverridesForMacrocycle: jest.fn().mockResolvedValue(new Map()),
      upsertOverride: jest.fn().mockResolvedValue(undefined),
      lockOverrides: jest.fn().mockResolvedValue(undefined),
      restoreOccurrence: jest.fn().mockResolvedValue(undefined),
      dropOverrides: jest.fn().mockResolvedValue(undefined),
      deleteOverride: jest.fn().mockResolvedValue(undefined),
    };
    specRepoA = { getProgramSpec: jest.fn().mockResolvedValue(STUB_SPEC), saveProgramSpec: jest.fn(), deleteSpecRows: jest.fn() } as jest.Mocked<ILiftingProgramSpecRepository>;
    specRepoB = { getProgramSpec: jest.fn().mockResolvedValue(STUB_SPEC), saveProgramSpec: jest.fn(), deleteSpecRows: jest.fn() } as jest.Mocked<ILiftingProgramSpecRepository>;
    dashboardRepoA = { getMacrocycleDashboard: jest.fn().mockResolvedValue({}), saveMacrocycleDashboard: jest.fn() } as unknown as jest.Mocked<IMacrocycleDashboardRepository>;
    dashboardRepoB = { getMacrocycleDashboard: jest.fn().mockResolvedValue({}), saveMacrocycleDashboard: jest.fn() } as unknown as jest.Mocked<IMacrocycleDashboardRepository>;
    // No equipment saved, so no standing swaps (#2288).
    const userSettings = { getEquipment: jest.fn().mockResolvedValue(null) };
    const customLiftRepo = { list: jest.fn().mockResolvedValue([]) };
    // STUB_SPEC plans no day, so a replace or remove acts on a lift shown for its logged sets
    // (#1777): Squat at occurrences 0 and 2.
    liftRecordRepoA = {
      getLiftRecords: jest.fn().mockResolvedValue([
        { lift: 'Squat', setNum: 1 },
        { lift: 'Squat', setNum: 1, occurrence: 2 },
      ]),
    };
    // Macrocycle 3 is the live one; 2 is imported history.
    macrocycleRepoA = new InMemoryMacrocycleRepository([macrocycleRow(3, 'live'), macrocycleRow(2, 'imported')]);
    const macrocycleRepoB = new InMemoryMacrocycleRepository([macrocycleRow(3, 'live')]);
    factory = {
      forUser: jest.fn().mockImplementation(async (user) =>
        user.id === MOCK_USER_A.id
          ? { userSettings, macrocycle: macrocycleRepoA, macrocycleDashboard: dashboardRepoA, workoutLiftOverride: liftOverrideRepoA, liftingProgramSpec: specRepoA, customLift: customLiftRepo, liftRecord: liftRecordRepoA }
          : { userSettings, macrocycle: macrocycleRepoB, macrocycleDashboard: dashboardRepoB, workoutLiftOverride: liftOverrideRepoB, liftingProgramSpec: specRepoB, customLift: customLiftRepo },
      ),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ManageLiftsController],
      providers: [{ provide: REPOSITORY_FACTORY, useValue: factory }],
    }).compile();
    controller = module.get(ManageLiftsController);
  });

  describe('getLifts', () => {
    it('names every catalog lift once when the user has no custom lifts (#2117)', async () => {
      const result = await controller.getLifts(MOCK_USER_A);
      const ids = result.map(liftIdFor);
      expect([...new Set(ids)].sort()).toEqual(LIFT_CATALOG.map((lift) => lift.id).sort());
      expect(ids).toHaveLength(new Set(ids).size);
    });

    it('keeps the preset names it has always returned, first and in order (#2117)', async () => {
      const result = await controller.getLifts(MOCK_USER_A);
      expect(result.slice(0, LIFT_NAMES.length)).toEqual([...LIFT_NAMES]);
    });

    it.each(['Thruster', 'Clean and Press'])('offers %s (#2117)', async (name) => {
      expect(await controller.getLifts(MOCK_USER_A)).toContain(name);
    });
  });

  describe('upsertOverride', () => {
    it('stores an add override and returns it', async () => {
      const result = await controller.upsertOverride(
        '5-3-1', '3', '1',
        { action: 'add', lift: 'Chin-up' },
        MOCK_USER_A, 'm-3',
      );

      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledWith(
        '5-3-1', 3, 1,
        { lift: 'Chin-up', action: 'add' },
      );
      expect(result).toEqual({ action: 'add', lift: 'Chin-up' });
    });

    it('stores a replace override with replacedBy', async () => {
      const result = await controller.upsertOverride(
        '5-3-1', '3', '1',
        { action: 'replace', lift: 'Squat', replacedBy: 'Front Squat' },
        MOCK_USER_A, 'm-3',
      );

      expect(result).toEqual({ action: 'replace', lift: 'Squat', replacedBy: 'Front Squat' });
      // Stored with the occurrence the slot became, chosen here so replay can't renumber it (#1637).
      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledWith(
        '5-3-1', 3, 1,
        { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat', replacedByOccurrence: 0 },
      );
    });

    it.each(['replace', 'remove'] as const)('stores a %s of the occurrence the client names (#1637)', async (action) => {
      await controller.upsertOverride(
        '5-3-1', '3', '1',
        { action, lift: 'Squat', occurrence: 2, ...(action === 'replace' && { replacedBy: 'Front Squat' }) },
        MOCK_USER_A, 'm-3',
      );

      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledWith(
        '5-3-1', 3, 1,
        expect.objectContaining({ lift: 'Squat', action, occurrence: 2 }),
      );
    });

    it.each(['replace', 'remove'] as const)(
      'refuses a %s of an occurrence the workout neither plans nor has sets for, storing nothing (#1777)',
      async (action) => {
        const call = controller.upsertOverride(
          '5-3-1', '3', '1',
          { action, lift: 'Squat', occurrence: 1, ...(action === 'replace' && { replacedBy: 'Front Squat' }) },
          MOCK_USER_A, 'm-3',
        );

        // The conflict filter sends it as a 409 (conflict.filter.spec.ts).
        await expect(call).rejects.toMatchObject({ code: 'lift-occurrence-not-listed' });
        expect(liftOverrideRepoA.upsertOverride).not.toHaveBeenCalled();
      },
    );

    it('accepts a replace of an unplanned lift its sets were regrouped into by an earlier swap (#1777)', async () => {
      // Squat's sets went to Front Squat, which the plan doesn't list: the page shows Front Squat.
      liftOverrideRepoA.getOverrides.mockResolvedValue([
        { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat', replacedByOccurrence: 0 },
      ]);

      await controller.upsertOverride('5-3-1', '3', '1', { action: 'replace', lift: 'Front Squat', replacedBy: 'Box Squat' }, MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledWith('5-3-1', 3, 1, expect.objectContaining({ lift: 'Front Squat', action: 'replace' }));
    });

    it('accepts a replace of a lift whose regrouped sets are stored by catalog id (#1777, #1118)', async () => {
      liftOverrideRepoA.getOverrides.mockResolvedValue([
        { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat', replacedByOccurrence: 0 },
      ]);
      liftRecordRepoA.getLiftRecords.mockResolvedValue([{ lift: liftIdFor('Squat'), setNum: 1 }]);

      await controller.upsertOverride('5-3-1', '3', '1', { action: 'replace', lift: 'Front Squat', replacedBy: 'Box Squat' }, MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledWith('5-3-1', 3, 1, expect.objectContaining({ lift: 'Front Squat', action: 'replace' }));
    });

    it('refuses a remove whose only sets were logged in a complex (#1777, #1496)', async () => {
      liftRecordRepoA.getLiftRecords.mockResolvedValue([{ lift: 'Squat', setNum: 1, occurrence: 1, complex: 'cx-1', complexRound: 1 }]);

      await expect(
        controller.upsertOverride('5-3-1', '3', '1', { action: 'remove', lift: 'Squat', occurrence: 1 }, MOCK_USER_A, 'm-3'),
      ).rejects.toMatchObject({ code: 'lift-occurrence-not-listed' });
    });

    it('stores a Combine answer for the lift, whatever occurrence the client sends (#1637)', async () => {
      await controller.upsertOverride('5-3-1', '3', '1', { action: 'combine', lift: 'Squat', occurrence: 2 }, MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledWith('5-3-1', 3, 1, { lift: 'Squat', action: 'combine' });
    });

    it.each([
      ['replace', { action: 'replace', lift: 'Squat', replacedBy: 'Front Squat' }],
      ['add', { action: 'add', lift: 'Chin-up' }],
    ] as const)('takes the override lock before reading the overrides a %s numbers from (#1637)', async (_action, dto) => {
      await controller.upsertOverride('5-3-1', '3', '1', dto, MOCK_USER_A, 'm-3');

      const locked = liftOverrideRepoA.lockOverrides.mock.invocationCallOrder[0];
      const read = liftOverrideRepoA.getOverrides.mock.invocationCallOrder[0];
      expect(locked).toBeLessThan(read ?? 0);
    });

    it.each([
      ['remove', { action: 'remove', lift: 'Squat' }],
      ['combine', { action: 'combine', lift: 'Squat' }],
    ] as const)('takes the override lock before saving a %s (#1637)', async (_action, dto) => {
      await controller.upsertOverride('5-3-1', '3', '1', dto, MOCK_USER_A, 'm-3');

      const locked = liftOverrideRepoA.lockOverrides.mock.invocationCallOrder[0];
      const saved = liftOverrideRepoA.upsertOverride.mock.invocationCallOrder[0];
      expect(locked).toBeLessThan(saved ?? 0);
    });

    it('restores a removed lift by deleting its remove, storing no add (#1637)', async () => {
      liftOverrideRepoA.getOverrides.mockResolvedValue([
        { lift: 'Chin-up', action: 'add', occurrence: 1 },
        { lift: 'Chin-up', action: 'remove', occurrence: 1 },
      ]);

      const result = await controller.upsertOverride('5-3-1', '3', '1', { action: 'add', lift: 'Chin-up' }, MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.restoreOccurrence).toHaveBeenCalledWith('5-3-1', 3, 1, 'Chin-up', 1);
      expect(liftOverrideRepoA.upsertOverride).not.toHaveBeenCalled();
      expect(result).toEqual({ action: 'add', lift: 'Chin-up' });
    });

    it('restores a removed added lift by storing its add again, at its occurrence (#1637)', async () => {
      // Removing an added lift deleted its add, so only the remove is left.
      liftOverrideRepoA.getOverrides.mockResolvedValue([{ lift: 'Chin-up', action: 'remove', occurrence: 1 }]);

      await controller.upsertOverride('5-3-1', '3', '1', { action: 'add', lift: 'Chin-up' }, MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.restoreOccurrence).not.toHaveBeenCalled();
      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledWith('5-3-1', 3, 1, { lift: 'Chin-up', action: 'add', occurrence: 1 });
    });

    it('refuses a swap that would number a lift past MAX_LIFT_OCCURRENCE, storing nothing (#1637)', async () => {
      // Every occurrence up to the cap is named by a stored row, so the next swap to it needs one past.
      liftOverrideRepoA.getOverrides.mockResolvedValue(
        Array.from({ length: MAX_LIFT_OCCURRENCE + 1 }, (_, occurrence) => ({ lift: 'Pull-up', action: 'remove' as const, occurrence })),
      );

      await expect(
        controller.upsertOverride('5-3-1', '3', '1', { action: 'replace', lift: 'Squat', replacedBy: 'Pull-up' }, MOCK_USER_A, 'm-3'),
      ).rejects.toBeInstanceOf(LiftOverrideLimitError);
      expect(liftOverrideRepoA.upsertOverride).not.toHaveBeenCalled();
    });

    it('tells the lifter what to do when a swap reaches the cap, naming no lift (#1788)', async () => {
      liftOverrideRepoA.getOverrides.mockResolvedValue(
        Array.from({ length: MAX_LIFT_OCCURRENCE + 1 }, (_, occurrence) => ({ lift: 'Pull-up', action: 'remove' as const, occurrence })),
      );

      await expect(
        controller.upsertOverride('5-3-1', '3', '1', { action: 'replace', lift: 'Squat', replacedBy: 'Pull-up' }, MOCK_USER_A, 'm-3'),
      ).rejects.toThrow(/Remove a lift you added and haven’t logged sets for, then try again\.$/);
    });

    it('deletes the rows that added a lift when it is removed with nothing logged, storing no remove (#1788)', async () => {
      liftOverrideRepoA.getOverrides.mockResolvedValue([
        { lift: 'Dips', action: 'add' },
        { lift: 'Dips', action: 'replace', replacedBy: 'Chin-up', replacedByOccurrence: 0 },
      ]);
      liftRecordRepoA.getLiftRecords.mockResolvedValue([]);

      const result = await controller.upsertOverride('5-3-1', '3', '1', { action: 'remove', lift: 'Chin-up' }, MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.dropOverrides).toHaveBeenCalledWith('5-3-1', 3, 1, [
        { lift: 'Dips', action: 'add' },
        { lift: 'Dips', action: 'replace', replacedBy: 'Chin-up', replacedByOccurrence: 0 },
      ]);
      expect(liftOverrideRepoA.upsertOverride).not.toHaveBeenCalled();
      expect(result).toEqual({ action: 'remove', lift: 'Chin-up' });
    });

    it('stores a remove of an added lift that has logged sets, keeping them hidden (#1788)', async () => {
      liftOverrideRepoA.getOverrides.mockResolvedValue([{ lift: 'Dips', action: 'add' }]);
      liftRecordRepoA.getLiftRecords.mockResolvedValue([{ lift: 'Dips', setNum: 1 }]);

      await controller.upsertOverride('5-3-1', '3', '1', { action: 'remove', lift: 'Dips' }, MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.dropOverrides).not.toHaveBeenCalled();
      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledWith('5-3-1', 3, 1, { lift: 'Dips', action: 'remove' });
    });

    it('lets a lifter add, swap and remove a lift again and again without reaching the cap (#1788)', async () => {
      const repo = new InMemoryWorkoutLiftOverrideRepository();
      liftOverrideRepoA.getOverrides.mockImplementation((...a) => repo.getOverrides(...a));
      liftOverrideRepoA.upsertOverride.mockImplementation((...a) => repo.upsertOverride(...a));
      liftOverrideRepoA.dropOverrides.mockImplementation((...a) => repo.dropOverrides(...a));
      liftRecordRepoA.getLiftRecords.mockResolvedValue([]);

      for (let i = 0; i < 2 * MAX_LIFT_OCCURRENCE; i++) {
        await controller.upsertOverride('5-3-1', '3', '1', { action: 'add', lift: 'Dips' }, MOCK_USER_A, 'm-3');
        await controller.upsertOverride('5-3-1', '3', '1', { action: 'replace', lift: 'Dips', replacedBy: 'Chin-up' }, MOCK_USER_A, 'm-3');
        await controller.upsertOverride('5-3-1', '3', '1', { action: 'remove', lift: 'Chin-up' }, MOCK_USER_A, 'm-3');
      }

      expect(await repo.getOverrides('5-3-1', 3, 1)).toEqual([]);
    });

    it('throws 400 when action is replace but replacedBy is missing', async () => {
      await expect(
        controller.upsertOverride('5-3-1', '3', '1', { action: 'replace', lift: 'Squat' }, MOCK_USER_A, 'm-3'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws 404 when program is not found', async () => {
      specRepoA.getProgramSpec.mockResolvedValue([]);

      await expect(
        controller.upsertOverride('unknown', '3', '1', { action: 'add', lift: 'Squat' }, MOCK_USER_A, 'm-3'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('propagates ProgramNotFoundError when macrocycle dashboard is missing', async () => {
      dashboardRepoA.getMacrocycleDashboard.mockRejectedValue(new ProgramNotFoundError('5-3-1'));

      await expect(
        controller.upsertOverride('5-3-1', '3', '1', { action: 'add', lift: 'Squat' }, MOCK_USER_A, 'm-3'),
      ).rejects.toBeInstanceOf(ProgramNotFoundError);
      expect(liftOverrideRepoA.upsertOverride).not.toHaveBeenCalled();
    });

    it('throws 400 for invalid macrocycleNum', async () => {
      await expect(
        controller.upsertOverride('5-3-1', '0', '1', { action: 'add', lift: 'Squat' }, MOCK_USER_A, 'm-0'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('user isolation — user B repo is not touched by user A request', async () => {
      await controller.upsertOverride('5-3-1', '3', '1', { action: 'add', lift: 'Squat' }, MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledTimes(1);
      expect(liftOverrideRepoB.upsertOverride).not.toHaveBeenCalled();
    });
  });

  describe('deleteOverride', () => {
    it('deletes the first occurrence when none is named, as POST does (#1778)', async () => {
      await controller.deleteOverride('5-3-1', '3', '1', 'Squat', MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.deleteOverride).toHaveBeenCalledWith('5-3-1', 3, 1, 'Squat', 0);
    });

    it('deletes only the occurrence the query names (#1778)', async () => {
      await controller.deleteOverride('5-3-1', '3', '1', 'Squat', MOCK_USER_A, 'm-3', '2');

      expect(liftOverrideRepoA.deleteOverride).toHaveBeenCalledWith('5-3-1', 3, 1, 'Squat', 2);
    });

    it.each(['-1', '1.5', 'x', '', ' ', '0x1', String(MAX_LIFT_OCCURRENCE + 1)])('refuses occurrence=%s with 400, deleting nothing (#1778)', async (occurrence) => {
      await expect(
        controller.deleteOverride('5-3-1', '3', '1', 'Squat', MOCK_USER_A, 'm-3', occurrence),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(liftOverrideRepoA.deleteOverride).not.toHaveBeenCalled();
    });

    it('takes the override lock before deleting (#1637)', async () => {
      await controller.deleteOverride('5-3-1', '3', '1', 'Squat', MOCK_USER_A, 'm-3');

      const locked = liftOverrideRepoA.lockOverrides.mock.invocationCallOrder[0];
      const deleted = liftOverrideRepoA.deleteOverride.mock.invocationCallOrder[0];
      expect(locked).toBeLessThan(deleted ?? 0);
    });

    it('is idempotent — no error when lift not found', async () => {
      liftOverrideRepoA.deleteOverride.mockResolvedValue(undefined);
      await expect(
        controller.deleteOverride('5-3-1', '3', '1', 'NonExistent', MOCK_USER_A, 'm-3'),
      ).resolves.toBeUndefined();
    });

    it('decodes URL-encoded lift name', async () => {
      await controller.deleteOverride('5-3-1', '3', '1', 'Bench%20Press', MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoA.deleteOverride).toHaveBeenCalledWith('5-3-1', 3, 1, 'Bench Press', 0);
    });

    it('user isolation — user B repo is not touched by user A request', async () => {
      await controller.deleteOverride('5-3-1', '3', '1', 'Squat', MOCK_USER_A, 'm-3');

      expect(liftOverrideRepoB.deleteOverride).not.toHaveBeenCalled();
    });
  });

  // Imported history is read-only, and an id the program doesn't have is a 404 (ADR-042).
  describe('macrocycle guard', () => {
    it.each([
      ['upsert', () => controller.upsertOverride('5-3-1', '2', '1', { action: 'add', lift: 'Squat' }, MOCK_USER_A, 'm-2')],
      ['delete', () => controller.deleteOverride('5-3-1', '2', '1', 'Squat', MOCK_USER_A, 'm-2')],
    ])('rejects an override %s on an imported macrocycle with 409', async (_label, call) => {
      await expect(rejectionBody(call())).resolves.toMatchObject({ statusCode: 409, code: 'macrocycle-read-only' });
      expect(liftOverrideRepoA.upsertOverride).not.toHaveBeenCalled();
      expect(liftOverrideRepoA.deleteOverride).not.toHaveBeenCalled();
    });

    it.each([
      ['upsert', () => controller.upsertOverride('5-3-1', '9', '1', { action: 'add', lift: 'Squat' }, MOCK_USER_A, 'm-9')],
      ['delete', () => controller.deleteOverride('5-3-1', '9', '1', 'Squat', MOCK_USER_A, 'm-9')],
    ])('rejects an override %s on an unknown macrocycle with 404', async (_label, call) => {
      await expect(rejectionBody(call())).resolves.toMatchObject({ statusCode: 404, code: 'macrocycle-not-found' });
      expect(liftOverrideRepoA.upsertOverride).not.toHaveBeenCalled();
      expect(liftOverrideRepoA.deleteOverride).not.toHaveBeenCalled();
    });

    it('keeps a legacy macrocycle writable', async () => {
      const legacy = await macrocycleRepoA.create({
        program: '5-3-1',
        macrocycleNum: 1,
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        status: 'unknown',
        origin: 'legacy',
      });
      await controller.upsertOverride('5-3-1', '1', '1', { action: 'add', lift: 'Squat' }, MOCK_USER_A, legacy.id);
      expect(liftOverrideRepoA.upsertOverride).toHaveBeenCalledTimes(1);
    });
  });
});
