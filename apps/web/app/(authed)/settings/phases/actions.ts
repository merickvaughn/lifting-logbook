'use server';

import { revalidatePath } from 'next/cache';
import { updateUserSettings } from '@/lib/api';
import type { UserSettingsResponse } from '@lifting-logbook/types';

// Server-side boundary: lib/api.ts is 'server-only', so a client component cannot import it.
// How many days before a training phase starts the Focus page suggests its focus block (#2478);
// `null` clears the lifter's choice so the default applies.
export async function savePhaseSuggestionDays(phaseSuggestionDays: number | null): Promise<UserSettingsResponse> {
  const result = await updateUserSettings({ phaseSuggestionDays });
  revalidatePath('/settings/phases');
  revalidatePath('/programs/focus');
  return result;
}
