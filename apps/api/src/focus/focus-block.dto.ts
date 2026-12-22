import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import {
  FOCUS_ALIGNS,
  FOCUS_TARGETS,
  FOCUS_DELOADS,
  FOCUS_INCLUDES,
  FOCUS_LIMITS,
  FOCUS_ON_ENDS,
  FOCUS_OVERLAPS,
  FOCUS_PERIODS,
  FOCUS_PROGRESSION_TYPES,
  FOCUS_SELECTIONS,
  FOCUS_STYLES,
} from '@lifting-logbook/types/values';
import type {
  CreateFocusBlockRequest,
  FocusAlign,
  FocusTarget,
  FocusDeload,
  FocusInclude,
  FocusOnEnd,
  FocusOverlap,
  FocusPeriod,
  FocusPoolEntry,
  FocusProgression,
  FocusStyle,
  FocusSelection,
  FocusTimer,
  ReorderFocusBlocksRequest,
  UpdateFocusBlockRequest,
  UpdateFocusSettingsRequest,
} from '@lifting-logbook/types';


/** `YYYY-MM-DD`. The controller checks the day exists in its month. */
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// swapTo and ruleInstead name a pool lift, and picks and trims match pool lifts by name (a pick may
// also name a lift outside the pool, #2702), so each lift may appear once.
// Case-sensitive, as those names are compared. Malformed entries are left to the other checks.
@ValidatorConstraint({ name: 'HasUniquePoolLifts', async: false })
class HasUniquePoolLiftsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (!Array.isArray(value)) return true;
    const lifts = value
      .map((entry: unknown) => (entry as { lift?: unknown } | null)?.lift)
      .filter((lift): lift is string => typeof lift === 'string');
    return new Set(lifts).size === lifts.length;
  }
  defaultMessage(): string {
    return 'pool must not list the same lift more than once';
  }
}

// A non-empty `ruleInstead` on a rule lift is the lift done instead of it, so it must be another
// lift in the same pool (#2539). Core reads it only for a rule lift, so one left on another lift
// doesn't block a save the lifter can't see the reason for. Malformed entries are left to the
// other checks.
@ValidatorConstraint({ name: 'HasPoolRuleSubstitutes', async: false })
class HasPoolRuleSubstitutesConstraint implements ValidatorConstraintInterface {
  private offender(value: unknown): string | undefined {
    if (!Array.isArray(value)) return undefined;
    const entries = value.filter(
      (entry): entry is { lift?: unknown; include?: unknown; ruleInstead?: unknown } =>
        typeof entry === 'object' && entry !== null,
    );
    const lifts = new Set(entries.map((entry) => entry.lift).filter((lift): lift is string => typeof lift === 'string'));
    const bad = entries.find(
      (entry) =>
        entry.include === 'rule' &&
        typeof entry.ruleInstead === 'string' &&
        entry.ruleInstead !== '' &&
        (entry.ruleInstead === entry.lift || !lifts.has(entry.ruleInstead)),
    );
    return bad ? String(bad.lift) : undefined;
  }
  validate(value: unknown): boolean {
    return this.offender(value) === undefined;
  }
  defaultMessage(args?: ValidationArguments): string {
    return `ruleInstead on "${this.offender(args?.value) ?? ''}" must name another lift in the pool`;
  }
}

export class FocusTimerDto implements FocusTimer {
  @IsInt() @Min(0) @Max(FOCUS_LIMITS.MAX_TIMER_SEC) prep!: number;
  @IsInt() @Min(0) @Max(FOCUS_LIMITS.MAX_TIMER_SEC) set!: number;
  @IsInt() @Min(0) @Max(FOCUS_LIMITS.MAX_TIMER_SEC) rest!: number;
}

export class FocusPoolEntryDto implements FocusPoolEntry {
  @IsString() @MinLength(1) @MaxLength(FOCUS_LIMITS.MAX_LIFT_NAME) lift!: string;

  @IsIn(FOCUS_INCLUDES) include!: FocusInclude;

  // Empty means "none", as in the prototype.
  @IsString() @MaxLength(FOCUS_LIMITS.MAX_LIFT_NAME) ruleLift!: string;
  @IsString() @MaxLength(FOCUS_LIMITS.MAX_LIFT_NAME) swapTo!: string;

