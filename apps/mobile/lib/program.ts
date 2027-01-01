import type { ApiClient } from '@lifting-logbook/api-client';
import type { LiftingProgramSpecResponse, MacrocycleDashboardResponse, UserSettingsResponse } from '@lifting-logbook/types';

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

/** The macrocycle in progress: the lifter's settings and program, its dashboard and its spec. */
export interface MacrocycleInProgress {
  settings: UserSettingsResponse;
  program: string;
  dashboard: MacrocycleDashboardResponse;
  specs: LiftingProgramSpecResponse[];
}

/**
 * Reads the macrocycle in progress, as the web's pages read it. `null` when none is in progress.
 * Every read is load-bearing, so a failure rejects. The spec is read alongside the dashboard, but
 * its failure counts only once a macrocycle is known to be in progress: with none, a deleted
 * program's spec read fails and that isn't this read's failure.
 */
export async function readMacrocycleInProgress(client: ApiClient): Promise<MacrocycleInProgress | null> {
  const settings = await client.fetchUserSettings();
  const program = programOf(settings);
  const specRead = client.fetchProgramSpec(program);
  specRead.catch(() => undefined);
  const dashboard = await client.fetchMacrocycleDashboard(program);
  if (!dashboard) return null;
  return { settings, program, dashboard, specs: await specRead };
}

/** Reads the lifter's settings for the program they run (#3183: the one place the fallback lives). */
export async function readProgram(client: ApiClient): Promise<string> {
  return programOf(await client.fetchUserSettings());
}
