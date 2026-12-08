import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsObject, IsString, ValidateNested } from 'class-validator';
import { BodyWeightResponse, RecordBodyWeightsRequest } from '@lifting-logbook/types';
import { PutBodyWeightDto } from './put-body-weight.dto';

/**
 * The most weigh-ins one batch saves: almost three years of daily weigh-ins, against the owner's 68.
 * Each is its own upsert inside the request's transaction, which has the default 15 s budget, so
 * the cap is set where a batch commits well inside it; `programs.db.e2e.spec.ts` saves a batch at
 * the cap. A runaway client can't send an unbounded body.
 */
export const MAX_BODY_WEIGHTS_PER_BATCH = 1_000;

/** One weigh-in in a batch: a {@link PutBodyWeightDto} with its date. The controller checks the date. */
export class BodyWeightEntryDto extends PutBodyWeightDto implements BodyWeightResponse {
  @IsString()
  date!: string;
}

// Implements the shared request contract, which a ValidationPipe can't validate as an interface.
export class RecordBodyWeightsDto implements RecordBodyWeightsRequest {
  @IsArray()
  @ArrayMaxSize(MAX_BODY_WEIGHTS_PER_BATCH)
  // Rejects primitives, which @ValidateNested alone silently accepts.
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BodyWeightEntryDto)
  entries!: BodyWeightEntryDto[];
}
