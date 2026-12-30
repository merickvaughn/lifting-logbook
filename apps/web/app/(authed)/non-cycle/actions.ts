'use server';

import { readNonCycleMaxReset as readWith, type NonCycleMaxReset } from '@lifting-logbook/view-models';
import { getUserSettings } from '@/lib/active-program';
import { fetchAllLiftMetadata, fetchCustomLifts, fetchProgramSpec, fetchTrainingMaxes } from '@/lib/api';

/**
 * What a non-cycle workout's Finish workout reads its sets against (#1719), as view-models'
 * `readNonCycleMaxReset` reads it with the web's server-side client (#3265). Null with no active
 * program; a failed read throws, and the page says so and lets Finish be tried again.
 */
export async function readNonCycleMaxReset(): Promise<NonCycleMaxReset | null> {
  return readWith({
    fetchUserSettings: getUserSettings,
    fetchProgramSpec,
    fetchTrainingMaxes,
    fetchCustomLifts: () => fetchCustomLifts(),
    fetchAllLiftMetadata,
  });
}
