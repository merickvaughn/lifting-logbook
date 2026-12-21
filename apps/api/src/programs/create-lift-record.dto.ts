import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ModificationAmountsConstraint } from './modification-amounts.validator';
import { MAX_SET_NUM, MAX_SET_OCCURRENCE } from '@lifting-logbook/core';
import type {
  CreateLiftRecordRequest,
  CreateNonCycleWorkoutRequest,
  SetStage,
  SetStyle,
} from '@lifting-logbook/types';
import {
  COMPLEX_LIMITS,
  SET_STRUCTURE_LIMITS,
  SET_STYLES,
} from '@lifting-logbook/types/values';
import {
  BARE_DATE_MESSAGE,
  BARE_DATE_PATTERN,
  BARE_DATE_STRING_OPTIONS,
  MAX_NON_CYCLE_WORKOUT_NUM,
  MAX_NOTES_LENGTH,
  MAX_REPS,
  MAX_SET_MODIFICATIONS,
  MAX_WEIGHT,
} from './lift-record.limits';

/** One stage of a drop or rest-pause set after the first (#1738). */
export class SetStageDto implements SetStage {
  @IsNumber()
  @Min(0)
  @Max(MAX_WEIGHT)
  weight!: number;

  @IsInt()
  @Min(1)
  @Max(MAX_REPS)
  reps!: number;

  // The rest before this stage, in seconds: a rest-pause stage's pause. @ValidateIf, not
  // @IsOptional(): a null rest is refused, where it would otherwise pass and leave a stage the
  // stored set can't be read back with.
  @ValidateIf((o: SetStageDto) => o.restSeconds !== undefined)
  @IsInt()
  @Min(1)
  @Max(SET_STRUCTURE_LIMITS.MAX_STAGE_REST_SECONDS)
  restSeconds?: number;
}

/** One set's fields, shared by a set logged into a workout and the set a non-cycle workout starts with. */
export class LiftRecordSetDto {
  // Trimmed before validation: an untrimmed value (e.g. "Bench Press " from a stray
  // trailing space) is a *different* natural key / id-path-segment than the
  // canonical trimmed name (packages/core/src/utils/import/liftRecordNaturalKey.ts),
  // so it would silently fragment one lift's history across two string variants
  // rather than colliding with (and being caught as a duplicate of) the real record.
  // Trimming also means a whitespace-only value becomes `''` and is caught by
  // @IsNotEmpty below, rather than needing a separate pattern check.
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  lift!: string;

  // Which occurrence of `lift` in the workout, from 0 (#1027); omitted means 0. The
  // bound is a bug catcher, like `setNum`'s: no day plans one lift 20 times.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_SET_OCCURRENCE)
  occurrence?: number;

  // 50, not CustomProgramSpecRowDto's 20 — this is logged performance data (warm-ups,
  // drop sets, extra work) rather than a prescribed program spec, so it needs more
  // headroom, but still bounded to catch an obvious bug rather than left unbounded.
  @IsInt()
  @Min(1)
  @Max(MAX_SET_NUM)
  setNum!: number;

  // Float, not Int (matches the `weight Float` column) — fractional plate loads
  // (e.g. 182.5 lbs) are valid. 0 is allowed for bodyweight-only exercises.
  @IsNumber()
  @Min(0)
  @Max(MAX_WEIGHT)
  weight!: number;

