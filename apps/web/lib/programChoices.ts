import { PROGRAMS } from '@lifting-logbook/view-models';
import { fetchCustomPrograms } from '@/lib/api';
import { userPrograms } from '@/lib/user-programs';

/** A program the lifter can start a macrocycle on. */
export interface ProgramChoice {
  id: string;
  name: string;
}

/**
 * The programs the next-macrocycle form offers (#2317): the active one first, then the lifter's
 * custom programs, then each available catalog program, as the Programs page offers them.
 *
 * The custom programs are left out when they can't be read: the form still starts the active
 * program or a catalog one, and the Programs page is where a custom program is picked.
 */
export async function loadProgramChoices(activeProgram: string, caller: string): Promise<ProgramChoice[]> {
  let customPrograms: Awaited<ReturnType<typeof fetchCustomPrograms>> = [];
  try {
    customPrograms = await fetchCustomPrograms();
  } catch (err) {
    // fallback-covered-by: apps/web/lib/programChoices.test.ts
    console.error(`[${caller}] custom programs fetch failed, offering catalog programs only`, err);
  }
  const choices: ProgramChoice[] = userPrograms(customPrograms, activeProgram).map(({ id, name }) => ({
    id,
    name,
  }));
  for (const p of PROGRAMS) {
    if (p.available && !choices.some((c) => c.id === p.id)) choices.push({ id: p.id, name: p.name });
  }
  return choices;
}
