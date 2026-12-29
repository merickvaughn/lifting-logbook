import { roundToDisplay, setStructureProblem, stageName, stageRestText } from '@lifting-logbook/core';
import type { SetStage, SetStyle } from '@lifting-logbook/types';
import { SET_STRUCTURE_LIMITS } from '@lifting-logbook/types/values';
import type { StagePlan } from '../workoutPlan';
import { readReps, readWeight, STAGE_ENTRY_RULES } from './sets';
import type { LoggedSet } from './types';

// A drop set's or rest-pause set's later stages in the logger (#1741). See
// docs/proposals/2026-12-06-grouped-and-staged-sets.md, "Entry". A set's own weight and reps are
// its first stage; these are the stages after it, named "Drop 1" or "Rest-pause 1" as
// `setStructureProblem` names them (`stageName`, #2637). Weights are in the terms the set's weight
// input takes: lbs, and a bodyweight lift's added load.

/**
 * What a drop and a rest-pause are, said beside the stage buttons and read as their description
 * (#2183, #2673): the web logger and the non-cycle page say it in the same words, and the phone its middle (#3107).
 */
const STAGE_KINDS_TEXT =
  'a drop is more reps at a lighter weight, a rest-pause more reps at the same weight after a short rest. A set takes drops or rest-pauses, not both.';
export const STAGE_HINT = `Add a drop or a rest-pause to the set you’re logging: ${STAGE_KINDS_TEXT} For a saved set, use its Edit.`;
/** What the two are, on their own: for a question that already asks which to add, in a set's Edit too. */
export const STAGE_KINDS = `A${STAGE_KINDS_TEXT.slice(1)}`;

/** One stage row of a set's form, as typed. */
export interface StageEntry {
  /** Stable across adding and removing stages, so a form can key its rows and keep focus by it. */
  id: number;
  /**
   * A drop stage's typed weight. Blank on a rest-pause stage, whose weight is always the set's own
   * (`setStructureProblem`), so it is read from the set's weight when the set is logged.
   */
  weight: string;
  reps: string;
  /** A rest-pause stage's rest before it, in seconds: the plan's, or the default. Not typed. */
  restSeconds?: number;
}

/** A set's stage rows and their style; `setStyle` is null while the set has none. */
export interface StageEntries {
  setStyle: SetStyle | null;
  stages: StageEntry[];
}

export const NO_STAGES: StageEntries = { setStyle: null, stages: [] };

let lastStageId = 0;

/** A stage row with a new {@link StageEntry.id}. */
function stageEntry(fields: Omit<StageEntry, 'id'>): StageEntry {
  lastStageId += 1;
  return { id: lastStageId, ...fields };
}

/** A stage's weight as its row takes it: a drop's, or blank for a rest-pause stage, which has the set's. */
function entryWeight(setStyle: SetStyle, weight: number): string {
  return setStyle === 'rest_pause' ? '' : String(weight);
}

function isStageEntry(value: unknown): value is Omit<StageEntry, 'id'> {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.weight === 'string' &&
    typeof v.reps === 'string' &&
    (v.restSeconds === undefined || typeof v.restSeconds === 'number')
  );
}

/**
 * Stage rows saved on the device (#2293), read back with new ids, since the saved ones can be given
 * out again after a reload; `null` for anything else.
 */
export function savedStageEntries(value: unknown): StageEntries | null {
  if (typeof value !== 'object' || value === null) return null;
  const { setStyle, stages } = value as Record<string, unknown>;
  if (setStyle !== null && setStyle !== 'drop' && setStyle !== 'rest_pause') return null;
  if (!Array.isArray(stages) || !stages.every(isStageEntry)) return null;
  return {
    setStyle,
    stages: stages.map(({ weight, reps, restSeconds }) =>
      stageEntry({ weight, reps, ...(restSeconds !== undefined && { restSeconds }) }),
    ),
  };
}

/**
 * The stage rows a set's form opens with: a logged set's stages, else the plan's (`stagePlan`),
 * else none. `toInput` turns a planned stage's total load into the weight the input takes, as the
 * set's own planned weight is (`formatWorkingWeight(...).value`). A planned stage with no reps (as
 * many as possible) opens blank.
 */
