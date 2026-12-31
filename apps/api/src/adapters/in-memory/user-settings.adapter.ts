import type {
  BodyFatFormula,
  DefaultProgressionSetting,
  LengthUnit,
  EquipmentItem,
  UserSettingsResponse,
  UserWorkoutSchedule,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  resolveLengthUnit,
  readStoredEquipment,
  resolveMidThighDistanceCm,
  resolvePhaseSuggestionDays,
  resolveComplianceGoal,
} from '@lifting-logbook/types/values';
import {
  IUserSettingsRepository,
  PhysiquePatch,
  StoredPhysique,
  UpsertSettingsPatch,
} from '../../ports/IUserSettingsRepository';

export class InMemoryUserSettingsRepository implements IUserSettingsRepository {
  private activeProgram: string | null = null;
  private workoutSchedule: UserWorkoutSchedule | null = null;
  private defaultWeightIncrement: number | null = null;
  private unit: WeightUnit | null = null;
  private lengthUnit: LengthUnit | null = null;
  private defaultProgression: DefaultProgressionSetting | null = null;
  private bodyFatFormula: BodyFatFormula | null = null;
  private midThighDistanceCm: number | null = null;
  private phaseSuggestionDays: number | null = null;
  private complianceGoal: number | null = null;

  async getSettings(): Promise<UserSettingsResponse> {
    return {
      activeProgram: this.activeProgram,
      workoutSchedule: this.workoutSchedule,
      defaultWeightIncrement: this.defaultWeightIncrement,
      unit: this.unit,
      lengthUnit: resolveLengthUnit(this.lengthUnit, this.unit),
      defaultProgression: this.defaultProgression,
      bodyFatFormula: this.bodyFatFormula,
      midThighDistanceCm: resolveMidThighDistanceCm(this.midThighDistanceCm, resolveLengthUnit(this.lengthUnit, this.unit)),
      phaseSuggestionDays: resolvePhaseSuggestionDays(this.phaseSuggestionDays),
      complianceGoal: resolveComplianceGoal(this.complianceGoal),
    };
  }

  // Mirrors PrismaUserSettingsRepository's patch semantics: `undefined` leaves a field
  // unchanged, explicit `null` clears it (for activeProgram, only an import's undo sends one —
  // see UpsertSettingsPatch).
  async upsertSettings(patch: UpsertSettingsPatch): Promise<UserSettingsResponse> {
    if (patch.activeProgram !== undefined) this.activeProgram = patch.activeProgram;
    if (patch.workoutSchedule !== undefined) this.workoutSchedule = patch.workoutSchedule;
    if (patch.defaultWeightIncrement !== undefined) {
      this.defaultWeightIncrement = patch.defaultWeightIncrement;
    }
    if (patch.unit !== undefined) this.unit = patch.unit;
    if (patch.lengthUnit !== undefined) this.lengthUnit = patch.lengthUnit;
    if (patch.bodyFatFormula !== undefined) this.bodyFatFormula = patch.bodyFatFormula;
    if (patch.midThighDistanceCm !== undefined) this.midThighDistanceCm = patch.midThighDistanceCm;
    if (patch.phaseSuggestionDays !== undefined) this.phaseSuggestionDays = patch.phaseSuggestionDays;
    if (patch.complianceGoal !== undefined) this.complianceGoal = patch.complianceGoal;
    if (patch.defaultProgression !== undefined) {
      this.defaultProgression = patch.defaultProgression && {
        type: patch.defaultProgression.type,
        increment: patch.defaultProgression.increment ?? null,
        repsLow: patch.defaultProgression.repsLow ?? null,
        repsHigh: patch.defaultProgression.repsHigh ?? null,
      };
    }
    return this.getSettings();
  }

  setSchedule(schedule: UserWorkoutSchedule | null): void {
    this.workoutSchedule = schedule;
  }

  setActiveProgram(program: string | null): void {
    this.activeProgram = program;
  }

  setDefaultWeightIncrement(increment: number | null): void {
    this.defaultWeightIncrement = increment;
  }

  setUnit(unit: WeightUnit | null): void {
    this.unit = unit;
  }

  private timerSettings: unknown = null;

  async getTimerSettings(): Promise<unknown> {
    return this.timerSettings;
  }

  // Stored as a JSON round trip, as the Prisma column would.
  async setTimerSettings(settings: object): Promise<void> {
    this.timerSettings = JSON.parse(JSON.stringify(settings));
  }

  private equipment: readonly EquipmentItem[] | null = null;

  async getEquipment(): Promise<EquipmentItem[] | null> {
    return readStoredEquipment(this.equipment);
  }

  async setEquipment(equipment: readonly EquipmentItem[] | null): Promise<void> {
    this.equipment = equipment && [...equipment];
  }

  private physique: StoredPhysique = { age: null, ageSetOn: null, settings: null, maintenanceRange: null };

  async getPhysique(): Promise<StoredPhysique> {
    const { maintenanceRange } = this.physique;
    return { ...this.physique, maintenanceRange: maintenanceRange && { ...maintenanceRange } };
  }

  async getSettingsWithPhysique(): Promise<{ settings: UserSettingsResponse; physique: StoredPhysique }> {
    return { settings: await this.getSettings(), physique: await this.getPhysique() };
  }

  // Mirrors PrismaUserSettingsRepository: `undefined` leaves a field unchanged, `null` clears it.
  async updatePhysique(patch: PhysiquePatch): Promise<StoredPhysique> {
    if (patch.age !== undefined) {
      this.physique.age = patch.age === null ? null : patch.age.age;
      this.physique.ageSetOn = patch.age === null ? null : patch.age.setOn;
    }
    if (patch.settings !== undefined) {
      this.physique.settings = patch.settings === null ? null : JSON.parse(JSON.stringify(patch.settings));
    }
    if (patch.maintenanceRange !== undefined) {
      this.physique.maintenanceRange = patch.maintenanceRange && { ...patch.maintenanceRange };
    }
    return this.getPhysique();
  }
}