  @IsInt()
  @Min(1)
  @Max(MAX_REPS)
  reps!: number;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_NOTES_LENGTH)
  notes?: string;

  // Whether each id belongs to this user and this lift needs a read, so the controller checks
  // that through assertSetModifications. @ValidateIf, not @IsOptional(): null is not "none".
  @ValidateIf((o: LiftRecordSetDto) => o.modifications !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_SET_MODIFICATIONS)
  @ArrayUnique()
  @IsString({ each: true })
  modifications?: string[];

  // What each modification carried, by id, beside the bar weight (#2156). It never adds into the
  // weight or any calculation. Every key must be one of `modifications` and take an amount.
  @ValidateIf((o: LiftRecordSetDto) => o.modificationAmounts !== undefined)
  @Validate(ModificationAmountsConstraint)
  modificationAmounts?: Record<string, number>;

  // The complex the set was done in, by name, as logged and imported sets name it (#1494, #1496),
  // in a workout or in a non-cycle workout's first set (#1571).
  // Not checked against the lifter's complexes: like an imported set's, the tag stands for the set
  // even after the complex is renamed or deleted.
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(COMPLEX_LIMITS.MAX_NAME_LENGTH)
  complex?: string;

  // A round is at most the set number, since each round takes a set of its own. Refused without
  // `complex` by LiftRecordsController.createLiftRecord and NonCycleWorkoutsController.create.
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SET_NUM)
  complexRound?: number;

  // The superset or circuit the set was done in, by its label in the workout (#1738).
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(SET_STRUCTURE_LIMITS.MAX_GROUP_LENGTH)
  setGroup?: string;

  // A drop or rest-pause set, with the stages after the first (#1738). How the stages relate to
  // the set (lighter drops, a rest-pause at the set's weight, no stages on a complex set) is checked
  // by core's `setStructureProblem` in the controllers, since it compares fields.
  @IsOptional()
  @IsIn(SET_STYLES)
  setStyle?: SetStyle;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SET_STRUCTURE_LIMITS.MAX_STAGES)
  @ValidateNested({ each: true })
  @Type(() => SetStageDto)
  stages?: SetStageDto[];
}