export function initialStageEntries(
  loggedRecord: LoggedSet | undefined,
  stagePlan: StagePlan | undefined,
  toInput: (totalLoad: number) => number,
): StageEntries {
  if (loggedRecord) {
    const { setStyle } = loggedRecord;
    if (!setStyle || !loggedRecord.stages?.length) return NO_STAGES;
    return {
      setStyle,
      stages: loggedRecord.stages.map((s) =>
        stageEntry({
          weight: entryWeight(setStyle, s.weight),
          reps: String(s.reps),
          ...(s.restSeconds !== undefined && { restSeconds: s.restSeconds }),
        }),
      ),
    };
  }
  if (!stagePlan) return NO_STAGES;
  const { setStyle } = stagePlan;
  return {
    setStyle,
    stages: stagePlan.stages.map((s) =>
      stageEntry({
        weight: entryWeight(setStyle, toInput(s.weight)),
        reps: s.reps === null ? '' : String(s.reps),
        ...(s.restSeconds !== undefined && { restSeconds: s.restSeconds }),
      }),
    ),
  };
}

/**
 * The stage row **Add a drop** or **Add a rest-pause** adds after `entries`, for a set whose weight
 * input reads `setWeight`. A drop starts one `increment` under the stage before it (the set itself
 * for the first), never below 0; a rest-pause stage has the set's weight and rests
 * `DEFAULT_STAGE_REST_SECONDS`. Reps start blank.
 */
export function addStage(style: SetStyle, entries: readonly StageEntry[], setWeight: string, increment: number): StageEntry {
  if (style === 'rest_pause') {
    return stageEntry({ weight: '', reps: '', restSeconds: SET_STRUCTURE_LIMITS.DEFAULT_STAGE_REST_SECONDS });
  }
  const before = Number(entries[entries.length - 1]?.weight ?? setWeight);
  const weight = before === 0 || isNaN(before) ? '' : String(roundToDisplay(Math.max(0, before - increment)));
  return stageEntry({ weight, reps: '' });
}

/** The input of a stage row a message is about: the stage's index in its set's stages, and which input. */
export interface InvalidStageInput {
  index: number;
  field: 'weight' | 'reps';
}

/**
 * The stages a set's rows log, or the message to show instead. A row with a blank or invalid weight
 * or reps is named by its stage, as a set's own blank reps are refused, and `invalid` says which
 * input it is. A rest-pause stage is at the set's parsed `weight`, whatever its row holds. Then the
 * set is checked as the API checks it (`setStructureProblem`).
 */
export function parseStageEntries(
  entries: StageEntries,
  weight: number,
):
  | { setStyle: SetStyle; stages: SetStage[] }
  | { setStyle: null }
  | { message: string; invalid?: InvalidStageInput } {
  const { setStyle } = entries;
  if (setStyle === null || entries.stages.length === 0) return { setStyle: null };
  const stages: SetStage[] = [];
  for (const [index, entry] of entries.stages.entries()) {
    const n = stageName(setStyle, index).toLowerCase();
    const stageWeight = setStyle === 'rest_pause' ? weight : readWeight(entry.weight, STAGE_ENTRY_RULES);
    if (stageWeight === null) return { message: `Enter a weight for ${n}.`, invalid: { index, field: 'weight' } };
    const reps = readReps(entry.reps, STAGE_ENTRY_RULES);
    if (reps === null) return { message: `Enter reps for ${n}.`, invalid: { index, field: 'reps' } };
    stages.push({
      weight: stageWeight,
      reps,
      ...(setStyle === 'rest_pause' && {
        restSeconds: entry.restSeconds ?? SET_STRUCTURE_LIMITS.DEFAULT_STAGE_REST_SECONDS,
      }),
    });
  }
  const problem = setStructureProblem({ weight, setStyle, stages });
  return problem ? { message: problem.message } : { setStyle, stages };
}

/**
 * A logged set's stages after its own `weight × reps`, as its row shows them:
 * `, then 185 lbs × 6, 135 lbs × 8`, with a rest-pause stage's rest (`185 lbs × 3 after 15 s`).
 * `formatWeight` shows a stage's weight as the row shows the set's. Empty for a set of one stage.
 */
export function stagesSummary(record: Pick<LoggedSet, 'stages'>, formatWeight: (weight: number) => string): string {
  const stages = record.stages ?? [];
  if (stages.length === 0) return '';
  const each = stages.map(
    (s) => `${formatWeight(s.weight)} × ${s.reps}${s.restSeconds === undefined ? '' : ` ${stageRestText(s.restSeconds)}`}`,
  );
  return `, then ${each.join(', ')}`;
}
