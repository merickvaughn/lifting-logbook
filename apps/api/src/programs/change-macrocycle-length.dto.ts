import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, Matches, Min } from 'class-validator';
import type {
  ChangeMacrocycleLengthRequest,
  LoggedPastEndChoice,
  MacrocycleLengthScheduleChange,
} from '@lifting-logbook/types';
import { BARE_DATE_MESSAGE, BARE_DATE_PATTERN, BARE_DATE_STRING_OPTIONS } from './lift-record.limits';

/** The most workouts a macrocycle can hold: 52 weeks of a workout every day. */
const MACROCYCLE_LENGTH_MAX_WORKOUTS = 52 * 7;

/** POST /programs/:program/macrocycles/:macrocycleNum/length (#2726). */
export class ChangeMacrocycleLengthDto implements ChangeMacrocycleLengthRequest {
  /** Bounded by the program's blocks and 52 weeks, which the service checks against its spec. */
  @IsInt()
  lengthWeeks!: number;

  @IsOptional()
  @IsIn(['extend', 'redistribute'])
  schedule?: MacrocycleLengthScheduleChange;

  @IsOptional()
  @IsIn(['keep', 'move'])
  loggedPastEnd?: LoggedPastEndChoice;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MACROCYCLE_LENGTH_MAX_WORKOUTS)
  @IsInt({ each: true })
  @Min(1, { each: true })
  expectedLoggedPastEnd?: number[];

  /** The lifter's local date, a bare calendar date, as re-dating takes it. */
  @Matches(BARE_DATE_PATTERN, { message: BARE_DATE_MESSAGE })
  @IsDateString(BARE_DATE_STRING_OPTIONS)
  today!: string;

  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}
