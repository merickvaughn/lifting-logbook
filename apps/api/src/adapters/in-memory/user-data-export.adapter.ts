import { LiftRecord, parseIsoDate } from '@lifting-logbook/core';
import { LiftRecordExportRow } from '@lifting-logbook/core/csv';
import { IBarbellComplexRepository } from '../../ports/IBarbellComplexRepository';
import { ICustomLiftRepository } from '../../ports/ICustomLiftRepository';
import { IProposedAdditionRepository } from '../../ports/IProposedAdditionRepository';
import { ISavedGroupRepository } from '../../ports/ISavedGroupRepository';
import { groupsOf } from '../../data-export/lift-record-export';
import { InMemoryGoogleSheetLinkRepository } from './google-sheet-link.adapter';
import { InMemoryLiftingProgramSpecRepository } from './lifting-program-spec.adapter';
import { InMemoryProgramDayGroupRepository } from './program-day-group.adapter';
import {
  IUserDataExportRepository,
  LiftRecordExportFilter,
  LiftRecordGroup,
  UserDataRows,
} from '../../ports/IUserDataExportRepository';
import { IUserSettingsRepository } from '../../ports/IUserSettingsRepository';
import { InMemoryStrengthGoalRepository } from './strength-goal.adapter';
import { InMemorySupplementRepository } from './supplement.adapter';
import { InMemoryTrainingMaxRepository } from './training-max.adapter';

/**
 * Lift records, training maxes, strength goals, custom programs, custom lifts, complexes, saved groups, settings, supplements and the Google
 * Sheet link, which is
 * what the endpoint's in-memory tests read. Every other table is empty here, and row shapes and order
 * follow the in-memory stores. Only Postgres is authoritative for `logbook.json`, which is proven
 * in data-export.db.e2e.spec.ts.
 */
export class InMemoryUserDataExportRepository implements IUserDataExportRepository {
  constructor(
    private readonly records: ReadonlyMap<string, LiftRecord[]>,
    private readonly trainingMax: InMemoryTrainingMaxRepository,
    private readonly strengthGoal: InMemoryStrengthGoalRepository,
    private readonly customLift: ICustomLiftRepository,
    private readonly barbellComplex: IBarbellComplexRepository,
    private readonly savedGroup: ISavedGroupRepository,
    private readonly userSettings: IUserSettingsRepository,
    private readonly supplement: InMemorySupplementRepository,
    private readonly googleSheetLink: InMemoryGoogleSheetLinkRepository,
    // Left out where one spec store serves every user (SystemDbRepositoryFactory), so an export
    // can't carry another user's programs.
    private readonly liftingProgramSpec?: InMemoryLiftingProgramSpecRepository,
    private readonly programDayGroup?: InMemoryProgramDayGroupRepository,
    private readonly proposedAddition?: IProposedAdditionRepository,
  ) {}

  private allLiftRecords(): LiftRecordExportRow[] {
    return [...this.records].flatMap(([program, rows]) =>
      rows.map((r) => ({
        ...r,
        program,
        occurrence: r.occurrence ?? 0,
        modifications: r.modifications ?? [],
      })),
    );
  }

  private takenBy(filter: LiftRecordExportFilter): LiftRecordExportRow[] {
    return this.allLiftRecords().filter(
      (r) =>
        (filter.program === undefined || r.program === filter.program) &&
        (filter.macrocycleNum === undefined || r.macrocycleNum === filter.macrocycleNum) &&
        (filter.workoutNums === undefined || filter.workoutNums.includes(r.workoutNum)) &&
        (filter.from === undefined || r.date.getTime() >= filter.from.getTime()) &&
        (filter.to === undefined || r.date.getTime() <= filter.to.getTime()),
    );
  }

