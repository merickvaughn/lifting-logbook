/**
 * `@lifting-logbook/view-models/strengthGoals`: Settings → Strength Goals on web and mobile
 * (#3165), moved from the web's `StrengthGoalsForm.tsx`: each lift card's goal as typed, its
 * progress and hints, the cards' names, the goals no card reaches, and the save body with its checks.
 */
import { convertWeight, evaluateStrengthTier, formatWeight, lookupByStoredId, storedIdListing } from '@lifting-logbook/core';
import type { StrengthGoalResponse, UpsertStrengthGoalRequest, WeightUnit } from '@lifting-logbook/types';

/** A lift card's goal as typed: the fields only, without each app's saving and message state. */
export interface GoalDraft {
  goalType: 'absolute' | 'relative';
  target: string;
  unit: 'lbs' | 'kg';
  ratio: string;
}

// The training max is always stored in lbs (see docs/standards/training-max-precision.md);
// `bw` and `target` are user-facing values in whatever unit is currently selected for each.
// Convert the training max into that unit before comparing so progress is correct regardless
// of which unit the user picked for body weight vs. this specific goal.
//
// Passed as a single options object rather than positional args: `tmUnit`, `bwUnit`, and
// `targetUnit` are all `WeightUnit`, so a positional signature would let two units be
// transposed silently — reintroducing exactly the cross-unit class of bug this function fixes.
export interface ProgressArgs {
  tmWeight: number;
  tmUnit: WeightUnit;
  bw: number;
  bwUnit: WeightUnit;
  goalType: 'absolute' | 'relative';
  target: string;
  targetUnit: WeightUnit;
  ratio: string;
}

/** How far the training max is toward the goal, 1 at the goal; null without a usable goal. */
export function computeProgress({
  tmWeight,
  tmUnit,
  bw,
  bwUnit,
  goalType,
  target,
  targetUnit,
  ratio,
}: ProgressArgs): number | null {
  if (goalType === 'relative') {
    const r = parseFloat(ratio);
    if (!isNaN(r) && r > 0 && bw > 0) {
      const tmInBwUnit = convertWeight(tmWeight, tmUnit, bwUnit);
      return evaluateStrengthTier(tmInBwUnit, bw, r).progressRatio;
    }
  } else {
    const t = parseFloat(target);
    if (!isNaN(t) && t > 0) {
      const tmInTargetUnit = convertWeight(tmWeight, tmUnit, targetUnit);
      return tmInTargetUnit / t;
    }
  }
  return null;
}

/** "1.75× BW", or the target weight in the lifter's unit. */
export function goalText(goal: StrengthGoalResponse, preferredUnit: WeightUnit): string {
  if (goal.goalType === 'relative') return goal.ratio !== undefined ? `${goal.ratio}× BW` : '';
  return goal.target !== undefined ? formatWeight(goal.target, goal.unit, preferredUnit) : '';
}

/** A card showing `goal` as stored, or an empty one. */
export function goalDraftOf(goal: StrengthGoalResponse | undefined, preferredUnit: WeightUnit): GoalDraft {
  return {
    goalType: goal?.goalType ?? 'relative',
    target: String(goal?.target ?? ''),
    unit: goal?.unit ?? preferredUnit,
    ratio: String(goal?.ratio ?? ''),
  };
}

/**
 * The goal a card's lift reaches. A goal and its max can spell the lift differently (#1135), so a
 * card finds its goal through this, and saves and deletes under the goal's own name.
 */
export const findGoal = (goals: readonly StrengthGoalResponse[]) => lookupByStoredId(goals.map((g) => [g.lift, g] as const));

/** Whether two goals are stored with the same type, values and unit. */
export const sameGoal = (a: StrengthGoalResponse | undefined, b: StrengthGoalResponse | undefined) =>
  a?.goalType === b?.goalType && a?.target === b?.target && a?.ratio === b?.ratio && a?.unit === b?.unit;

/**
 * Each stored lift's name on its card or in Other goals. A custom lift shows its name; a catalog
 * lift stored by its id ("bench-press") shows its catalog name (#1889), unless another stored
 * spelling already shows that name: each spelling has its own card (#1135), so two cards must not
 * read the same.
 */
export function goalNames(
  maxLifts: readonly string[],
  goalLifts: readonly string[],
  customLifts: readonly { id: string; name: string }[],
): (lift: string) => string {
  const customNames = new Map(customLifts.map((l) => [l.id, l.name]));
  const stored = [...new Set([...maxLifts, ...goalLifts])];
  const listing = storedIdListing(stored);
  const shownAs = (lift: string) => customNames.get(lift) ?? listing(lift);
  const showing = new Map<string, number>();
  for (const lift of stored) showing.set(shownAs(lift), (showing.get(shownAs(lift)) ?? 0) + 1);
  return (lift) => {
    const shown = shownAs(lift);
    return shown !== lift && (showing.get(shown) ?? 0) > 1 ? lift : shown;
  };
}

