import { notFound } from 'next/navigation';
import { fetchBarbellComplexes, fetchCustomLifts, fetchLiftCatalog, fetchNonCycleWorkout } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { getPreferredUnit } from '@/lib/preferences';
import NonCycleWorkout from '../NonCycleWorkout';

/** One non-cycle workout (#1184): add sets, edit them, or delete it. */
export default async function NonCycleWorkoutPage({ params }: { params: Promise<{ workoutNum: string }> }) {
  const workoutNum = Number((await params).workoutNum);
  if (!Number.isInteger(workoutNum) || workoutNum < 1) notFound();
  const program = await getActiveProgram();
  const [workout, catalog, unit, complexes, customLifts] = await Promise.all([
    fetchNonCycleWorkout(workoutNum),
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
    // Names for the custom lift ids an imported set is stored under (#1290); without them those
    // sets show the id.
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    fetchCustomLifts().catch((err: unknown) => {
      console.error('[NonCycleWorkoutPage] custom lifts fetch failed, their sets show ids', err);
      return [];
    }),
  ]);
  if (!workout) notFound();
  return (
    <NonCycleWorkout
      program={program}
      catalog={catalog}
      complexes={complexes}
      customLifts={customLifts.map(({ id, name }) => ({ id, name }))}
      unit={unit}
      workout={workout}
    />
  );
}
