import { fetchBarbellComplexes, fetchCustomLifts, fetchLiftCatalog } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { loadLifterDemoLinks } from '@/lib/loadLifterDemoLinks';
import { getPreferredUnit } from '@/lib/preferences';
import NonCycleWorkout from '../NonCycleWorkout';
import type { Metadata } from 'next';
import { pageTitle } from '@/lib/page-title';

export const metadata: Metadata = { title: pageTitle('New non-cycle workout') };

/** Starts a non-cycle workout (#1184). Its first set creates it. */
export default async function NewNonCycleWorkoutPage() {
  const program = await getActiveProgram();
  const [catalog, unit, complexes, customLifts, demoLinks] = await Promise.all([
    // Suggestions only: any lift name can be typed, so the page works without them.
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    fetchLiftCatalog(program).catch((): string[] => []),
    getPreferredUnit(),
    // + Group reads them again when it opens (#1745), so the page works without them.
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    fetchBarbellComplexes().catch((err: unknown) => {
      console.error('[NonCycleWorkoutPage] complexes fetch failed, the page opens with none', err);
      return [];
    }),
    // + Group offers them as lifts (#1745); without them it offers the catalog's.
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    fetchCustomLifts().catch((err: unknown) => {
      console.error('[NonCycleWorkoutPage] custom lifts fetch failed, + Group offers none', err);
      return [];
    }),
    loadLifterDemoLinks('NonCycleWorkoutPage'),
  ]);
  return (
    <NonCycleWorkout
      program={program}
      catalog={catalog}
      complexes={complexes}
      customLifts={customLifts.map(({ id, name }) => ({ id, name }))}
      demoLinks={demoLinks}
      unit={unit}
      workout={null}
    />
  );
}
