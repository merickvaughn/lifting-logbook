import { Prisma } from '@prisma/client';
import type {
  BodyFatFormula,
  DefaultProgressionSetting,
  UserSettingsResponse,
  EquipmentItem,
  LengthUnit,
  MaintenanceRange,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  BODY_FAT_FORMULAS,
  isLiftProgressionType,
  LENGTH_UNIT_OPTIONS,
  resolveLengthUnit,
  readStoredEquipment,
  resolveMidThighDistanceCm,
  resolvePhaseSuggestionDays,
  resolveComplianceGoal,
  isValidSchedule,
} from '@lifting-logbook/types/values';
import { parseIsoDate, toIsoDate } from '@lifting-logbook/core';
import { PrismaExecutor } from './prisma-tx.util';
import {
  IUserSettingsRepository,
  PhysiquePatch,
  StoredPhysique,
  UpsertSettingsPatch,
} from '../../ports/IUserSettingsRepository';

// Runtime guard for values read from the JSONB column. Prisma returns whatever JSON is
// stored — a manual DB edit or a pre-validator row could violate the type. Delegates to
// the shared `isValidSchedule` predicate so the read-side bounds stay locked to the
// write-side DTO bounds.
function parseSchedule(value: unknown): UserSettingsResponse['workoutSchedule'] {
  if (value === null || value === undefined) return null;
  return isValidSchedule(value) ? value : null;
}

// Runtime guard for the plain-string `unit` column — same rationale as parseSchedule
// above. The column has no DB-level CHECK constraint, only DTO validation on write.
function parseUnit(value: unknown): WeightUnit | null {
  return value === 'lbs' || value === 'kg' ? value : null;
}

// The column has a CHECK, but an unknown value still reads as unset rather than failing (#1865).
function parseLengthUnit(value: unknown): LengthUnit | null {
  return LENGTH_UNIT_OPTIONS.find((unit) => unit === value) ?? null;
}

// Same rationale (#2071): the column has a CHECK, but an unknown value reads as unset.
function parseBodyFatFormula(value: unknown): BodyFatFormula | null {
  return BODY_FAT_FORMULAS.find((formula) => formula === value) ?? null;
}

/**
 * The columns {@link toResponse} reads, so a settings read leaves out the timer settings and the
 * age and Physique settings, which are health data (#2275).
 */
const SETTINGS_COLUMNS = {
  activeProgram: true,
  workoutSchedule: true,
  defaultWeightIncrement: true,
  unit: true,
  lengthUnit: true,
  defaultProgression: true,
  defaultProgressionIncrement: true,
  defaultProgressionRepsLow: true,
  defaultProgressionRepsHigh: true,
  bodyFatFormula: true,
  midThighDistanceCm: true,
  phaseSuggestionDays: true,
  complianceGoal: true,
} as const satisfies Prisma.UserSettingsSelect;

function toResponse(row: Prisma.UserSettingsGetPayload<{ select: typeof SETTINGS_COLUMNS }> | null): UserSettingsResponse {
  const unit = parseUnit(row?.unit);
  const lengthUnit = resolveLengthUnit(parseLengthUnit(row?.lengthUnit), unit);
  return {
    activeProgram: row?.activeProgram ?? null,
    workoutSchedule: parseSchedule(row?.workoutSchedule),
    defaultWeightIncrement: row?.defaultWeightIncrement ?? null,
    unit,
    lengthUnit,
    defaultProgression: parseDefaultProgression(row),
    bodyFatFormula: parseBodyFatFormula(row?.bodyFatFormula),
    midThighDistanceCm: resolveMidThighDistanceCm(row?.midThighDistanceCm, lengthUnit),
    phaseSuggestionDays: resolvePhaseSuggestionDays(row?.phaseSuggestionDays),
    complianceGoal: resolveComplianceGoal(row?.complianceGoal),
  };
}

type DefaultProgressionColumns = {
  defaultProgression: string | null;
  defaultProgressionIncrement: number | null;
  defaultProgressionRepsLow: number | null;
  defaultProgressionRepsHigh: number | null;
};

// Same rationale again (#1210): an unknown stored type reads as unset, so the catalog applies.
function parseDefaultProgression(row: DefaultProgressionColumns | null): DefaultProgressionSetting | null {
  const type = row?.defaultProgression;
  if (!row || !isLiftProgressionType(type)) return null;
  return {
    type,
    increment: row.defaultProgressionIncrement,
    repsLow: row.defaultProgressionRepsLow,
    repsHigh: row.defaultProgressionRepsHigh,
  };
}

