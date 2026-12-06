import { fetchBarbellComplexes, fetchLiftCatalog } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { getPreferredUnit } from '@/lib/preferences';
import NonCycleWorkout from '../NonCycleWorkout';

/** Starts a non-cycle workout (#1184). Its first set creates it. */
export default async function NewNonCycleWorkoutPage() {
  const program = await getActiveProgram();
  const [catalog, unit, complexes] = await Promise.all([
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
  ]);
  // A new workout's sets are stored under the names typed, so no custom lift ids need naming.
  return (
    <NonCycleWorkout program={program} catalog={catalog} complexes={complexes} customLifts={[]} unit={unit} workout={null} />
  );
}