  // For include 'rule': the pool lift done instead on days ruleLift is planned. Omitted or empty
  // means skip. Checked against the pool by HasPoolRuleSubstitutes.
  @IsOptional() @IsString() @MaxLength(FOCUS_LIMITS.MAX_LIFT_NAME) ruleInstead?: string;

  @IsInt() @Min(1) @Max(FOCUS_LIMITS.MAX_SETS) sets!: number;
  @IsInt() @Min(1) @Max(FOCUS_LIMITS.MAX_REPS) repsLow!: number;
  @IsInt() @Min(1) @Max(FOCUS_LIMITS.MAX_REPS) repsHigh!: number;

  // Directly known weights: any value the user enters, never rounded.
  @IsNumber() @Min(0) @Max(FOCUS_LIMITS.MAX_WEIGHT) weight!: number;
  @IsNumber() @Min(0) @Max(FOCUS_LIMITS.MAX_WEIGHT) trainingMax!: number;
  // A program's progression style the lift runs instead of the block's (#2540). Omitted follows the block.
  @IsOptional() @IsIn(FOCUS_STYLES) style?: FocusStyle;
  @IsNumber() @Min(0) @Max(100) percent!: number;
  @IsNumber() @Min(1) @Max(10) rpe!: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(FOCUS_LIMITS.MAX_SETS)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(FOCUS_LIMITS.MAX_REPS, { each: true })
  lastReps?: number[];

  // Recorded by the focus plan read (#1221); the setup page sends it back unchanged.
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'lastDate must be an ISO date (YYYY-MM-DD)' })
  lastDate?: string;

  // Set by the API when the lift is put on the 5/3/1 wave (#2570); the setup page sends it back,
  // and a value sent is replaced by the stored one.
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'waveStart must be an ISO date (YYYY-MM-DD)' })
  waveStart?: string;

  // What a wave lift's max rises by once per wave (#2595). Omitted uses core's defaultWaveRaise.
  @IsOptional() @IsNumber() @Min(FOCUS_LIMITS.MIN_WAVE_RAISE) @Max(FOCUS_LIMITS.MAX_WAVE_RAISE) waveRaise?: number;

  // What the max rose by when its wave was last raised (#2595), recorded by the focus plan read;
  // the setup page sends it back unchanged.
  @IsOptional() @IsNumber() @Min(0) @Max(FOCUS_LIMITS.MAX_WAVE_RAISE) lastRaise?: number;
}

/** The fields a focus block's create and update share. */
class FocusBlockFieldsDto {
  @IsIn(FOCUS_TARGETS) area!: FocusTarget;
  @IsIn(FOCUS_PERIODS) period!: FocusPeriod;
  @IsIn(FOCUS_ALIGNS) align!: FocusAlign;
  @IsString() @Matches(ISO_DATE_PATTERN, { message: 'start must be an ISO date (YYYY-MM-DD)' }) start!: string;
  @IsIn(FOCUS_SELECTIONS) selection!: FocusSelection;
  @IsIn(FOCUS_OVERLAPS) overlap!: FocusOverlap;
  @IsIn(FOCUS_PROGRESSION_TYPES) progression!: FocusProgression;

  // Rejects primitives, which @ValidateNested alone silently accepts.
  @IsObject()
  @ValidateNested()
  @Type(() => FocusTimerDto)
  timer!: FocusTimerDto;

  @IsIn(FOCUS_ON_ENDS) onEnd!: FocusOnEnd;

  // Explicit null: no next area.
  @ValidateIf((o: FocusBlockFieldsDto) => o.nextArea !== null)
  @IsIn(FOCUS_TARGETS)
  nextArea!: FocusTarget | null;

  @IsArray()
  @ArrayMaxSize(FOCUS_LIMITS.MAX_POOL)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Validate(HasUniquePoolLiftsConstraint)
  @Validate(HasPoolRuleSubstitutesConstraint)
  @Type(() => FocusPoolEntryDto)
  pool!: FocusPoolEntryDto[];
}

