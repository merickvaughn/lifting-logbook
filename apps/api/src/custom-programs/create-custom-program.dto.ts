import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  Min,
  Validate,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { Type } from 'class-transformer';
import type {
  GroupTiming,
  LastSetPlan,
  LiftProgressionType,
  WarmUpBasis,
  WeekType,
} from '@lifting-logbook/types';
import {
  CUSTOM_PROGRAM_LENGTH_MAX,
  CUSTOM_PROGRAM_LENGTH_MIN,
  LOAD_PCT_MAX,
  LOAD_PCT_MIN,
  WARM_UP_BASES,
  WEEK_TYPES,
} from '@lifting-logbook/types/values';
import type { CreateCustomProgramRequest } from '@lifting-logbook/types';
import { PROGRAM_GROUP_PATTERN, groupTimingProblem, groupTimingShape, lastSetRowProblem, parseWarmUp, readGroupTiming } from '@lifting-logbook/core';
import { IsLiftProgression, IsProgressionReps } from '../lifts/progression.validation';
import { MAX_SET_MODIFICATIONS } from '../programs/lift-record.limits';

// Cross-field guard: the work percentage for set i is (1 - i * wtDecrementPct), so the
// final set is (1 - (sets-1) * wtDecrementPct). When that goes below 0 the prescribed
// weight is negative — PROG_SPEC_WORK_PCTS throws a RangeError at plan-generation time.
// Enforcing the bound here turns that latent 500 into a 400 at creation. Mirrors the
// core guard exactly (minPct >= 0 is allowed; a final set of 0 is valid).
@ValidatorConstraint({ name: 'wtDecrementWithinSetBound', async: false })
export class WtDecrementWithinSetBound implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    const { sets } = args.object as { sets?: unknown };
    // Defer to @IsInt/@Min/@IsNumber for type/range errors on the sibling fields;
    // a single-set scheme has no later set to drive negative.
    if (typeof sets !== 'number' || typeof value !== 'number' || sets <= 1) return true;
    return 1 - (sets - 1) * value >= 0;
  }
  defaultMessage(args: ValidationArguments): string {
    const { sets } = args.object as { sets?: number };
    const bound = typeof sets === 'number' && sets > 1 ? 1 / (sets - 1) : 1;
    return `wtDecrementPct must be at most ${bound} for ${sets ?? '?'} sets (a larger value drives the final set's weight negative)`;
  }
}

// A row's group timing (#2064): `{ kind: 'cap', seconds }`, `{ kind: 'interval', seconds, rounds }`
// or `{ kind: 'workrest', workSeconds, restSeconds, rounds }` (#2150) and nothing else, within core's bounds. A timing on a row with no group, and one its group's rows
// disagree on, are refused by the repository, which sees the rows an update keeps.
// Typed from GroupTiming, so a new kind or field fails typecheck here rather than refusing a valid
// timing at run time.
const GROUP_TIMING_KEYS: {
  readonly [K in GroupTiming['kind']]: readonly (keyof Extract<GroupTiming, { kind: K }>)[];
} = {
  cap: ['kind', 'seconds'],
  interval: ['kind', 'seconds', 'rounds'],
  workrest: ['kind', 'workSeconds', 'restSeconds', 'rounds'],
};
@ValidatorConstraint({ name: 'isGroupTiming', async: false })
export class IsGroupTiming implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === null || value === undefined) return true;
    const timing = readGroupTiming(value);
    if (timing === null || typeof value !== 'object') return false;
    const allowed: readonly string[] = GROUP_TIMING_KEYS[timing.kind];
    return Object.keys(value).every((key) => allowed.includes(key));
  }
  defaultMessage(args: ValidationArguments): string {
    const shaped = groupTimingShape(args.value);
    const problem = shaped ? groupTimingProblem(shaped) : null;
    return `${args.property}: ${
      problem ??
      "must be { kind: 'cap', seconds }, { kind: 'interval', seconds, rounds } or { kind: 'workrest', workSeconds, restSeconds, rounds }"
    }`;
  }
}

// A row's per-set rep targets (#1819): one per working set, so the list's length is the row's
// `sets`. Each entry's type and range are checked by the decorators on the field.
@ValidatorConstraint({ name: 'setRepsMatchSets', async: false })
export class SetRepsMatchSets implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    const { sets } = args.object as { sets?: unknown };
    if (!Array.isArray(value) || typeof sets !== 'number') return true;
    // [] is none, as the store keeps it and a response leaves it out.
    return value.length === 0 || value.length === sets;
  }
  defaultMessage(args: ValidationArguments): string {
    const { sets } = args.object as { sets?: number };
    return `setReps must give one target per set (${sets ?? '?'})`;
  }
}

// A row's last-set plan (#1740), checked by the core check the CSV import and the editor share,
// so the API refuses what they refuse, with the same message: a plan that doesn't hold together,
// or any plan on a complex row.
const rowLift = (args: ValidationArguments): string =>
  'lift' in args.object && typeof args.object.lift === 'string' ? args.object.lift : '';

@ValidatorConstraint({ name: 'isLastSetPlan', async: false })
export class IsLastSetPlan implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    return lastSetRowProblem(rowLift(args), value) === undefined;
  }
  defaultMessage(args: ValidationArguments): string {
    return `${args.property}: ${lastSetRowProblem(rowLift(args), args.value)?.message ?? 'not a last-set plan'}`;
  }
}

