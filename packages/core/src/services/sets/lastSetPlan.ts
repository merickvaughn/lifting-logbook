import {
  SET_STRUCTURE_LIMITS,
  type LastSetPlan,
  type PlannedStage,
  type SetStage,
  type SetStyle,
  type StageRule,
} from "@lifting-logbook/types";
import { MROUND } from "../../constants/config";
import { parseSetStyle, styleLabel } from "./setStages";

// A program row's plan for its last working set (#1740): a drop or rest-pause set. See
// docs/proposals/2026-12-06-grouped-and-staged-sets.md, "Planned in a program on the row's last
// working set".

/** The program CSV's columns for a row's last-set plan, by the plan field each carries. */
export const LAST_SET_HEADERS = {
  style: "Last Set",
  stages: "Stages",
  reps: "Stage Reps",
  dropPct: "Drop %",
  restSeconds: "Stage Rest",
  rule: "Stage Rule",
} as const satisfies Record<keyof LastSetPlan, string>;

/** A plan field, as a problem names it. */
export type LastSetField = keyof LastSetPlan;

/** The plan's fields in the CSV's column order. */
export const LAST_SET_FIELDS: readonly LastSetField[] = ["style", "stages", "reps", "dropPct", "restSeconds", "rule"];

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
 * keep it there, it is one increment lighter. No stage goes below 0. A rest-pause stage keeps the
 * set's weight and carries the plan's rest. Each aims for the plan's `reps`, null for as many as
 * possible.
 */
export function plannedStages(plan: LastSetPlan, weight: number, increment: number): PlannedStage[] {
  const stages: PlannedStage[] = [];
  let previous = weight;
  for (let i = 0; i < plan.stages; i++) {
    if (plan.style === "rest_pause") {
      stages.push({ weight, reps: plan.reps, ...(plan.restSeconds !== undefined && { restSeconds: plan.restSeconds }) });
      continue;
    }
    const cut = MROUND(previous * (1 - (plan.dropPct ?? 0) / 100), increment);
    const lighter = cut < previous ? cut : previous - increment;
    previous = Math.max(0, lighter);
    stages.push({ weight: previous, reps: plan.reps });
  }
  return stages;
}

/**
 * Whether a logged set did its plan's stages (#1740), as rule `all` reads its row's last working
 * set: it was logged in the plan's style, with at least the plan's number of stages, and each of the
 * first `stages` stages reached the plan's reps (any reps when the plan leaves them blank). A set
 * logged with no stages hasn't. Later stages past the plan's count are extra and don't matter.
 */
export function stagesMeetPlan(
  set: { setStyle?: SetStyle | null | undefined; stages?: readonly SetStage[] | null | undefined },
  plan: LastSetPlan,
): boolean {
  if (set.setStyle !== plan.style) return false;
  const done = set.stages ?? [];
  if (done.length < plan.stages) return false;
  const target = plan.reps;
  return target === null || done.slice(0, plan.stages).every((s) => s.reps >= target);
}
