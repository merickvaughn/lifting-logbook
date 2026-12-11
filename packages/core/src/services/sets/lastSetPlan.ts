import type {
  LastSetPlan,
  PlannedStage,
  SetStage,
  SetStyle,
  StageRule,
} from "@lifting-logbook/types";
import {
  SET_STRUCTURE_LIMITS,
} from "@lifting-logbook/types/values";
import { MROUND } from "../../constants/config";
import { LAST_SET_FIELDS, LAST_SET_HEADERS, type LastSetField } from "../../constants/schema";
import { roundToDisplay } from "../../utils/weightUnit";
import { offeredAddedLoad } from "../bodyWeight";
import { complexIdOf } from "../maxes/complexMax";
import { parseSetStyle, styleLabel } from "./setStages";

// A program row's plan for its last working set (#1740): a drop or rest-pause set. See
// docs/proposals/2026-12-06-grouped-and-staged-sets.md, "Planned in a program on the row's last
// working set". The CSV's six headers and their keys are in constants/schema.ts.

/** Why a plan doesn't hold together: the field, and a message naming it as the CSV and editor do. */
export interface LastSetPlanProblem {
  field: LastSetField;
  message: string;
}

const STYLE_MESSAGE = `${LAST_SET_HEADERS.style} must be drop or rest-pause.`;
const RULE_MESSAGE = `${LAST_SET_HEADERS.rule} must be first or all.`;

const isWhole = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const unset = (v: unknown): boolean => v === undefined || v === null;

/**
 * The plan `value` holds, built afresh from its known fields, or why it isn't one (#1740). The one
 * check of a plan, which the program CSV, the custom-program API, the program editor and a stored
 * row's read all go through:
 *
 * - `style` is `drop` or `rest_pause`, and `rule` is `first` or `all`.
 * - `stages` is a whole number from 1 to `MAX_STAGES`; `reps` is null or a whole number from 1.
 * - A drop plan has a whole `dropPct` from 1 to `MAX_DROP_PCT` and no `restSeconds`; a rest-pause
 *   plan has a whole `restSeconds` from 1 to `MAX_STAGE_REST_SECONDS` and no `dropPct`. Null reads
 *   as left out for the field a style doesn't have.
 */
export function checkLastSetPlan(value: unknown): { plan: LastSetPlan } | { problem: LastSetPlanProblem } {
  const problem = (field: LastSetField, message: string) => ({ problem: { field, message } });
  if (typeof value !== "object" || value === null || Array.isArray(value)) return problem("style", STYLE_MESSAGE);
  const style = "style" in value ? value.style : undefined;
  const stages = "stages" in value ? value.stages : undefined;
  const reps = "reps" in value ? value.reps : undefined;
  const dropPct = "dropPct" in value ? value.dropPct : undefined;
  const restSeconds = "restSeconds" in value ? value.restSeconds : undefined;
  const rule = "rule" in value ? value.rule : undefined;

  if (style !== "drop" && style !== "rest_pause") return problem("style", STYLE_MESSAGE);
  if (!isWhole(stages, 1, SET_STRUCTURE_LIMITS.MAX_STAGES)) {
    return problem("stages", `${LAST_SET_HEADERS.stages} must be a whole number from 1 to ${SET_STRUCTURE_LIMITS.MAX_STAGES}.`);
  }
  if (!unset(reps) && !isWhole(reps, 1, Infinity)) {
    return problem("reps", `${LAST_SET_HEADERS.reps} must be a whole number from 1, or blank for as many as possible.`);
  }
  if (style === "drop") {
    if (!isWhole(dropPct, 1, SET_STRUCTURE_LIMITS.MAX_DROP_PCT)) {
      return problem(
        "dropPct",
        `A drop set needs a ${LAST_SET_HEADERS.dropPct}, a whole number from 1 to ${SET_STRUCTURE_LIMITS.MAX_DROP_PCT}.`,
      );
    }
    if (!unset(restSeconds)) {
      return problem("restSeconds", `A drop set has no ${LAST_SET_HEADERS.restSeconds}: its drops follow with no rest.`);
    }
  } else {
    if (!unset(dropPct)) {
      return problem("dropPct", `A rest-pause set has no ${LAST_SET_HEADERS.dropPct}: its stages keep the set's weight.`);
    }
    if (!isWhole(restSeconds, 1, SET_STRUCTURE_LIMITS.MAX_STAGE_REST_SECONDS)) {
      return problem(
        "restSeconds",
        `A rest-pause set needs a ${LAST_SET_HEADERS.restSeconds}, a whole number of seconds from 1 to ${SET_STRUCTURE_LIMITS.MAX_STAGE_REST_SECONDS}.`,
      );
    }
  }
  if (rule !== "first" && rule !== "all") return problem("rule", RULE_MESSAGE);
  return {
    plan: {
      style,
      stages,
      reps: isWhole(reps, 1, Infinity) ? reps : null,
      ...(isWhole(dropPct, 1, SET_STRUCTURE_LIMITS.MAX_DROP_PCT) && { dropPct }),
      ...(isWhole(restSeconds, 1, SET_STRUCTURE_LIMITS.MAX_STAGE_REST_SECONDS) && { restSeconds }),
      rule,
    },
  };
}

