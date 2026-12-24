import { Prisma } from '@prisma/client';
import {
  IUserDataExportRepository,
  LiftRecordExportFilter,
  LiftRecordGroup,
  UserDataRows,
} from '../../ports/IUserDataExportRepository';
import { WEIGHT } from '../../ports/IBodyMeasurementRepository';
import { PrismaExecutor } from './prisma-tx.util';
import { amountsFromJson } from './lift-record.repository';

/** A set's stored amounts JSON as the typed map the export rows carry. */
function exportLiftRecords<T extends { userId: string; modificationAmounts: unknown }>(rows: T[]) {
  return withoutUserId(rows).map((r) => ({ ...r, modificationAmounts: amountsFromJson(r.modificationAmounts) ?? {} }));
}

function withoutUserId<T extends { userId: string }>(rows: T[]): Omit<T, 'userId'>[] {
  return rows.map(({ userId: _userId, ...row }) => row);
}

const LIFT_RECORD_ORDER: Prisma.LiftRecordOrderByWithRelationInput[] = [
  { program: 'asc' },
  { macrocycleNum: 'asc' },
  { date: 'asc' },
  { workoutNum: 'asc' },
  { lift: 'asc' },
  { occurrence: 'asc' },
  { setNum: 'asc' },
];

export class PrismaUserDataExportRepository implements IUserDataExportRepository {
  constructor(
    private readonly prisma: PrismaExecutor,
    private readonly userId: string,
  ) {}

