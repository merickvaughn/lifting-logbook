import { roundToDisplay, setStructureProblem } from '@lifting-logbook/core';
import { SET_STRUCTURE_LIMITS, type SetStage, type SetStyle } from '@lifting-logbook/types';
import type { StagePlan } from '../workoutPlan';
import type { LoggedSet } from './types';

// A drop set's or rest-pause set's later stages in the logger (#1741). See
// docs/proposals/2026-12-06-grouped-and-staged-sets.md, "Entry". A set's own weight and reps are
// its first stage; these are the stages after it, numbered from 2 as `setStructureProblem` numbers
// them. Weights are in the terms the set's weight input takes: lbs, and a bodyweight lift's added load.

/** One stage row of a set's form, as typed. */
export interface StageEntry {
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
    if (!loggedRecord.setStyle || !loggedRecord.stages?.length) return NO_STAGES;
    return {
      setStyle: loggedRecord.setStyle,
      stages: loggedRecord.stages.map((s) => ({
        weight: String(s.weight),
        reps: String(s.reps),
        ...(s.restSeconds !== undefined && { restSeconds: s.restSeconds }),
      })),
    };
  }
  if (!stagePlan) return NO_STAGES;
  return {
    setStyle: stagePlan.setStyle,
    stages: stagePlan.stages.map((s) => ({
      weight: String(toInput(s.weight)),
      reps: s.reps === null ? '' : String(s.reps),
      ...(s.restSeconds !== undefined && { restSeconds: s.restSeconds }),
    })),
  };
}

/**
 * The stage row **Add a drop** or **Add a rest-pause** adds after `entries`, for a set whose weight
 * input reads `setWeight`. A drop starts one `increment` under the stage before it (the set itself
 * for the first), never below 0; a rest-pause stage starts at the set's weight and rests
 * `DEFAULT_STAGE_REST_SECONDS`. Reps start blank.
 */
export function addStage(style: SetStyle, entries: readonly StageEntry[], setWeight: string, increment: number): StageEntry {
  if (style === 'rest_pause') {
    return { weight: setWeight, reps: '', restSeconds: SET_STRUCTURE_LIMITS.DEFAULT_STAGE_REST_SECONDS };
  }
  const before = Number(entries[entries.length - 1]?.weight ?? setWeight);
  const weight = before === 0 || isNaN(before) ? '' : String(roundToDisplay(Math.max(0, before - increment)));
  return { weight, reps: '' };
}

/**
 * The stages a set's rows log, or the message to show instead. A row with a blank or invalid weight
 * or reps is named by its stage, as a set's own blank reps are refused. Then the set is checked as
 * the API checks it (`setStructureProblem`), at the set's parsed `weight`.
 */
export function parseStageEntries(
  entries: StageEntries,
  weight: number,
): { setStyle: SetStyle; stages: SetStage[] } | { setStyle: null } | { message: string } {
  const { setStyle } = entries;
  if (setStyle === null || entries.stages.length === 0) return { setStyle: null };
  const stages: SetStage[] = [];
  for (const [i, entry] of entries.stages.entries()) {
    const n = i + 2;
    const stageWeight = Number(entry.weight);
    if (entry.weight.trim() === '' || isNaN(stageWeight) || stageWeight < 0) {
      return { message: `Enter a weight for stage ${n}.` };
    }
    const reps = Number(entry.reps);
    if (entry.reps.trim() === '' || !Number.isInteger(reps) || reps < 1) return { message: `Enter reps for stage ${n}.` };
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
    (s) => `${formatWeight(s.weight)} × ${s.reps}${s.restSeconds === undefined ? '' : ` after ${s.restSeconds} s`}`,
  );
  return `, then ${each.join(', ')}`;
}