export class PrismaUserSettingsRepository implements IUserSettingsRepository {
  constructor(
    private readonly prisma: PrismaExecutor,
    private readonly userId: string,
  ) {}

  // Note: upsertSettings is last-write-wins across concurrent PATCH calls for the same
  // user. Acceptable for a single-tab settings flow; revisit if a multi-writer scenario
  // is introduced (e.g., background recalculation that mutates schedule).
  async getSettings(): Promise<UserSettingsResponse> {
    const row = await this.prisma.userSettings.findUnique({
      where: { userId: this.userId },
      select: SETTINGS_COLUMNS,
    });
    return toResponse(row);
  }

  async getSettingsWithPhysique(): Promise<{ settings: UserSettingsResponse; physique: StoredPhysique }> {
    const row = await this.prisma.userSettings.findUnique({
      where: { userId: this.userId },
      select: { ...SETTINGS_COLUMNS, ...PHYSIQUE_COLUMNS },
    });
    return { settings: toResponse(row), physique: toStoredPhysique(row) };
  }

  async upsertSettings(patch: UpsertSettingsPatch): Promise<UserSettingsResponse> {
    const update: Prisma.UserSettingsUncheckedUpdateInput = {};
    if (patch.activeProgram !== undefined) update.activeProgram = patch.activeProgram;
    if (patch.workoutSchedule !== undefined) {
      update.workoutSchedule =
        patch.workoutSchedule === null
          ? Prisma.JsonNull
          : // validated by WorkoutScheduleDto before reaching the repository
            (patch.workoutSchedule as unknown as Prisma.InputJsonValue);
    }
    if (patch.defaultWeightIncrement !== undefined) {
      update.defaultWeightIncrement = patch.defaultWeightIncrement;
    }
    if (patch.unit !== undefined) update.unit = patch.unit;
    if (patch.lengthUnit !== undefined) update.lengthUnit = patch.lengthUnit;
    if (patch.bodyFatFormula !== undefined) update.bodyFatFormula = patch.bodyFatFormula;
    if (patch.midThighDistanceCm !== undefined) update.midThighDistanceCm = patch.midThighDistanceCm;
    if (patch.phaseSuggestionDays !== undefined) update.phaseSuggestionDays = patch.phaseSuggestionDays;
    if (patch.complianceGoal !== undefined) update.complianceGoal = patch.complianceGoal;
    // The four columns are written together, so a new default never inherits a stale range
    // or increment from the one it replaces.
    const progression =
      patch.defaultProgression === undefined
        ? {}
        : {
            defaultProgression: patch.defaultProgression?.type ?? null,
            defaultProgressionIncrement: patch.defaultProgression?.increment ?? null,
            defaultProgressionRepsLow: patch.defaultProgression?.repsLow ?? null,
            defaultProgressionRepsHigh: patch.defaultProgression?.repsHigh ?? null,
          };
    Object.assign(update, progression);

    const create: Prisma.UserSettingsUncheckedCreateInput = { userId: this.userId };
    if (patch.activeProgram !== undefined) create.activeProgram = patch.activeProgram;
    if (patch.workoutSchedule != null) {
      create.workoutSchedule = patch.workoutSchedule as unknown as Prisma.InputJsonValue;
    }
    if (patch.defaultWeightIncrement != null) {
      create.defaultWeightIncrement = patch.defaultWeightIncrement;
    }
    if (patch.unit != null) create.unit = patch.unit;
    if (patch.lengthUnit != null) create.lengthUnit = patch.lengthUnit;
    if (patch.bodyFatFormula != null) create.bodyFatFormula = patch.bodyFatFormula;
    if (patch.midThighDistanceCm != null) create.midThighDistanceCm = patch.midThighDistanceCm;
    if (patch.phaseSuggestionDays != null) create.phaseSuggestionDays = patch.phaseSuggestionDays;
    if (patch.complianceGoal != null) create.complianceGoal = patch.complianceGoal;
    Object.assign(create, progression);

    const row = await this.prisma.userSettings.upsert({
      where: { userId: this.userId },
      create,
      update,
      select: SETTINGS_COLUMNS,
    });
    return toResponse(row);
  }

  async getTimerSettings(): Promise<unknown> {
    const row = await this.prisma.userSettings.findUnique({
      where: { userId: this.userId },
      select: { timerSettings: true },
    });
    return row?.timerSettings ?? null;
  }