// Implements the shared request contract in @lifting-logbook/types for every field
// except `program` (see below). For the rest, `implements` catches a required member
// being removed or retyped — it does NOT catch a newly-added *optional* member, which
// this class would then simply omit with no compile error. Before this class existed,
// the controller declared `@Body() body: CreateLiftRecordRequest` directly — a plain
// interface is erased at compile time, so Nest's ValidationPipe had no metatype to
// validate against and silently let any JSON object through unchecked (issue #893).
export class CreateLiftRecordDto
  extends LiftRecordSetDto
  implements Omit<CreateLiftRecordRequest, 'program'>, Partial<Pick<CreateLiftRecordRequest, 'program'>>
{
  // Optional here even though the shared interface marks it required: the handler
  // never reads `body.program` for the write itself — the route's `:program` param is
  // authoritative — but LiftRecordsController.createLiftRecord now rejects a request
  // whose body.program *conflicts* with the route param (issue #893 review round 3:
  // a silently-discarded-on-mismatch field is a worse trap than an ignored one, once
  // it's a declared part of the validated contract). Optional because existing
  // callers are inconsistent about sending it at all; still declared (and
  // type-checked when present) so clients that do send it — matching the documented
  // interface — aren't rejected by `forbidNonWhitelisted` (configureApp's global
  // ValidationPipe).
  @IsOptional()
  @IsString()
  program?: string;

  // The planned slot the page showed the lift swapped into (#2533): the first set keeps that swap.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  replaces?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_SET_OCCURRENCE)
  replacesOccurrence?: number;

  // An extra set past the plan, or a set of a lift added for the day (#1578): it never moves a
  // training max.
  @IsOptional()
  @IsBoolean()
  holdsMax?: boolean;

  // Logged after its group's time cap ran out (#2066): kept, but the density progression doesn't
  // count it.
  @IsOptional()
  @IsBoolean()
  overTime?: boolean;

  // The weight the plan offered the set at, in the terms `weight` is in (#1609). Left out of a set
  // with no plan slot.
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MAX_WEIGHT)
  plannedWeight?: number;

  // The body weight, in lbs, subtracted to log `weight` as the added load alone (#1613). The logger
  // sends it for a bodyweight lift's set.
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MAX_WEIGHT)
  loggedBodyWeight?: number;

  // Upper bounds are generous (well beyond any realistic program length) — they exist
  // to turn an obvious client bug (a stray digit, an off-by-orders-of-magnitude loop
  // index) into a clean 400 at the boundary instead of silently storing garbage that
  // only surfaces later as a broken dashboard/week layout. Mirrors the precedent set
  // by CustomProgramSpecRowDto's @Max(20) on `sets`/`reps` for the same controller
  // family's structural fields. These bounds apply to this direct-write endpoint only
  // — the CSV import path (importLiftRecords → parseLiftRecords/validateLiftImport)
  // has its own, separate, looser validation and is untouched by this DTO.
  @IsInt()
  @Min(1)
  @Max(1000)
  macrocycleNum!: number;

  // A non-cycle workout's number has no ceiling but the column's (decision 23): its one
  // macrocycle never ends, so its workouts count up past 1000. Every other program keeps
  // MAX_WORKOUT_NUM, which LiftRecordsController applies once it knows the route's program.
  @IsInt()
  @Min(1)
  @Max(MAX_NON_CYCLE_WORKOUT_NUM)
  workoutNum!: number;

  /**
   * Bare calendar date, `YYYY-MM-DD`. When omitted (or an empty string — see the
   * `@Transform` below) the server uses the scheduled date for this workout, falling
   * back to today.
   *
   * Restricted to a bare date — no time/offset component — after #893's review round
   * 3 found that accepting one was actively unsafe: the controller normalizes via
   * `toUTCMidnight(new Date(body.date))`, which reads *UTC* components, so an
   * offset-bearing value silently shifts to a different calendar day (verified:
   * `2026-05-01T23:30:00-07:00` stores as `2026-05-02`), and an offset-less
   * date-time is parsed in the *server's local* timezone per the ES spec, so the
   * same request stores a different day on a local dev box vs. Cloud Run. `date` is
   * part of both the `@@unique` natural key and the public id (issue #884), so
   * either failure mode silently files the record under the wrong day.
   *
   * `@Matches` and `@IsDateString({ strict: true, strictSeparator: true })` overlap
   * deliberately: validator.js's `isISO8601`, even strict, still accepts the ISO
   * 8601 week-date (`2026-W05`) and ordinal-date (`2026-001`) forms that
   * `new Date(...)` can't parse or silently misparses — `@Matches` rules those out by
   * shape; `@IsDateString`'s strict mode then rejects shape-valid-but-nonexistent
   * dates (`2026-02-30`, which would otherwise silently roll over to March). See also
   * the defensive `Number.isNaN` guard in LiftRecordsController.createLiftRecord,
   * scoped to this field specifically, as a last-resort backstop against a future
   * validator-library quirk in either decorator.
   *
   * The `@Transform` maps an empty string to `undefined` before validation runs, so
   * `date: ''` — what `<input type="date">` sends when cleared, per
   * the web logger's WorkoutDateRow.tsx, sent with each set by WorkingSetRow.tsx — is treated as "not provided" (falls back to the scheduled
   * date) rather than rejected, matching the controller's own `if (body.date)`
   * truthiness check, which already treated `''` that way before this DTO existed.
   */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === '' ? undefined : value))
  @Matches(BARE_DATE_PATTERN, { message: BARE_DATE_MESSAGE })
  @IsDateString(BARE_DATE_STRING_OPTIONS)
  date?: string;
}

/**
 * The set a non-cycle workout starts with (`POST /non-cycle-workouts`, #1184): its date and
 * first set. The workout's number is the server's to take, under the import lock, so two
 * workouts on one date stay separate. `date` is required, because a non-cycle workout has no
 * schedule to fall back on, and validated like `CreateLiftRecordDto.date`.
 */
export class CreateNonCycleWorkoutDto extends LiftRecordSetDto implements CreateNonCycleWorkoutRequest {
  @Matches(BARE_DATE_PATTERN, { message: BARE_DATE_MESSAGE })
  @IsDateString(BARE_DATE_STRING_OPTIONS)
  date!: string;
}
