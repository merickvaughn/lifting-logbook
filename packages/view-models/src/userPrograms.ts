import type { CustomProgramSummaryResponse } from '@lifting-logbook/types';
import { PROGRAMS } from './programs';

// Moved from apps/web/lib/user-programs.ts so the mobile History tab offers the same programs (#3148).

export type UserProgram = {
  id: string;
  name: string;
  /** A built-in template rather than a custom program. Its spec can't be written to. */
  isTemplate?: boolean;
  /** The active program, so a picker can say so (#3373). */
  isActive?: boolean;
};

/** The active program's name in a program picker, the same in History and the import wizard (#3373). */
export function activeProgramLabel(name: string): string {
  return `${name} (active)`;
}

// Custom programs are addressed by UUID and built-in templates by slug, as on the API.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCustomProgramId(id: string): boolean {
  return UUID_PATTERN.test(id);
}

/**
 * The user's custom programs, plus the template they're on if they're on one, with the
 * active program first: what the importer can write to (#1115) and History can show (#1300).
 * With `recorded`, the programs holding their history, it adds each template among them too, so a
 * template they imported into but can't pick on the Programs page can still be viewed (#1454).
 *
 * The template's name falls back to its slug because the catalog doesn't list every
 * slug the API serves ('5-3-1' is a preset, while the catalog's entry is '531').
 *
 * A recorded UUID that isn't among `customPrograms` is a custom program that was deleted: deleting
 * one leaves its sets stored under its id, so it's listed under a name that says so (#1465). A
 * caller that couldn't read the custom programs passes `null`: every recorded custom id would look
 * deleted, so they're left out (#3233 moved this rule here from its three callers).
 */
export function userPrograms(
  customPrograms: CustomProgramSummaryResponse[] | null,
  activeProgram: string | null,
  allRecorded: readonly string[] = [],
): UserProgram[] {
  const recorded = customPrograms === null ? allRecorded.filter((id) => !isCustomProgramId(id)) : allRecorded;
  const programs: UserProgram[] = [...(customPrograms ?? [])];
  const templates = new Set([activeProgram ?? '', ...recorded]);
  const customIds = new Set(programs.map((p) => p.id));
  for (const id of templates) {
    if (!id || customIds.has(id)) continue;
    if (isCustomProgramId(id)) {
      if (recorded.includes(id)) programs.push({ id, name: `Deleted program (${id.slice(0, 8)})` });
      continue;
    }
    const name = PROGRAMS.find((p) => p.id === id)?.name ?? id;
    programs.push({ id, name, isTemplate: true });
  }
  return programs
    .map((p) => (p.id === activeProgram ? { ...p, isActive: true } : p))
    .sort((a, b) => Number(b.id === activeProgram) - Number(a.id === activeProgram));
}

/** A program the lifter can start a macrocycle on. */
export interface ProgramChoice {
  id: string;
  name: string;
}

/**
 * The programs the next-macrocycle form offers (#2317): the active one first, then the lifter's
 * custom programs, then each available catalog program, as the Programs page offers them. Moved
 * from the web's `lib/programChoices.ts` so the phone offers the same (#3450).
 *
 * The dashboard passes no custom programs, and the form lists them once it loads them (#2368); until
 * then an active custom program isn't among the choices.
 */
export function programChoices(customPrograms: CustomProgramSummaryResponse[], activeProgram: string): ProgramChoice[] {
  const choices: ProgramChoice[] = userPrograms(customPrograms, activeProgram).map(({ id, name }) => ({ id, name }));
  for (const p of PROGRAMS) {
    if (p.available && !choices.some((c) => c.id === p.id)) choices.push({ id: p.id, name: p.name });
  }
  return choices;
}
