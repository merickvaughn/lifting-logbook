import type { ApiClient } from '@lifting-logbook/api-client';
import { localToday, macrocycleLengthStepWeeks } from '@lifting-logbook/core';
import { currentLengthWeeks } from '@lifting-logbook/view-models';

import { programOf } from './program';

/** What the Change length screen needs about the macrocycle in progress (#3449). */
export interface LengthChange {
  program: string;
  macrocycleNum: number;
  /** The weeks a length is typed in: a mesocycle's, or 1 for a repeating program. */
  stepWeeks: number;
  /** The weeks it runs now. */
  currentWeeks: number;
  /** Whether a schedule is saved, so dates follow training days and the schedule choice is asked. */
  scheduled: boolean;
  /** The lifter's local date, from which Redistribute re-dates. */
  today: string;
}

/**
 * Reads the macrocycle in progress for the Change length screen, as the web's dashboard page reads
 * it for its card: the lifter's program and schedule, its dashboard and its spec. `null` when no
 * macrocycle is in progress. Every read is load-bearing, so a failure rejects and the screen offers
 * to read again.
 */
export async function loadLengthChange(client: ApiClient): Promise<LengthChange | null> {
  const settings = await client.fetchUserSettings();
  const program = programOf(settings);
  // Read alongside the dashboard, but a failure counts only once a macrocycle is known to be in
  // progress: with none, a deleted program's spec read fails and that isn't this read's failure.
  const specRead = client.fetchProgramSpec(program);
  specRead.catch(() => undefined);
  const dashboard = await client.fetchMacrocycleDashboard(program);
  if (!dashboard) return null;
  const spec = await specRead;
  return {
    program,
    macrocycleNum: dashboard.macrocycleNum,
    stepWeeks: macrocycleLengthStepWeeks(program, spec),
    currentWeeks: currentLengthWeeks(program, spec, dashboard.lengthWeeks),
    scheduled: settings.workoutSchedule != null,
    today: localToday(),
  };
}
