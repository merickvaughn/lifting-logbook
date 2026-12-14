import { redirect } from 'next/navigation';
import { fetchCustomPrograms, fetchMacrocycleDashboard, fetchTrainingMaxes } from '@/lib/api';
import { getActiveProgram, getUserSettings } from '@/lib/active-program';
import { getPreferredUnit } from '@/lib/preferences';
import { loadProgramChoices } from '@/lib/programChoices';
import { isCustomProgramId, userPrograms } from '@/lib/user-programs';
import StartNextMacrocycle from './StartNextMacrocycle';

export default async function MacrocyclePage() {
  const program = await getActiveProgram();

  // No current macrocycle is a 404, which comes back as null. Any other failure throws to the
  // error page: sending the lifter to onboarding on a failed read could write new training maxes
  // over the stored ones (#1550).
  const dashboard = await fetchMacrocycleDashboard(program);
  if (dashboard) redirect(`/macrocycle/${dashboard.macrocycleNum}`);

  // getActiveProgram falls back to a default program when the settings read fails. The start form
  // would then start a macrocycle on a program the lifter isn't on, so a failed read throws here.
  // The read is request-cached, so this is the same result getActiveProgram saw.
  const settings = await getUserSettings();

  // A lifter with training maxes starts the next macrocycle from them (#1550). Onboarding is for
  // one with none.
  const [maxes, programName, programs, unit] = await Promise.all([
    fetchTrainingMaxes(program),
    nameOf(program),
    loadProgramChoices(program, 'MacrocyclePage'),
    getPreferredUnit(),
  ]);
  if (maxes.length === 0) redirect('/onboarding');

  return (
    <StartNextMacrocycle
      program={program}
      programName={programName}
      maxCount={maxes.length}
      programs={programs}
      schedule={settings.workoutSchedule}
      unit={unit}
    />
  );
}

/** The program's name, or for a custom program its id when the custom programs can't be read. */
async function nameOf(program: string): Promise<string> {
  let customPrograms: Awaited<ReturnType<typeof fetchCustomPrograms>> = [];
  if (isCustomProgramId(program)) {
    try {
      customPrograms = await fetchCustomPrograms();
    } catch (err) {
      // fallback-covered-by: apps/web/app/(authed)/macrocycle/page.test.tsx
      console.error('[MacrocyclePage] custom programs fetch failed, naming the program by id', err);
    }
  }
  return userPrograms(customPrograms, program).find((p) => p.id === program)?.name ?? program;
}
