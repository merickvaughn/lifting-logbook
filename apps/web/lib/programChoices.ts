import type { CustomProgramSummaryResponse } from '@lifting-logbook/types';
import { PROGRAMS } from '@lifting-logbook/view-models';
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
 * The dashboard passes no custom programs, and the form adds them once it loads them (#2368); until
 * then an active custom program isn't among the choices.
 */
export function programChoices(
  customPrograms: CustomProgramSummaryResponse[],
  activeProgram: string,
): ProgramChoice[] {
  const choices: ProgramChoice[] = userPrograms(customPrograms, activeProgram).map(({ id, name }) => ({
    id,
    name,
  }));
  for (const p of PROGRAMS) {
    if (p.available && !choices.some((c) => c.id === p.id)) choices.push({ id: p.id, name: p.name });
  }
  return choices;
}

/** `choices` with the lifter's custom programs added where {@link programChoices} lists them. */
export function withCustomPrograms(
  choices: ProgramChoice[],
  customPrograms: CustomProgramSummaryResponse[],
  activeProgram: string,
): ProgramChoice[] {
  const added = customPrograms
    .filter((custom) => !choices.some((c) => c.id === custom.id))
    .map(({ id, name }) => ({ id, name }));
  const all = [...added, ...choices];
  return [...all.filter((c) => c.id === activeProgram), ...all.filter((c) => c.id !== activeProgram)];
}
