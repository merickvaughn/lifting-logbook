import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, Matches } from 'class-validator';
import type {
  ChangeMacrocycleLengthRequest,
  LoggedPastEndChoice,
  MacrocycleLengthScheduleChange,
} from '@lifting-logbook/types';
import { BARE_DATE_MESSAGE, BARE_DATE_PATTERN, BARE_DATE_STRING_OPTIONS } from './lift-record.limits';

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

  /** The lifter's local date, a bare calendar date, as re-dating takes it. */
  @Matches(BARE_DATE_PATTERN, { message: BARE_DATE_MESSAGE })
  @IsDateString(BARE_DATE_STRING_OPTIONS)
  today!: string;

  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}