/** {@link checkLastSetPlan}'s problem with `value`, or `undefined` when it is a plan. */
export function lastSetPlanProblem(value: unknown): LastSetPlanProblem | undefined {
  const checked = checkLastSetPlan(value);
  return "problem" in checked ? checked.problem : undefined;
}

/** Why a complex row can't carry a last-set plan (#1740), as `setStructureProblem` refuses a complex set's stages. */
export const COMPLEX_LAST_SET_MESSAGE = "A complex can't plan a last set: a complex round is one weight for every lift, with no stages.";

/**
 * Why the row planning `lift` can't carry `plan` (#1740), or `undefined` when it can: no plan
 * (null or undefined) always can; a complex row (`complex:<id>`) never has one; otherwise the plan's
 * own problem ({@link lastSetPlanProblem}). The program CSV, the custom-program API and the editor
 * check a row with it.
 */
export function lastSetRowProblem(lift: string, plan: unknown): LastSetPlanProblem | undefined {
  if (plan === null || plan === undefined) return undefined;
  if (complexIdOf(lift) !== undefined) return { field: "style", message: COMPLEX_LAST_SET_MESSAGE };
  return lastSetPlanProblem(plan);
}

/** A stored plan read back (#1740): the plan `value` holds, or null for none, or anything that isn't one. */
export function readLastSetPlan(value: unknown): LastSetPlan | null {
  const checked = checkLastSetPlan(value);
  return "plan" in checked ? checked.plan : null;
}

/** A plan as the program CSV and the editor hold it, with the fields they may leave blank unset. */
export interface LastSetPlanDraft {
  style?: SetStyle | null;
  stages?: number | null;
  reps?: number | null;
  dropPct?: number | null;
  restSeconds?: number | null;
  rule?: StageRule | string | null;
}

/**
 * A draft completed with the defaults a blank field takes, then checked (#1740): no `rule` is
 * `first`, and a rest-pause plan with no `restSeconds` rests `DEFAULT_STAGE_REST_SECONDS`. The
 * program CSV and the editor complete their plans with it; the API takes only a whole plan.
 */
export function completeLastSetPlan(draft: LastSetPlanDraft): { plan: LastSetPlan } | { problem: LastSetPlanProblem } {
  return checkLastSetPlan({
    ...draft,
    rule: draft.rule ?? "first",
    restSeconds:
      draft.restSeconds ?? (draft.style === "rest_pause" ? SET_STRUCTURE_LIMITS.DEFAULT_STAGE_REST_SECONDS : undefined),
  });
}

/** The program CSV's six last-set cells of one row, by plan field. */
export type LastSetCells = Record<LastSetField, string>;

