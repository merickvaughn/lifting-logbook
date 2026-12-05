/**
 * The API's response types for these domain types are derived from them with `Serialized<T>`
 * (#987). This pins each derived type to the JSON shape the API sent before the change, field for
 * field, optionality included, so a derivation that changes the wire fails `npm run typecheck`.
 * The checks are compile-time; the runtime assertion only keeps Jest from reporting an empty file.
 */
import type {
  CustomProgramSpecRow,
  LiftModificationRef,
  LiftName,
  LiftRecordResponse,
  MacrocycleNumber,
  MaxReductionFlagResponse,
  StrengthGoalResponse,
  TrainingMaxHistoryEntryResponse,
  TrainingMaxResponse,
  WeekType,
  WeightUnit,
} from '@lifting-logbook/types';

type Expand<T> = { [K in keyof T]: T[K] };
type Equal<A, B> =
  (<T>() => T extends Expand<A> ? 1 : 2) extends <T>() => T extends Expand<B> ? 1 : 2 ? true : false;

// The hand-written response interfaces as they stood before #987.
interface WireTrainingMax {
  lift: LiftName;
  weight: number;
  unit: WeightUnit;
  dateUpdated: string;
}
interface WireMaxReductionFlag {
  lift: LiftName;
  currentWeight: number;
  proposedWeight: number;
  modificationId?: string;
}
interface WireTrainingMaxHistoryEntry {
  id: string;
  lift: LiftName;
  weight: number;
  unit: WeightUnit;
  date: string;
  isPR: boolean;
  source: 'test' | 'program';
  goalMet: boolean;
}
interface WireLiftRecord {
  id: string;
  program: string;
  macrocycleNum: MacrocycleNumber;
  workoutNum: number;
  date: string;
  lift: LiftName;
  occurrence?: number;
  setNum: number;
  weight: number;
  reps: number;
  notes: string;
  modifications?: LiftModificationRef[];
  complex?: string;
  complexRound?: number;
  holdsMax?: true;
  plannedWeight?: number;
}
interface WireStrengthGoal {
  lift: string;
  goalType: 'absolute' | 'relative';
  target?: number;
  unit: 'lbs' | 'kg';
  ratio?: number;
  updatedAt: string;
}

const checks = {
  trainingMax: true satisfies Equal<TrainingMaxResponse, WireTrainingMax>,
  maxReductionFlag: true satisfies Equal<MaxReductionFlagResponse, WireMaxReductionFlag>,
  trainingMaxHistoryEntry: true satisfies Equal<TrainingMaxHistoryEntryResponse, WireTrainingMaxHistoryEntry>,
  liftRecord: true satisfies Equal<LiftRecordResponse, WireLiftRecord>,
  strengthGoal: true satisfies Equal<StrengthGoalResponse, WireStrengthGoal>,
  // A misspelt week type (`'tset'`) no longer typechecks on a custom program row.
  customRowWeekType: true satisfies Equal<{ w: CustomProgramSpecRow['weekType'] }, { w: WeekType | undefined }>,
};

describe('wire types derived from domain types (#987)', () => {
  it('match the response shapes the API sends', () => {
    expect(Object.values(checks).every(Boolean)).toBe(true);
  });
});
