import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  Matches,
  Max,
  MaxLength,
  Min,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import type { StartNextMacrocycleRequest } from '@lifting-logbook/types';
import { CUSTOM_PROGRAM_LENGTH_MAX, CUSTOM_PROGRAM_LENGTH_MIN, NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { TrainingMaxEntryDto } from './update-training-maxes.dto';
import { PROGRAM_MAX_LENGTH, PROGRAM_PATTERN } from './program.pipe';

// These routes take programs in the query and body, where neither ParseProgramPipe nor
// ReservedProgramGuard (which read `:program`) applies, so their rules are applied here.
const PROGRAM_MESSAGE = 'A program must contain only letters, digits, hyphens and underscores';

function ProgramId(): PropertyDecorator {
  return (target, key) => {
    MaxLength(PROGRAM_MAX_LENGTH)(target, key);
    Matches(PROGRAM_PATTERN, { message: PROGRAM_MESSAGE })(target, key);
    NotEquals(NON_CYCLE_PROGRAM, { message: `'${NON_CYCLE_PROGRAM}' can't be used here` })(target, key);
  };
}

/** Query of GET /macrocycles/next (#2316). */
export class NextMacrocycleQueryDto {
  /** The program the next macrocycle would be on. */
  @ProgramId()
  program!: string;

  /** The active program, whose current macrocycle would end. */
  @ProgramId()
  from!: string;
}

/** Body of POST /macrocycles/next (#2316). */
export class StartNextMacrocycleDto implements StartNextMacrocycleRequest {
  @ProgramId()
  fromProgram!: string;

  @ProgramId()
  program!: string;

  @IsDateString()
  macrocycleDate!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => TrainingMaxEntryDto)
  trainingMaxes?: TrainingMaxEntryDto[];

  @IsOptional()
  @IsInt()
  @Min(1)
  expectedMacrocycleNum?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  expectedTargetMacrocycleNum?: number;

  /** The service also refuses a length that isn't a whole number of the program's blocks. */
  @IsOptional()
  @IsInt()
  @Min(CUSTOM_PROGRAM_LENGTH_MIN)
  @Max(CUSTOM_PROGRAM_LENGTH_MAX)
  lengthWeeks?: number;
}
