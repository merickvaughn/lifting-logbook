import type { ApiClient } from '@lifting-logbook/api-client';
import type { UserSettingsResponse } from '@lifting-logbook/types';

/**
 * The program a lifter with none chosen runs. The web's `getActiveProgram`
 * (`apps/web/lib/active-program.ts`) falls back to the same, unless its server sets
 * `DEFAULT_PROGRAM`, which a phone build can't read; change both together.
 */
const DEFAULT_PROGRAM = '5-3-1';

/** The program the lifter runs: the one chosen in their settings, else {@link DEFAULT_PROGRAM}. */
export function programOf(settings: Pick<UserSettingsResponse, 'activeProgram'>): string {
  return settings.activeProgram ?? DEFAULT_PROGRAM;
}

/** Reads the lifter's settings for the program they run (#3183: the one place the fallback lives). */
export async function readProgram(client: ApiClient): Promise<string> {
  return programOf(await client.fetchUserSettings());
}
