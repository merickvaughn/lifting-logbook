import type { ImportKind } from '@lifting-logbook/types';

export const IMPORT_KIND_LABEL: Record<ImportKind, string> = {
  'lift-records': 'Lift History',
  'training-maxes': 'Training Maxes',
  'strength-goals': 'Strength Goals',
  'program-spec': 'Program',
  complexes: 'Complexes',
  groups: 'Supersets and circuits',
  'custom-lifts': 'Custom Lifts',
  'day-groups': 'Day supersets and circuits',
  equipment: 'Equipment',
};

export const ALL_IMPORT_KINDS: ImportKind[] = [
  'lift-records',
  'training-maxes',
  'strength-goals',
  'program-spec',
  'day-groups',
  'complexes',
  'groups',
  'custom-lifts',
  'equipment',
];

/** A program the wizard can import into. */
export type ImportTarget = {
  id: string;
  name: string;
  /** A built-in template rather than a custom program. Its spec can't be written to. */
  isTemplate?: boolean;
};

/**
 * What can be imported into a program. Lift history, training maxes and strength
 * goals are stored per program under any program name, but a template's spec is
 * built in, so the API rejects a program-spec commit to one.
 */
export function kindsForTarget(target: ImportTarget | undefined): ImportKind[] {
  return target?.isTemplate ? ALL_IMPORT_KINDS.filter((kind) => kind !== 'program-spec') : ALL_IMPORT_KINDS;
}

/**
 * Smart Import wizard step constants.
 * Use these instead of bare integers when reading or setting the step state.
 */
export const ImportStep = {
  SOURCE: 0,
  ANALYZING: 1,
  CLASSIFY: 2,
  MAP_COLUMNS: 3,
  REVIEW: 4,
  ASSIGN: 5,
  PREVIEW: 6,
  DONE: 7,
} as const;

export type ImportStepValue = (typeof ImportStep)[keyof typeof ImportStep];

export const IMPORT_STEP_LABELS = [
  'Source',
  'Analyzing',
  'Classify',
  'Map columns',
  'Review',
  'Assign',
  'Preview',
  'Done',
] as const;

/**
 * A step's name in the wizard's header and progress list. Done reads Undone once the commit it
 * reports has been undone, so the header doesn't say the import stands (#2209).
 */
export function importStepLabel(step: ImportStepValue, undone: boolean): string {
  return step === ImportStep.DONE && undone ? 'Undone' : IMPORT_STEP_LABELS[step];
}

/** The steps a run shows: Assign only for a lift-records import with the step on (#1256). */
export function visibleImportSteps(assign: boolean): ImportStepValue[] {
  return Object.values(ImportStep).filter((s) => assign || s !== ImportStep.ASSIGN);
}

/** The step Back goes to: the visible step before, except Classify, which goes back to Source past Analyzing. */
export function previousImportStep(step: ImportStepValue, assign: boolean): ImportStepValue {
  if (step === ImportStep.CLASSIFY) return ImportStep.SOURCE;
  const steps = visibleImportSteps(assign);
  return steps[steps.indexOf(step) - 1] ?? ImportStep.SOURCE;
}

// Sanity check: ensure ImportStep values match IMPORT_STEP_LABELS indices
if (Object.values(ImportStep).some((v) => typeof v === 'number' && v >= IMPORT_STEP_LABELS.length)) {
  throw new Error('ImportStep constant exceeds IMPORT_STEP_LABELS length');
}
