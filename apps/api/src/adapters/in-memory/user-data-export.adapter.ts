import { LiftRecord, LiftRecordExportRow } from '@lifting-logbook/core';
import { IBarbellComplexRepository } from '../../ports/IBarbellComplexRepository';
import { ICustomLiftRepository } from '../../ports/ICustomLiftRepository';
import { groupsOf } from '../../data-export/lift-record-export';
import { InMemoryGoogleSheetLinkRepository } from './google-sheet-link.adapter';
import { InMemoryLiftingProgramSpecRepository } from './lifting-program-spec.adapter';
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
 * Lift records, training maxes, strength goals, custom programs, custom lifts, complexes, settings, supplements and the Google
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
    private readonly userSettings: IUserSettingsRepository,
    private readonly supplement: InMemorySupplementRepository,
    private readonly googleSheetLink: InMemoryGoogleSheetLinkRepository,
    // Left out where one spec store serves every user (SystemDbRepositoryFactory), so an export
    // can't carry another user's programs.
    private readonly liftingProgramSpec?: InMemoryLiftingProgramSpecRepository,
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
    const rows = this.takenBy(filter);
    if (!slice) return rows;
    // The order Postgres reads in: the sets of one workout and date follow each other.
    const key = (r: LiftRecordExportRow) =>
      [r.date.getTime(), r.workoutNum, r.lift, r.occurrence, r.setNum] as const;
    const sorted = rows.sort((a, b) => {
      const [x, y] = [key(a), key(b)];
      return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]) || x[3] - y[3] || x[4] - y[4];
    });
    return sorted.slice(slice.skip, slice.skip + slice.take);
  }

  async readLiftRecordGroups(filter: LiftRecordExportFilter): Promise<LiftRecordGroup[]> {
    return groupsOf(this.takenBy(filter));
  }

  async readAll(): Promise<UserDataRows> {
    const settings = await this.userSettings.getSettings();
    return {
      liftRecords: this.allLiftRecords(),
      trainingMaxes: this.trainingMax.allByProgram(),
      strengthGoals: this.strengthGoal.allByProgram(),
      customPrograms: this.liftingProgramSpec?.customPrograms() ?? [],
      // In the columns the table stores, as the Prisma adapter reads them (#1531).
      customLifts: (await this.customLift.list()).map((lift) => ({
        id: lift.id,
        name: lift.name,
        classification: lift.classification,
        patterns: lift.movementProfile.patterns,
        jointActions: lift.movementProfile.jointActions,
        complexity: lift.movementProfile.complexity,
        isBodyweightComponent: lift.isBodyweightComponent ?? false,
        createdAt: lift.createdAt,
      })),
      barbellComplexes: (await this.barbellComplex.list()).map((complex) => {
        // As the table stores it: the timing in its three columns (#1556).
        const { userId: _userId, interval, ...rest } = complex;
        const columns =
          interval === null ? { workSeconds: null, restSeconds: null, rounds: null } : { ...interval };
        return { ...rest, ...columns };
      }),
      userSettings: settings,
      macrocycles: [],
      macrocycleDashboards: [],
      macrocycleScheduledWorkouts: [],
      trainingMaxHistory: [],
      bodyWeights: [],
      workoutDateOverrides: [],
      workoutSkipOverrides: [],
      workoutLiftOverrides: [],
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