/**
 * A number cell: blank is null, and text that isn't a number is NaN, for the check to name. `Drop %`
 * may end in `%` (`20%`) and `Stage Rest` in `s` (`15s`), as a sheet might write them.
 */
function numberCell(cell: string, suffix?: "%" | "s"): number | null {
  const raw = cell.trim();
  if (raw === "") return null;
  return Number(suffix && raw.toLowerCase().endsWith(suffix) ? raw.slice(0, -1).trim() : raw);
}

/**
 * A row's last-set cells read as a plan, or null for none (#1740). Every cell blank is no plan.
 * A blank `Last Set` with any other cell filled is refused, as is a `Last Set` that names no style
 * (`parseSetStyle` reads it); otherwise the cells are completed and checked as a draft
 * ({@link completeLastSetPlan}).
 */
export function readLastSetCells(cells: LastSetCells): { plan: LastSetPlan | null } | { problem: LastSetPlanProblem } {
  const styleCell = cells.style.trim();
  if (styleCell === "") {
    const filled = LAST_SET_FIELDS.filter((f) => f !== "style" && cells[f].trim() !== "");
    if (filled.length === 0) return { plan: null };
    return {
      problem: {
        field: "style",
        message: `${LAST_SET_HEADERS.style} is blank, so ${filled.map((f) => LAST_SET_HEADERS[f]).join(", ")} must be blank too.`,
      },
    };
  }
  const style = parseSetStyle(styleCell);
  if (!style) return { problem: { field: "style", message: `${STYLE_MESSAGE.slice(0, -1)}, or blank for none.` } };
  const ruleCell = cells.rule.trim().toLowerCase();
  return completeLastSetPlan({
    style,
    stages: numberCell(cells.stages),
    reps: numberCell(cells.reps),
    dropPct: numberCell(cells.dropPct, "%"),
    restSeconds: numberCell(cells.restSeconds, "s"),
    rule: ruleCell === "" ? null : ruleCell,
  });
}

/** A plan as the program CSV writes it, the inverse of {@link readLastSetCells}; every cell blank for none. */
export function lastSetCells(plan: LastSetPlan | null | undefined): LastSetCells {
  if (!plan) return { style: "", stages: "", reps: "", dropPct: "", restSeconds: "", rule: "" };
  return {
    style: styleLabel(plan.style),
    stages: String(plan.stages),
    reps: plan.reps === null ? "" : String(plan.reps),
    dropPct: plan.dropPct === undefined ? "" : String(plan.dropPct),
    restSeconds: plan.restSeconds === undefined ? "" : String(plan.restSeconds),
    rule: plan.rule,
  };
}

/**
 * The stages a plan gives a set planned at `weight` (#1740). A drop stage is the stage before it cut
 * by `dropPct`, rounded to the row's `increment` as any planned weight is (`MROUND`,
 * docs/standards/training-max-precision.md), and never at or above that stage: when rounding would
 * keep it there, it is one increment lighter. No stage goes below 0, and the plan stops at the
 * first drop that can't be lighter than the stage before it, so a drop plan can give fewer stages
 * than `plan.stages`, or none for a set at 0: a drop no lighter is one the API refuses
 * (`setStructureProblem`). A rest-pause stage keeps the set's weight and carries the plan's rest.
 * Each aims for the plan's `reps`, null for as many as possible.
 *
 * For a bodyweight lift, `weight` is the total load (#1608) and `bodyWeight` the lifter's that day:
 * a drop cuts the added load and the body weight stays, so each stage is the body weight plus the
 * added load before it cut and rounded as above, and the plan stops at the body weight alone.
 */