/**
 * The goals no card reaches: their lift has no max, or the card reads another spelling's goal.
 * They're listed under the cards, so they can still be seen and removed (#1179).
 */
export function uncardedGoals(maxLifts: readonly string[], goals: readonly StrengthGoalResponse[]): StrengthGoalResponse[] {
  const goalFor = findGoal(goals);
  const carded = new Set(maxLifts.map((lift) => goalFor(lift)));
  return goals.filter((g) => !carded.has(g));
}

/** Whether any card's value or unit differs from its stored goal. */
export function goalsUnsaved(
  maxLifts: readonly string[],
  drafts: Readonly<Record<string, GoalDraft>>,
  goals: readonly StrengthGoalResponse[],
): boolean {
  const goalFor = findGoal(goals);
  return maxLifts.some((lift) => {
    const row = drafts[lift];
    if (!row) return false;
    const goal = goalFor(lift);
    const typed = row.goalType === 'relative' ? row.ratio : row.target;
    const kept = goal?.goalType === row.goalType ? (row.goalType === 'relative' ? goal.ratio : goal.target) : undefined;
    if (typed === '') return kept !== undefined;
    // As numbers: "1.50" is saved as 1.5.
    return parseFloat(typed) !== kept || row.unit !== goal?.unit;
  });
}

/**
 * The cards that reach the goal stored under `goalLift`. Two cards can reach one goal (`Bench
 * Press` and `bench-press`), so a save or delete updates both. Otherwise the other card keeps old
 * values, and saving it writes them back.
 */
export function cardsOfGoal(goalLift: string, maxLifts: readonly string[], goals: readonly StrengthGoalResponse[]): string[] {
  const goalFor = findGoal(goals);
  const reaches = lookupByStoredId([[goalLift, goalLift] as const]);
  return maxLifts.filter((lift) => (goalFor(lift)?.lift ?? reaches(lift)) === goalLift);
}

export const RATIO_ERROR = 'Enter a positive ratio (e.g. 1.75)';
export const TARGET_ERROR = 'Enter a positive target weight';

/** The body weight typed for Record new weight, or the message when it isn't a positive number. */
export function bodyWeightToSave(input: string): { weight: number } | { error: string } {
  const weight = parseFloat(input);
  return isNaN(weight) || weight <= 0 ? { error: 'Enter a positive number' } : { weight };
}

/** What Save sends for a card, or the message for a value that isn't a positive number. */
export function goalToSave(draft: GoalDraft): { body: UpsertStrengthGoalRequest } | { error: string } {
  if (draft.goalType === 'relative') {
    const ratio = parseFloat(draft.ratio);
    if (isNaN(ratio) || ratio <= 0) return { error: RATIO_ERROR };
    return { body: { goalType: 'relative', ratio, unit: draft.unit } };
  }
  const target = parseFloat(draft.target);
  if (isNaN(target) || target <= 0) return { error: TARGET_ERROR };
  return { body: { goalType: 'absolute', target, unit: draft.unit } };
}

/** The stored goals once `saved` lands: it replaces the goal stored under its lift, or is added. */
export function withSavedGoal(goals: readonly StrengthGoalResponse[], saved: StrengthGoalResponse): StrengthGoalResponse[] {
  return goals.some((g) => g.lift === saved.lift) ? goals.map((g) => (g.lift === saved.lift ? saved : g)) : [...goals, saved];
}

/**
 * The hint beside a card's field, from the latest body weight: a ratio's target weight in the
 * card's unit, or a target's percent of body weight. Each is null when it doesn't apply.
 */
export function goalHints(
  draft: GoalDraft,
  bodyWeight: { weight: number; unit: WeightUnit } | null,
): { computedTarget: number | null; bwPercent: number | null } {
  const bwInRowUnit = bodyWeight !== null ? convertWeight(bodyWeight.weight, bodyWeight.unit, draft.unit) : null;
  const computedTarget =
    draft.goalType === 'relative' && bwInRowUnit && parseFloat(draft.ratio) > 0
      ? Math.round(bwInRowUnit * parseFloat(draft.ratio))
      : null;
  const bwPercent =
    draft.goalType === 'absolute' && bwInRowUnit && parseFloat(draft.target) > 0
      ? Math.round((parseFloat(draft.target) / bwInRowUnit) * 100)
      : null;
  return { computedTarget, bwPercent };
}

/**
 * What a card shows after its goal is removed, given the goals left: another goal its lift
 * reaches, which is what a reload would show, else empty fields.
 */
export function afterRemoval(remainingGoals: readonly StrengthGoalResponse[]): (lift: string) => Partial<GoalDraft> {
  const remaining = findGoal(remainingGoals);
  return (lift) => {
    const next = remaining(lift);
    return next
      ? {
          goalType: next.goalType,
          target: String(next.target ?? ''),
          unit: next.unit,
          ratio: String(next.ratio ?? ''),
        }
      : { target: '', ratio: '' };
  };
}
