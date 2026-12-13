import { IsIn, IsNumber, IsPositive, Max } from 'class-validator';
import type { PutBodyWeightRequest, WeightUnit } from '@lifting-logbook/types';
import { WEIGHT_UNIT_OPTIONS } from '@lifting-logbook/types/values';
import { MAX_WEIGHT } from '../programs/lift-record.limits';

// Implements the shared request contract in @lifting-logbook/types. A plain interface is erased
// at compile time, so Nest's ValidationPipe needs this class to validate against (issue #897).
// The date is a path parameter, checked by the controller (#1627).
export class PutBodyWeightDto implements PutBodyWeightRequest {
  // Float, not Int (matches the `weight Float` column). Must be > 0, matching the client's own
  // validation (the web logger's BodyWeightGate.tsx rejects `weight <= 0`): a body weight of 0 has
  // no meaning, unlike a lift's added weight. `@Max` is the sanity ceiling #893 set for lift
  // weights, the same real-world quantity in the same units.
  @IsNumber()
  @IsPositive()
  @Max(MAX_WEIGHT)
  weight!: number;

  // Sourced from the shared WEIGHT_UNIT_OPTIONS so it can't drift from WeightUnit.
  @IsIn(WEIGHT_UNIT_OPTIONS)
  unit!: WeightUnit;
}