  async setTimerSettings(settings: object): Promise<void> {
    const timerSettings = settings as Prisma.InputJsonValue;
    await this.prisma.userSettings.upsert({
      where: { userId: this.userId },
      create: { userId: this.userId, timerSettings },
      update: { timerSettings },
    });
  }

  async getEquipment(): Promise<EquipmentItem[] | null> {
    const row = await this.prisma.userSettings.findUnique({
      where: { userId: this.userId },
      select: { equipment: true },
    });
    return readStoredEquipment(row?.equipment);
  }

  async setEquipment(items: readonly EquipmentItem[] | null): Promise<void> {
    // DbNull, not JsonNull: the column's CHECK refuses a JSON null.
    const equipment = items === null ? Prisma.DbNull : [...items];
    await this.prisma.userSettings.upsert({
      where: { userId: this.userId },
      create: { userId: this.userId, equipment },
      update: { equipment },
    });
  }

  async getPhysique(): Promise<StoredPhysique> {
    const row = await this.prisma.userSettings.findUnique({
      where: { userId: this.userId },
      select: PHYSIQUE_COLUMNS,
    });
    return toStoredPhysique(row);
  }

  async updatePhysique(patch: PhysiquePatch): Promise<StoredPhysique> {
    const data: Prisma.UserSettingsUncheckedUpdateInput = {};
    if (patch.age !== undefined) {
      data.age = patch.age === null ? null : patch.age.age;
      data.ageSetOn = patch.age === null ? null : parseIsoDate(patch.age.setOn);
    }
    if (patch.settings !== undefined) {
      data.physiqueSettings =
        patch.settings === null
          ? Prisma.DbNull
          : // checked by core's parsePhysiqueSettings before reaching the repository
            (patch.settings as Prisma.InputJsonValue);
    }
    if (patch.maintenanceRange !== undefined) {
      // The three are written together, as the column CHECK holds.
      const range = patch.maintenanceRange;
      data.maintenanceRangeBottom = range === null ? null : range.bottom;
      data.maintenanceRangeTop = range === null ? null : range.top;
      data.maintenanceRangeUnit = range === null ? null : range.unit;
    }
    const create: Prisma.UserSettingsUncheckedCreateInput = { userId: this.userId };
    if (patch.age) {
      create.age = patch.age.age;
      create.ageSetOn = parseIsoDate(patch.age.setOn);
    }
    if (patch.settings) create.physiqueSettings = patch.settings as Prisma.InputJsonValue;
    if (patch.maintenanceRange) {
      create.maintenanceRangeBottom = patch.maintenanceRange.bottom;
      create.maintenanceRangeTop = patch.maintenanceRange.top;
      create.maintenanceRangeUnit = patch.maintenanceRange.unit;
    }
    const row = await this.prisma.userSettings.upsert({
      where: { userId: this.userId },
      create,
      update: data,
      select: PHYSIQUE_COLUMNS,
    });
    return toStoredPhysique(row);
  }
}

const PHYSIQUE_COLUMNS = {
  age: true,
  ageSetOn: true,
  physiqueSettings: true,
  maintenanceRangeBottom: true,
  maintenanceRangeTop: true,
  maintenanceRangeUnit: true,
} as const;

type PhysiqueRow = Prisma.UserSettingsGetPayload<{ select: typeof PHYSIQUE_COLUMNS }>;

function toStoredPhysique(row: PhysiqueRow | null): StoredPhysique {
  if (row === null) return { age: null, ageSetOn: null, settings: null, maintenanceRange: null };
  const maintenanceRange = toMaintenanceRange(row);
  // Both or neither, as the column CHECK holds.
  if (row.age === null || row.ageSetOn === null) {
    return { age: null, ageSetOn: null, settings: row.physiqueSettings, maintenanceRange };
  }
  return { age: row.age, ageSetOn: toIsoDate(row.ageSetOn), settings: row.physiqueSettings, maintenanceRange };
}

/** All three columns or none, as the column CHECKs hold; the unit CHECK keeps it a weight unit. */
function toMaintenanceRange(row: PhysiqueRow): MaintenanceRange | null {
  const { maintenanceRangeBottom: bottom, maintenanceRangeTop: top, maintenanceRangeUnit: unit } = row;
  if (bottom === null || top === null || (unit !== 'lbs' && unit !== 'kg')) return null;
  return { bottom, top, unit };
}
