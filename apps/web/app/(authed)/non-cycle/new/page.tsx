import type { CustomLiftResponse } from '@lifting-logbook/types';
import { fetchBarbellComplexes, fetchCustomLifts, fetchLiftCatalog } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { getPreferredUnit } from '@/lib/preferences';
import { loadNonCycleResetBases } from '../loadNonCycleResetBases';
import NonCycleWorkout from '../NonCycleWorkout';

/** Starts a non-cycle workout (#1184). Its first set creates it. */
export default async function NewNonCycleWorkoutPage() {
  const program = await getActiveProgram();
  const [catalog, unit, complexes, maxReset] = await Promise.all([
    // Suggestions only: any lift name can be typed, so the page works without them.
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    fetchLiftCatalog(program).catch((): string[] => []),
    getPreferredUnit(),
    // Without them the page logs single lifts only (#1571).
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    fetchBarbellComplexes().catch((err: unknown) => {
      console.error('[NonCycleWorkoutPage] complexes fetch failed, the page offers lifts only', err);
      return [];
    }),
    // Finish workout reads them only to leave bodyweight lifts out (#1719); without them, a custom
    // bodyweight lift may be offered a reset read from its added load.
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    fetchCustomLifts()
      .catch((err: unknown): CustomLiftResponse[] => {
        console.error('[NonCycleWorkoutPage] custom lifts fetch failed, reading bodyweight from built-ins only', err);
        return [];
      })
      .then(loadNonCycleResetBases),
  ]);
  // A new workout's sets are stored under the names typed, so no custom lift ids need naming.
  return (
    <NonCycleWorkout
      program={program}
      catalog={catalog}
      complexes={complexes}
      customLifts={[]}
      maxReset={maxReset}
      unit={unit}
      workout={null}
    />
  );
}
