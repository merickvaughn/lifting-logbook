import { cache } from 'react';
import { redirect } from 'next/navigation';
import type { CustomProgramSummaryResponse } from '@lifting-logbook/types';
import { fetchCustomPrograms, fetchTrainingMaxes } from '@/lib/api';
import { readMacrocycleDashboard } from '@/lib/currentDashboard';
import { getActiveProgram, getUserSettings } from '@/lib/active-program';
import { getPreferredUnit } from '@/lib/preferences';
import { programChoices } from '@/lib/programChoices';
import { isCustomProgramId, userPrograms } from '@/lib/user-programs';
import StartNextMacrocycle from './StartNextMacrocycle';
import type { Metadata } from 'next';
import { pageTitle } from '@/lib/page-title';

// One read per request, shared by the title and the page.
const currentDashboard = cache(async () => readMacrocycleDashboard(await getActiveProgram()));

// Named for where the page sends the lifter: Next announces this title during the redirect, so a
// static "Start your next macrocycle" was read out on every trip to the dashboard (#2868).
export async function generateMetadata(): Promise<Metadata> {
  const dashboard = await currentDashboard();
  return {
    title: pageTitle(dashboard ? `Macrocycle ${dashboard.macrocycleNum}` : 'Start your next macrocycle'),
  };
}

export default async function MacrocyclePage() {
  const program = await getActiveProgram();

  // No current macrocycle is a 404, which comes back as null. Any other failure throws to the
  // error page: sending the lifter to onboarding on a failed read could write new training maxes
  // over the stored ones (#1550).
  const dashboard = await currentDashboard();
  if (dashboard) redirect(`/macrocycle/${dashboard.macrocycleNum}`);

  // getActiveProgram falls back to a default program when the settings read fails. The start form
  // would then start a macrocycle on a program the lifter isn't on, so a failed read throws here.
  // The read is request-cached, so this is the same result getActiveProgram saw.
  const settings = await getUserSettings();

  // A lifter with training maxes starts the next macrocycle from them (#1550). Onboarding is for
  // one with none.
  const [maxes, customPrograms, unit] = await Promise.all([
    fetchTrainingMaxes(program),
    customProgramsToName(program),
    getPreferredUnit(),
  ]);
  if (maxes.length === 0) redirect('/onboarding');

  return (
    <StartNextMacrocycle
      program={program}
      programName={userPrograms(customPrograms, program).find((p) => p.id === program)?.name ?? 'Custom program'}
      maxCount={maxes.length}
      programs={programChoices(customPrograms, program)}
      schedule={settings.workoutSchedule}
      unit={unit}
    />
  );
}

/**
 * The custom programs when the active program is one, to name it; the form reads the list itself for
 * its Program step (#2368). None when they can't be read, which leaves it named "Custom program", as in the form.
 */
async function customProgramsToName(program: string): Promise<CustomProgramSummaryResponse[]> {
  if (!isCustomProgramId(program)) return [];
  try {
    return await fetchCustomPrograms();
  } catch (err) {
    // fallback-covered-by: apps/web/app/(authed)/macrocycle/page.test.tsx
    console.error('[MacrocyclePage] custom programs fetch failed, leaving the program unnamed', err);
    return [];
  }
}
