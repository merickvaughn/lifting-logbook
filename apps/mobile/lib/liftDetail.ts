import type { ApiClient } from '@lifting-logbook/api-client';
import type { TrainingMaxResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import { liftDetail, lifterDemoUrlFor, toCustomLiftName, type LiftDetail } from '@lifting-logbook/view-models';

import { programOf } from './program';
import { inTime } from './useVolumeInputs';

/** The web's lift page under a workout, on the phone (#3423). */
export interface LiftDetailView {
  detail: LiftDetail<TrainingMaxResponse>;
  unit: WeightUnit;
  /** The lifter's own how-to link for the lift, which wins over the catalog's video (#2293). */
  demoUrl: string | undefined;
}

/**
 * Reads a lift's detail as the web's page does (`detail/[lift]/page.tsx`): the active program's
 * maxes, max history and every lift's sets, the custom lifts that name them, and the lifter's
 * own how-to links. `null` for a lift that isn't known, which the web shows as not found. The
 * custom lifts and the links only name things, so each fails soft with a `[lift detail]` warning:
 * the lift shows as stored, or with the catalog's how-to link. The links are bounded by the weekly
 * counts' time limit, as the web bounds them. One difference from the web: a failed settings read
 * fails the screen (Retry), where the web falls back to its default program and unit. The phone's
 * other program screens do the same, since a default program could show another program's sets.
 */
export function liftDetailLoader(lift: string): (client: ApiClient) => Promise<LiftDetailView | null> {
  return async (client) => {
    const links = inTime(client.fetchAllLiftMetadata());
    const settings = await client.fetchUserSettings();
    const program = programOf(settings);
    const [maxes, history, records, customLifts, metadata] = await Promise.all([
      client.fetchTrainingMaxes(program),
      client.fetchTrainingMaxHistory(program),
      client.fetchLiftRecords(program),
      // Deleted ones too, so a deleted lift's sets keep its name (#1293).
      client.fetchCustomLifts({ includeArchived: true }).catch((err: unknown) => {
        console.warn('[lift detail] the custom lifts read failed: the lift shows as stored', err);
        return [];
      }),
      links,
    ]);
    if (metadata === null) console.warn('[lift detail] the lift settings read failed or ran slow: no how-to link of the lifter’s own');
    const names = customLifts.map(toCustomLiftName);
    const detail = liftDetail(lift, { maxes, maxHistory: history.entries, records, customLifts: names });
    if (detail === null) return null;
    return {
      detail,
      unit: settings.unit ?? DEFAULT_WEIGHT_UNIT,
      demoUrl: lifterDemoUrlFor(metadata ?? [], names)(lift),
    };
  };
}