  // One query at a time: under the RLS interceptor these share one transaction's connection.
  async readAll(): Promise<UserDataRows> {
    const where = { userId: this.userId };
    const [settings = null] = withoutUserId(await this.prisma.userSettings.findMany({ where }));
    return {
      liftRecords: exportLiftRecords(await this.prisma.liftRecord.findMany({ where, orderBy: LIFT_RECORD_ORDER })),
      trainingMaxes: withoutUserId(
        await this.prisma.trainingMax.findMany({ where, orderBy: [{ program: 'asc' }, { lift: 'asc' }] }),
      ),
      strengthGoals: withoutUserId(
        await this.prisma.strengthGoal.findMany({ where, orderBy: [{ program: 'asc' }, { lift: 'asc' }] }),
      ),
      customPrograms: withoutUserId(
        await this.prisma.customProgram.findMany({
          where,
          orderBy: { createdAt: 'asc' },
          include: { specs: { orderBy: [{ week: 'asc' }, { offset: 'asc' }, { order: 'asc' }] } },
        }),
      ),
      customLifts: withoutUserId(await this.prisma.customLift.findMany({ where, orderBy: { name: 'asc' } })),
      barbellComplexes: withoutUserId(await this.prisma.barbellComplex.findMany({ where, orderBy: { name: 'asc' } })),
      savedGroups: withoutUserId(await this.prisma.savedGroup.findMany({ where, orderBy: { name: 'asc' } })),
      programDayGroups: withoutUserId(
        await this.prisma.programDayGroup.findMany({ where, orderBy: [{ program: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] }),
      ),
      phaseStretches: withoutUserId(
        await this.prisma.phaseStretch.findMany({ where, orderBy: [{ setting: 'asc' }, { startDate: 'asc' }, { id: 'asc' }] }),
      ),
      proposedAdditions: withoutUserId(
        await this.prisma.proposedAddition.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      ),
      userSettings: settings,
      macrocycles: withoutUserId(
        await this.prisma.macrocycle.findMany({ where, orderBy: [{ program: 'asc' }, { startDate: 'asc' }] }),
      ),
      macrocycleDashboards: withoutUserId(await this.prisma.macrocycleDashboard.findMany({ where })),
      macrocycleScheduledWorkouts: withoutUserId(await this.prisma.macrocycleScheduledWorkout.findMany({ where })),
      trainingMaxHistory: withoutUserId(await this.prisma.trainingMaxHistory.findMany({ where })),
      // Weigh-ins live in body_measurement as kind `weight` (#1864); the key keeps its old shape.
      bodyWeights: withoutUserId(
        (
          await this.prisma.bodyMeasurement.findMany({
            where: { ...where, ...WEIGHT },
            orderBy: { date: 'asc' },
          })
        ).map(({ id, userId, date, value, unit, createdAt }) => ({ id, userId, date, weight: value, unit, createdAt })),
      ),
      // The other kinds (#1865); weight stays in `bodyWeights` above, so no row is exported twice.
      bodyMeasurements: withoutUserId(
        await this.prisma.bodyMeasurement.findMany({
          where: { ...where, kind: { not: WEIGHT.kind } },
          orderBy: [{ date: 'asc' }, { kind: 'asc' }, { side: 'asc' }, { method: 'asc' }],
        }),
      ),
      workoutDateOverrides: withoutUserId(await this.prisma.workoutDateOverride.findMany({ where })),
      workoutSkipOverrides: withoutUserId(await this.prisma.workoutSkipOverride.findMany({ where })),
      workoutLiftOverrides: withoutUserId(await this.prisma.workoutLiftOverride.findMany({ where })),
      workoutEndMarks: withoutUserId(await this.prisma.workoutEndMark.findMany({ where })),
      liftMetadata: withoutUserId(await this.prisma.liftMetadata.findMany({ where })),
      liftAliases: withoutUserId(await this.prisma.liftAlias.findMany({ where, orderBy: { name: 'asc' } })),
      liftModifications: withoutUserId(await this.prisma.liftModification.findMany({ where })),
      liftModificationMaxes: withoutUserId(await this.prisma.liftModificationMax.findMany({ where })),
      missingMaxDismissals: withoutUserId(await this.prisma.missingMaxDismissal.findMany({ where })),
      focusBlocks: withoutUserId(await this.prisma.focusBlock.findMany({ where })),
      focusDayStates: withoutUserId(await this.prisma.focusDayState.findMany({ where })),
      supplementDayTypes: withoutUserId(await this.prisma.supplementDayType.findMany({ where, orderBy: { position: 'asc' } })),
      supplementItems: withoutUserId(await this.prisma.supplementItem.findMany({ where, orderBy: { position: 'asc' } })),
      supplementDoses: withoutUserId(
        await this.prisma.supplementDose.findMany({ where, orderBy: [{ itemId: 'asc' }, { position: 'asc' }] }),
      ),
      supplementMixParts: withoutUserId(
        await this.prisma.supplementMixPart.findMany({ where, orderBy: [{ mixId: 'asc' }, { position: 'asc' }] }),
      ),
      supplementChanges: withoutUserId(await this.prisma.supplementChange.findMany({ where, orderBy: { seq: 'asc' } })),
      // Never the ciphertext columns, the spreadsheet ID on its own or the OAuth request (ADR-047).
      googleSheetLinks: await this.prisma.googleSheetLink.findMany({
        where,
        select: { status: true, spreadsheetUrl: true, lastMirroredAt: true, createdAt: true },
      }),
    };
  }

  private liftRecordWhere(filter: LiftRecordExportFilter): Prisma.LiftRecordWhereInput {
    const where: Prisma.LiftRecordWhereInput = { userId: this.userId };
    if (filter.program !== undefined) where.program = filter.program;
    if (filter.macrocycleNum !== undefined) where.macrocycleNum = filter.macrocycleNum;
    if (filter.workoutNums !== undefined) where.workoutNum = { in: filter.workoutNums };
    if (filter.from || filter.to) {
      where.date = { ...(filter.from && { gte: filter.from }), ...(filter.to && { lte: filter.to }) };
    }
    return where;
  }

  async readLiftRecords(filter: LiftRecordExportFilter, slice?: { skip: number; take: number }) {
    return exportLiftRecords(
      await this.prisma.liftRecord.findMany({
        where: this.liftRecordWhere(filter),
        orderBy: LIFT_RECORD_ORDER,
        ...slice,
      }),
    );
  }

  async readLiftRecordGroups(filter: LiftRecordExportFilter): Promise<LiftRecordGroup[]> {
    const groups = await this.prisma.liftRecord.groupBy({
      by: ['program', 'macrocycleNum', 'workoutNum'],
      where: this.liftRecordWhere(filter),
      _count: { _all: true },
      _min: { date: true },
    });
    return groups.map((g) => {
      // Every group has a row, and `date` is required, so the earliest date exists.
      if (!g._min.date) throw new Error('A group of lift records has no earliest date');
      return {
        program: g.program,
        macrocycleNum: g.macrocycleNum,
        workoutNum: g.workoutNum,
        rows: g._count._all,
        first: g._min.date,
      };
    });
  }
}
