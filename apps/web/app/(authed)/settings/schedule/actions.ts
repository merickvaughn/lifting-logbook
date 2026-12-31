'use server';

import { revalidatePath } from 'next/cache';
import { redateCurrentMacrocycle, updateUserSettings } from '@/lib/api';
import type {
  RedateMacrocycleResponse,
  UpdateUserSettingsRequest,
  UserSettingsResponse,
} from '@lifting-logbook/types';

// Server-side boundary: lib/api.ts is 'server-only', so a client component cannot import
// it directly. This action lets ScheduleForm reach the API while keeping auth-token
// acquisition (and any future server-only logic) off the wire.
export async function saveSchedule(
  body: UpdateUserSettingsRequest,
): Promise<UserSettingsResponse> {
  const result = await updateUserSettings(body);
  revalidatePath('/settings/schedule');
  return result;
}

/**
 * Saves the compliance goal (#3339); `null` clears the lifter's choice so the default applies. The
 * dashboard and History read it, so they are revalidated too.
 */
export async function saveComplianceGoal(complianceGoal: number | null): Promise<UserSettingsResponse> {
  const result = await updateUserSettings({ complianceGoal });
  revalidatePath('/settings/schedule');
  revalidatePath('/history');
  revalidatePath('/macrocycle', 'layout');
  return result;
}

/**
 * Re-dates the program's current macrocycle by the schedule just saved (#1032). `today` is the
 * lifter's local date. `macrocycleNum` is null when the program has no current macrocycle.
 */
export async function redateMacrocycle(
  program: string,
  today: string,
): Promise<RedateMacrocycleResponse> {
  return redateCurrentMacrocycle(program, today);
}
