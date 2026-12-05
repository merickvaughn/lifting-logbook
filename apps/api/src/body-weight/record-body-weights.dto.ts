import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsObject, IsString, ValidateNested } from 'class-validator';
import { BodyWeightResponse, RecordBodyWeightsRequest } from '@lifting-logbook/types';
import { PutBodyWeightDto } from './put-body-weight.dto';

/**
 * The most weigh-ins one batch saves: about 27 years of daily weigh-ins, far past the owner's 68,
 * so a scan's save never meets it while a runaway client can't send an unbounded body.
 */
export const MAX_BODY_WEIGHTS_PER_BATCH = 10_000;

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
