import { IsObject } from 'class-validator';
import { PutTimerSettingsRequest } from '@lifting-logbook/types';

/**
 * PUT /users/me/settings/timer (#962). Only the outer shape is checked here: the controller runs
 * the blob through core's `normalizeTimerSettings`, the same rules the browser applies, rather
 * than a second copy of them in decorators.
 */
export class PutTimerSettingsDto implements PutTimerSettingsRequest {
  @IsObject()
  settings!: Record<string, unknown>;
}
