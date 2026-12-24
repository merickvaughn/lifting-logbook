import { notFound } from 'next/navigation';
import {
  fetchBarbellComplexes,
  fetchCustomLifts,
  fetchLiftCatalog,
  fetchMacrocycleDashboard,
  fetchMacrocycles,
  fetchNonCycleWorkout,
  fetchPhaseStretches,
  fetchProgramSpec,
} from '@/lib/api';
import { attachTargets, type AttachOffer } from '../attachTargets';
import { getActiveProgram } from '@/lib/active-program';
import { loadLifterDemoLinks } from '@/lib/loadLifterDemoLinks';
import { phaseTag } from '@/lib/phases';
import { getPreferredUnit } from '@/lib/preferences';
import NonCycleWorkout from '../NonCycleWorkout';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';
import { toCustomLiftName } from '@/lib/liftNames';

export async function generateMetadata({ params }: { params: Promise<{ workoutNum: string }> }): Promise<Metadata> {
  return { title: pageTitle(`Non-cycle workout ${titleNumber((await params).workoutNum)}`) };
}

/** One non-cycle workout (#1184): add sets, edit them, or delete it. */
export default async function NonCycleWorkoutPage({ params }: { params: Promise<{ workoutNum: string }> }) {
  const workoutNum = Number((await params).workoutNum);
  if (!Number.isInteger(workoutNum) || workoutNum < 1) notFound();
  const program = await getActiveProgram();
  const [workout, catalog, unit, complexes, customLifts, stretches, demoLinks, attachOffer] = await Promise.all([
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
    // sets show the id. Deleted lifts too, which name their sets but are never offered (#1293).
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    fetchCustomLifts({ includeArchived: true }).catch((err: unknown) => {
      console.error('[NonCycleWorkoutPage] custom lifts fetch failed, their sets show ids', err);
      return [];
    }),
    // The diet and training phases for the tag under the title (#1564); without them, no tag.
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    fetchPhaseStretches().catch((err: unknown) => {
      console.error('[NonCycleWorkoutPage] phase stretches fetch failed, showing no phase tag', err);
      return null;
    }),
    loadLifterDemoLinks('NonCycleWorkoutPage'),
    // Never throws: a failed read offers no Add to macrocycle (#2790).
    loadAttachOffer(program),
  ]);
  if (!workout) notFound();
  return (
    <NonCycleWorkout
      program={program}
      catalog={catalog}
      complexes={complexes}
      customLifts={customLifts.map(toCustomLiftName)}
      demoLinks={demoLinks}
      unit={unit}
      workout={workout}
      phaseTag={stretches ? phaseTag(stretches, workout.date) : null}
      attachOffer={attachOffer}
    />
  );
}

/**
 * Add to macrocycle's offer (#2790): the active program's current macrocycle, its id and its
 * workouts with nothing logged. Null with no current macrocycle. A failed read is logged and
 * offers nothing, since the page works without it.
 */
async function loadAttachOffer(program: string): Promise<AttachOffer | null> {
  try {
    const [dashboard, specs, macrocycles] = await Promise.all([
      fetchMacrocycleDashboard(program),
      fetchProgramSpec(program),
      fetchMacrocycles(program),
    ]);
    const current = macrocycles.find((m) => m.current);
    if (!dashboard || !current) return null;
    return {
      program,
      macrocycleNum: dashboard.macrocycleNum,
      macrocycleId: current.id,
      startDate: dashboard.macrocycleStartDate,
      targets: attachTargets(program, specs, dashboard),
    };
  } catch (err) {
    // fallback-covered-by: apps/web/app/(authed)/non-cycle/page.test.tsx
    console.error('[NonCycleWorkoutPage] macrocycle read failed, offering no Add to macrocycle', err);
    return null;
  }
}