export function plannedStages(plan: LastSetPlan, weight: number, increment: number, bodyWeight?: number): PlannedStage[] {
  const stages: PlannedStage[] = [];
  // The load a drop cuts: the whole weight, or a bodyweight lift's added load.
  let previous = bodyWeight === undefined ? weight : offeredAddedLoad(weight, bodyWeight);
  for (let i = 0; i < plan.stages; i++) {
    if (plan.style === "rest_pause") {
      stages.push({ weight, reps: plan.reps, ...(plan.restSeconds !== undefined && { restSeconds: plan.restSeconds }) });
      continue;
    }
    const cut = MROUND(previous * (1 - (plan.dropPct ?? 0) / 100), increment);
    const lighter = Math.max(0, cut < previous ? cut : previous - increment);
    if (!(lighter < previous)) break;
    previous = lighter;
    stages.push({ weight: bodyWeight === undefined ? previous : roundToDisplay(bodyWeight + previous), reps: plan.reps });
  }
  return stages;
}

/**
 * Whether a logged set did its plan's stages (#1740), as rule `all` reads its row's last working
 * set: it was logged in the plan's style, with at least the stages the plan requires of it, and
 * each of those reached the plan's reps (any reps when the plan leaves them blank). Later stages
 * past them are extra and don't matter.
 *
 * A rest-pause plan requires all its `stages`. A drop plan requires as many as {@link plannedStages}
 * plans for the weight the set was planned at, with the row's `increment`: the plan stops at the
 * first drop that can't be lighter, so a set planned near 0 (or a bodyweight set planned at no
 * added load) is required fewer, or none, and a set that requires none meets the plan with none,
 * whatever its style. The weight is the set's `plannedWeight`, in the terms the set was logged in
 * (the added load for a bodyweight lift, #1609), so what a set was logged at can't lower what it
 * owes: a set planned at 200 and logged at 0 still owes every planned drop. A record with no
 * `plannedWeight` (a set logged before #1609, a held set, or an import) is read at its own
 * `weight` instead, so a lighter set there is required fewer drops; an imported bodyweight set
 * stored in total load is read from its total.
 */
export function stagesMeetPlan(
  set: {
    weight: number;
    plannedWeight?: number | undefined;
    setStyle?: SetStyle | null | undefined;
    stages?: readonly SetStage[] | null | undefined;
  },
  plan: LastSetPlan,
  increment: number,
): boolean {
  // plannedStages never plans more than the plan's `stages`.
  const required =
    plan.style === "drop" ? plannedStages(plan, set.plannedWeight ?? set.weight, increment).length : plan.stages;
  if (required === 0) return true;
  if (set.setStyle !== plan.style) return false;
  const done = set.stages ?? [];
  if (done.length < required) return false;
  const target = plan.reps;
  return target === null || done.slice(0, required).every((s) => s.reps >= target);
}

/**
 * A logged set as a stage rule reads it: its set number, its weight and the weight it was planned
 * at, and its style and later stages if staged.
 */
export interface StagedSetRecord {
  setNum: number;
  weight: number;
  plannedWeight?: number | undefined;
  setStyle?: SetStyle | null | undefined;
  stages?: readonly SetStage[] | null | undefined;
}

/**
 * Whether a session's logged sets meet a row's last-set plan (#1740). The one stage test
 * `updateMaxes` and Finish workout's reset both apply, on top of reading the sets' reps against the
 * target as each does. With no plan, or the stage rule `first`, it is met: only a set's own reps
 * count. Under `all`, the row's last working set is the set numbered `lastSetNum`, the row's `sets`
 * (which is also the highest set number its plan has). That set must have been logged, and every
 * set logged under that number must have done the plan's stages ({@link stagesMeetPlan}), whatever
 * its weight. A last set that wasn't logged fails, as does an unknown `lastSetNum`. `increment` is
 * the row's own (`spec.increment`), which its planned drops round to, not the progression's.
 */
export function sessionMeetsLastSetPlan(
  sets: readonly StagedSetRecord[],
  plan: LastSetPlan | null | undefined,
  lastSetNum: number | undefined,
  increment: number,
): boolean {
  if (!plan || plan.rule !== "all") return true;
  const last = sets.filter((s) => s.setNum === lastSetNum);
  return last.length > 0 && last.every((s) => stagesMeetPlan(s, plan, increment));
}