// A row's warm-up (#2697), checked by core parseWarmUp, as the spec import checks the column: a
// ramp name, sets like `40x5, 50x4`, the fractions stored before #2697, or blank for none.
@ValidatorConstraint({ name: 'isWarmUp', async: false })
export class IsWarmUp implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && 'warmUp' in parseWarmUp(value);
  }
  defaultMessage(args: ValidationArguments): string {
    const read = typeof args.value === 'string' ? parseWarmUp(args.value) : undefined;
    return `${args.property}: ${read && 'problem' in read ? read.problem : 'must be text'}`;
  }
}

export class CustomProgramSpecRowDto {
  @IsInt() @IsIn([1, 2, 3]) week!: number;
  @IsInt() @Min(0) offset!: number;
  @IsString() lift!: string;
  // Must be > 0 — a zero increment makes MROUND divide by zero (NaN weights).
  @IsNumber() @IsPositive() increment!: number;
  @IsInt() @Min(1) order!: number;
  @IsInt() @Min(1) @Max(20) sets!: number;
  @IsInt() @Min(1) @Max(20) reps!: number;
  @IsBoolean() amrap!: boolean;
  @Validate(IsWarmUp) warmUpPct!: string;
  // Per-set weight drop, as a fraction of TM. @Min/@Max block the gross cases;
  // WtDecrementWithinSetBound enforces the exact cross-field bound (≤ 1/(sets-1)).
  @IsNumber() @Min(0) @Max(1) @Validate(WtDecrementWithinSetBound) wtDecrementPct!: number;
  @IsString() activation!: string;
  // A closed set (WeekType). Checked on writes only: rows stored before this check keep
  // whatever they hold, and the GET maps them back unvalidated (#1187).
  @IsOptional() @IsIn(WEEK_TYPES) weekType?: WeekType;
  // The row's progression override (#1210). A row with none follows the lift's own value. On
  // an update, leaving either field out keeps the stored value and null clears it, except that
  // a kept `repsLow` above the row's `reps` is cleared. `repsLow` is the bottom of the range
  // whose top is `reps`, so `reps` bounds it.
  @IsOptional() @IsLiftProgression() progression?: LiftProgressionType | null;
  @IsOptional() @IsProgressionReps('reps') repsLow?: number | null;
  // The share of the lift's max the row plans from (#1526), a fraction from 1% to the whole max.
  // Null plans from the whole max; on an update, leaving it out keeps the stored value.
  @IsOptional() @IsNumber() @Min(LOAD_PCT_MIN) @Max(LOAD_PCT_MAX) loadPct?: number | null;
  // True for a row whose logged sets don't move the lift's max (#1527). Null or false moves it; on
  // an update, leaving it out keeps the stored value.
  @IsOptional() @IsBoolean() holdsMax?: boolean | null;
  // The row's group on its day, one letter from A to Z (#1739). Null is no group; on an update,
  // leaving it out keeps the stored value. A group with one row on its day is refused by the
  // repository, which sees the rows an update keeps.
  @IsOptional() @Matches(PROGRAM_GROUP_PATTERN, { message: '$property must be one letter, A to Z' })
  group?: string | null;
  // How the row's group is timed (#2064): a cap or a round every interval. Null is untimed; on an
  // update, leaving it out keeps the stored value while the row stays in a group.
  @IsOptional() @Validate(IsGroupTiming) groupTiming?: GroupTiming | null;
  // The row's plan for its last working set: drop or rest-pause stages (#1740). Null is no plan;
  // on an update, leaving it out keeps the stored value.
  @IsOptional() @Validate(IsLastSetPlan) lastSet?: LastSetPlan | null;
  // The modification ids this slot starts with on (#1155). Left out keeps the stored list on an
  // update; [] clears it. The logger drops an id that is no longer listed, so a foreign or
  // archived one starts nothing.
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_SET_MODIFICATIONS) @ArrayUnique() @IsString({ each: true })
  modifications?: string[];
  // True for a row whose sets climb, lightest first (#1819). Null or false descends; on an update,
  // leaving it out keeps the stored value.
  @IsOptional() @IsBoolean() ascending?: boolean | null;
  // Each working set's rep target, in the order done (#1819), within the bounds `reps` has. Null
  // is `reps` on every set; on an update, leaving it out keeps the stored value.
  @IsOptional() @IsArray() @IsInt({ each: true }) @Min(1, { each: true }) @Max(20, { each: true })
  @Validate(SetRepsMatchSets)
  setReps?: number[] | null;
  // What the program's warm-up percentages are of (#2697), the same on every row, which the
  // repository checks. Null is the top set; on an update, leaving it out keeps the stored value.
  @IsOptional() @IsIn(WARM_UP_BASES) warmUpBasis?: WarmUpBasis | null;
}

export class CreateCustomProgramDto implements CreateCustomProgramRequest {
  @IsString() name!: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() baseTemplate?: string;
  // How many weeks a macrocycle runs (#1552). Null or left out runs one spec block.
  @IsOptional() @IsInt() @Min(CUSTOM_PROGRAM_LENGTH_MIN) @Max(CUSTOM_PROGRAM_LENGTH_MAX)
  lengthWeeks?: number | null;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => CustomProgramSpecRowDto)
  specs!: CustomProgramSpecRowDto[];
}
