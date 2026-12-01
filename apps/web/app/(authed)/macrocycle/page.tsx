import { redirect } from 'next/navigation';
import { fetchCustomPrograms, fetchMacrocycleDashboard, fetchTrainingMaxes } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { PROGRAMS } from '@/lib/programs';
import { isCustomProgramId } from '@/lib/user-programs';
import type { MacrocycleDashboardResponse } from '@lifting-logbook/types';
import StartNextMacrocycle from './StartNextMacrocycle';

export default async function MacrocyclePage() {
  const program = await getActiveProgram();

  let dashboard: MacrocycleDashboardResponse | null;
  try {
    dashboard = await fetchMacrocycleDashboard(program);
  } catch {
    // API unavailable or auth token expired — redirect to onboarding rather than
    // crashing the server component and leaving the URL stuck at /macrocycle.
    redirect('/onboarding');
  }

  if (dashboard) redirect(`/macrocycle/${dashboard.macrocycleNum}`);

  // No current macrocycle. A lifter with training maxes starts the next one from them (#1550):
  // onboarding would ask for maxes again and write over the stored ones. A failed read throws to
  // the error page rather than sending them there.
  const maxes = await fetchTrainingMaxes(program);
  if (maxes.length === 0) redirect('/onboarding');

  return (
    <StartNextMacrocycle program={program} programName={await programName(program)} maxCount={maxes.length} />
  );
}

/** The program's name, or for a custom program its id when the custom programs can't be read. */
async function programName(program: string): Promise<string> {
  if (!isCustomProgramId(program)) return PROGRAMS.find((p) => p.id === program)?.name ?? program;
  try {
    return (await fetchCustomPrograms()).find((p) => p.id === program)?.name ?? program;
  } catch (err) {
    // fallback-covered-by: apps/web/app/(authed)/macrocycle/page.test.tsx
    console.error('[MacrocyclePage] custom programs fetch failed, naming the program by id', err);
    return program;
  }
}