  async readLiftRecords(
    filter: LiftRecordExportFilter,
    slice?: { skip: number; take: number },
  ): Promise<LiftRecordExportRow[]> {
    // The Prisma adapter's LIFT_RECORD_ORDER, which a slice counts in.
    const rows = this.takenBy(filter).sort(
      (a, b) =>
        a.program.localeCompare(b.program) ||
        a.macrocycleNum - b.macrocycleNum ||
        a.date.getTime() - b.date.getTime() ||
        a.workoutNum - b.workoutNum ||
        a.lift.localeCompare(b.lift) ||
        a.occurrence - b.occurrence ||
        a.setNum - b.setNum,
    );
    return slice ? rows.slice(slice.skip, slice.skip + slice.take) : rows;
  }

  async readLiftRecordGroups(filter: LiftRecordExportFilter): Promise<LiftRecordGroup[]> {
    return groupsOf(this.takenBy(filter));
  }

  async readAll(): Promise<UserDataRows> {
    const settings = await this.userSettings.getSettings();
    // Under the column names the table stores them in, as the Prisma adapter reads them (#2275):
    // `ageSetOn` is a date column, a `Date` at UTC midnight there too.
    const physique = await this.userSettings.getPhysique();
    const ageSetOn = physique.ageSetOn === null ? null : parseIsoDate(physique.ageSetOn);
    // The maintenance range in its three columns (#2874), all null when none is set.
    const range = physique.maintenanceRange;
    const userSettings = {
      ...settings,
      age: physique.age,
      ageSetOn,
      physiqueSettings: physique.settings,
      maintenanceRangeBottom: range === null ? null : range.bottom,
      maintenanceRangeTop: range === null ? null : range.top,
      maintenanceRangeUnit: range === null ? null : range.unit,
      equipment: await this.userSettings.getEquipment(),
    };
    return {
      liftRecords: this.allLiftRecords(),
      trainingMaxes: this.trainingMax.allByProgram(),
      strengthGoals: this.strengthGoal.allByProgram(),
      customPrograms: this.liftingProgramSpec?.customPrograms() ?? [],
      // In the columns the table stores, as the Prisma adapter reads them (#1531), deleted
      // (archived) lifts too, as Prisma's findMany reads them: the export names their sets (#1293).
      customLifts: (await this.customLift.list({ includeArchived: true })).map((lift) => ({
        id: lift.id,
        name: lift.name,
        classification: lift.classification,
        patterns: lift.movementProfile.patterns,
        jointActions: lift.movementProfile.jointActions,
        complexity: lift.movementProfile.complexity,
        isBodyweightComponent: lift.isBodyweightComponent ?? false,
        archivedAt: lift.archivedAt ?? null,
        createdAt: lift.createdAt,
      })),
      // The account's own only: the built-in complexes (#1818) come with the app, not the export.
      barbellComplexes: (await this.barbellComplex.list()).map((complex) => {
        // As the table stores it: the timing in its three columns (#1556).
        const { userId: _userId, interval, ...rest } = complex;
        const columns =
          interval === null ? { workSeconds: null, restSeconds: null, rounds: null } : { ...interval };
        return { ...rest, ...columns };
      }),
      savedGroups: (await this.savedGroup.list()).map(({ userId: _userId, ...rest }) => rest),
      // As the table stores them; the export writes each program's to its day-groups.csv (#1845).
      programDayGroups: (this.programDayGroup?.all() ?? []).map(({ userId: _userId, ...rest }) => rest),
      phaseStretches: [],
      proposedAdditions: ((await this.proposedAddition?.list()) ?? []).map(({ userId: _userId, ...rest }) => rest),
      userSettings,
      macrocycles: [],
      macrocycleDashboards: [],
      macrocycleScheduledWorkouts: [],
      trainingMaxHistory: [],
      bodyWeights: [],
      bodyMeasurements: [],
      workoutDateOverrides: [],
      workoutSkipOverrides: [],
      workoutLiftOverrides: [],
      workoutEndMarks: [],
      liftMetadata: [],
      liftAliases: [],
      liftModifications: [],
      liftModificationMaxes: [],
      missingMaxDismissals: [],
      focusBlocks: [],
      focusDayStates: [],
      googleSheetLinks: this.googleSheetLink.exportRows(),
      ...this.supplement.exportRows(),
    };
  }
}
