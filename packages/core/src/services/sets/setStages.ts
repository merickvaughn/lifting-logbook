import type { SetStage, SetStyle } from "@lifting-logbook/types";
import { SET_STRUCTURE_LIMITS } from "@lifting-logbook/types/values";

/**
 * The fields of a set its group and stages are checked against (#1738): its own weight is the first
 * stage's, and a complex set can have neither, since a complex is already a group of its own and a
 * complex round is one weight for every lift.
 */
export interface SetStructureFields {
  weight: number;
  complex?: string | null | undefined;
  setGroup?: string | null | undefined;
  setStyle?: SetStyle | null | undefined;
  stages?: readonly SetStage[] | null | undefined;
}

/** What {@link setStructureProblem} found: the field it is in, and why. */
export interface SetStructureProblem {
  field: "setGroup" | "stages";
  message: string;
}

/**
 * Why a set's group and stages don't hold together, or `undefined` when they do (#1738). A complex
 * set is in no superset or circuit. A style needs at least one stage and stages need a style. A
 * drop stage is lighter than the stage before it and has no rest. A rest-pause stage is at the
 * set's own weight. The API refuses a set this returns a problem for, and the lift-record import
 * reports it against the row, in the field the problem names.
 */
export function setStructureProblem(set: SetStructureFields): SetStructureProblem | undefined {
  if (set.complex && set.setGroup) {
    return { field: "setGroup", message: "A complex set can't also be in a superset or circuit: the complex is its group." };
  }
  const inStages = (message: string): SetStructureProblem => ({ field: "stages", message });
  const { setStyle, stages } = set;
  const hasStages = stages !== null && stages !== undefined && stages.length > 0;
  if (!setStyle && !hasStages) return undefined;
  if (!setStyle) return inStages("Stages need a set style: drop or rest-pause.");
  if (!hasStages) return inStages(`A ${styleLabel(setStyle)} set needs at least one stage after its first.`);
  if (set.complex) return inStages("A complex set can't have stages: a complex round is one weight for every lift.");
  if (stages.length > SET_STRUCTURE_LIMITS.MAX_STAGES) {
    return inStages(`A set can have at most ${SET_STRUCTURE_LIMITS.MAX_STAGES} stages after its first.`);
  }
  let previous = set.weight;
  for (const [i, stage] of stages.entries()) {
    const name = stageName(setStyle, i);
    if (setStyle === "drop") {
      if (stage.restSeconds !== undefined) return inStages(`${name} has a rest, and a drop set has none.`);
      if (!(stage.weight < previous)) return inStages(`${name} must be lighter than the weight before it.`);
    } else if (stage.weight !== set.weight) {
      return inStages(`${name} must be at the set's weight, ${set.weight}.`);
    }
    previous = stage.weight;
  }
  return undefined;
}

/**
 * What a lifter reads for the later stage at `index` of a set's `stages`: `Drop 1`, `Drop 2`, or
 * `Rest-pause 1`, numbered from 1 after the set's own weight and reps (#2637). It was "Stage 2",
 * counting the set as stage 1 (#1741), which didn't say the row was a drop.
 */
export function stageName(setStyle: SetStyle, index: number): string {
  return `${setStyle === "drop" ? "Drop" : "Rest-pause"} ${index + 1}`;
}

/** A rest-pause stage's rest before it, as a lifter reads it: `after 15 s` (#1741). */
export function stageRestText(seconds: number): string {
  return `after ${seconds} s`;
}

/** How a style is written for a lifter, and in the lift-record CSV's `Set Style` column. */
export function styleLabel(style: SetStyle): string {
  return style === "rest_pause" ? "rest-pause" : "drop";
}

/** The style a `Set Style` cell names (`drop`, `rest-pause`, `rest_pause`, `rest pause`), any case. */
export function parseSetStyle(cell: string): SetStyle | undefined {
  const key = cell.trim().toLowerCase().replace(/[\s_-]+/g, "-");
  if (key === "drop") return "drop";
  if (key === "rest-pause") return "rest_pause";
  return undefined;
}

/**
 * A set's later stages as the lift-record CSV's `Stages` cell writes them (#1738): `weight x reps`,
 * separated by `; `, with a rest-pause stage's rest as `@<seconds>s`, e.g. `185x3@15s; 185x2@15s`.
 */
export function formatStages(stages: readonly SetStage[]): string {
  return stages
    .map((s) => `${s.weight}x${s.reps}${s.restSeconds === undefined ? "" : `@${s.restSeconds}s`}`)
    .join("; ");
}

// A number as `String(n)` writes it, so every stage `formatStages` writes reads back: `1e-7` and
// `1e+22` included.
const NUMBER = String.raw`\d+(?:\.\d+)?(?:[eE][+-]?\d+)?`;
const STAGE_PATTERN = new RegExp(String.raw`^(${NUMBER})\s*[xX×]\s*(${NUMBER})\s*(?:@\s*(\d+)\s*s)?$`);

/**
 * Inverse of {@link formatStages}: the stages a `Stages` cell lists, or `undefined` when any part of
 * it isn't `weight x reps`, optionally with `@<seconds>s`. Reps and rests are whole numbers from 1.
 */
export function parseStages(cell: string): SetStage[] | undefined {
  const parts = cell.split(";").map((p) => p.trim()).filter((p) => p !== "");
  if (parts.length === 0) return undefined;
  const stages: SetStage[] = [];
  for (const part of parts) {
    const match = STAGE_PATTERN.exec(part);
    if (!match) return undefined;
    const reps = Number(match[2]);
    if (!Number.isInteger(reps) || reps < 1) return undefined;
    const stage: SetStage = { weight: Number(match[1]), reps };
    if (match[3] !== undefined) {
      const rest = Number(match[3]);
      if (rest < 1 || rest > SET_STRUCTURE_LIMITS.MAX_STAGE_REST_SECONDS) return undefined;
      stage.restSeconds = rest;
    }
    stages.push(stage);
  }
  return stages;
}

/** A set's volume, weight × reps, with its later stages' added (#1738). */
export function setVolume(set: { weight: number; reps: number; stages?: readonly SetStage[] | null }): number {
  return set.weight * set.reps + (set.stages ?? []).reduce((sum, s) => sum + s.weight * s.reps, 0);
}