export class CreateFocusBlockDto extends FocusBlockFieldsDto implements CreateFocusBlockRequest {
  // Required with period 'macrocycle' (#2672); sent with another period, the controller refuses it.
  @ValidateIf((o: CreateFocusBlockDto) => o.period === 'macrocycle' || o.macrocycleStart !== undefined)
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'macrocycleStart must be an ISO date (YYYY-MM-DD)' })
  macrocycleStart?: string;

  @ValidateIf((o: CreateFocusBlockDto) => o.period === 'macrocycle' || o.end !== undefined)
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'end must be an ISO date (YYYY-MM-DD)' })
  end?: string;

  // Omitted: DEFAULT_FOCUS_DELOAD, so a client from before #2234 creates a block that plans as
  // before. @ValidateIf rather than @IsOptional, so an explicit null is rejected.
  @ValidateIf((o: CreateFocusBlockDto) => o.deload !== undefined) @IsIn(FOCUS_DELOADS) deload?: FocusDeload;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  series?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(FOCUS_LIMITS.MAX_PRIORITY)
  priority?: number;
}

/**
 * Every field optional. @ValidateIf rather than @IsOptional, so an explicit `null` is
 * rejected for the fields where null means nothing (only `nextArea` takes null).
 */
export class UpdateFocusBlockDto implements UpdateFocusBlockRequest {
  @ValidateIf((o: UpdateFocusBlockDto) => o.area !== undefined) @IsIn(FOCUS_TARGETS) area?: FocusTarget;
  @ValidateIf((o: UpdateFocusBlockDto) => o.period !== undefined) @IsIn(FOCUS_PERIODS) period?: FocusPeriod;
  @ValidateIf((o: UpdateFocusBlockDto) => o.align !== undefined) @IsIn(FOCUS_ALIGNS) align?: FocusAlign;

  @ValidateIf((o: UpdateFocusBlockDto) => o.start !== undefined)
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'start must be an ISO date (YYYY-MM-DD)' })
  start?: string;

  @ValidateIf((o: UpdateFocusBlockDto) => o.selection !== undefined)
  @IsIn(FOCUS_SELECTIONS)
  selection?: FocusSelection;

  @ValidateIf((o: UpdateFocusBlockDto) => o.overlap !== undefined) @IsIn(FOCUS_OVERLAPS) overlap?: FocusOverlap;
  @ValidateIf((o: UpdateFocusBlockDto) => o.deload !== undefined) @IsIn(FOCUS_DELOADS) deload?: FocusDeload;

  @ValidateIf((o: UpdateFocusBlockDto) => o.progression !== undefined)
  @IsIn(FOCUS_PROGRESSION_TYPES)
  progression?: FocusProgression;

  @ValidateIf((o: UpdateFocusBlockDto) => o.timer !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => FocusTimerDto)
  timer?: FocusTimerDto;

  @ValidateIf((o: UpdateFocusBlockDto) => o.onEnd !== undefined) @IsIn(FOCUS_ON_ENDS) onEnd?: FocusOnEnd;

  @ValidateIf((o: UpdateFocusBlockDto) => o.nextArea !== undefined && o.nextArea !== null)
  @IsIn(FOCUS_TARGETS)
  nextArea?: FocusTarget | null;

  @ValidateIf((o: UpdateFocusBlockDto) => o.pool !== undefined)
  @IsArray()
  @ArrayMaxSize(FOCUS_LIMITS.MAX_POOL)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Validate(HasUniquePoolLiftsConstraint)
  @Validate(HasPoolRuleSubstitutesConstraint)
  @Type(() => FocusPoolEntryDto)
  pool?: FocusPoolEntryDto[];

  // The version the client read; checked against the stored one (ADR-039, Amendment 7).
  @ValidateIf((o: UpdateFocusBlockDto) => o.version !== undefined) @IsInt() @Min(1) version?: number;
}

export class ReorderFocusBlocksDto implements ReorderFocusBlocksRequest {
  @IsArray()
  @ArrayMaxSize(FOCUS_LIMITS.MAX_PRIORITY)
  @IsString({ each: true })
  ids!: string[];
}

export class FocusSettingsDto implements UpdateFocusSettingsRequest {
  @IsInt() @Min(0) @Max(FOCUS_LIMITS.MAX_GUIDE_SETS) sets!: number;
  @IsInt() @Min(0) @Max(FOCUS_LIMITS.MAX_GUIDE_MINUTES) minutes!: number;
}
