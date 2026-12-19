import type { FocusBlock, FocusBudget, FocusDayState, FocusDeload, FocusTimer } from '@lifting-logbook/types';
import { blockStatus } from './dates';
import { applyDeload } from './deload';
import { selectForDay, type FocusMuscleResolver, type FocusSelectionResult } from './select';

/** Seconds to run `sets` sets on a block's timer: prep and set each time, rest between. */
export function focusDurationSec(sets: number, timer: FocusTimer): number {
  return sets * (timer.prep + timer.set) + Math.max(0, sets - 1) * timer.rest;
}

/** A lift's share of focus time: its sets plus one rest to move on to the next lift. */
export function focusLiftCostSec(sets: number, timer: FocusTimer): number {
  return focusDurationSec(sets, timer) + timer.rest;
}

/** `B` is the caller's block type, so a block passed in comes back with its own fields. */
export interface FocusGroup<B extends FocusBlock = FocusBlock> {
  block: B;
  /** Today's selection, with trimmed lifts removed from `items`. */
  selection: FocusSelectionResult;
  /** Lifts the user trimmed for today. */
  trimmed: string[];
  /** The block's deload choice when the day is in a deload week; null in any other week. */
  deload: FocusDeload | null;
}

/** What trimming the lowest-priority lift would bring the day to. */
export interface FocusTrimSuggestion {
  blockId: string;
  lift: string;
  sets: number;
  seconds: number;
}

export interface FocusDayPlan<B extends FocusBlock = FocusBlock> {
  groups: FocusGroup<B>[];
  sets: number;
  seconds: number;
  /** Over the daily guide on sets or minutes. Advisory only. */
  over: boolean;
  suggestion: FocusTrimSuggestion | null;
}

export interface PlanFocusDayInput<B extends FocusBlock = FocusBlock> {
  blocks: readonly B[];
  plannedLifts: readonly string[];
  /** Passed to {@link selectForDay} for rotation. */
  rotationIndex: number;
  /** The workouts in this workout's program week, for rotation; 0 when it isn't in one. */
  workoutsPerWeek: number;
  dayState?: Pick<FocusDayState, 'modes' | 'picks' | 'trims'>;
  budget: FocusBudget;
  /** The user's calendar day, as an ISO date. */
  today: string;
  resolveMuscles: FocusMuscleResolver;
  /**
   * True when the workout is in a deload week, so each block's deload choice applies. Required,
   * so a new caller decides it rather than ignoring every block's choice.
   */
  deloadWeek: boolean;
}

/**
 * Focus work for one workout: every block active on `today`, highest priority first, each
 * with its selection, its deload choice in a deload week, and the day's trims applied. When
 * the totals are over the guide, the suggestion is the last lift of the lowest-priority block
 * that still has lifts.
 */
export function planFocusDay<B extends FocusBlock>(input: PlanFocusDayInput<B>): FocusDayPlan<B> {
  const { blocks, plannedLifts, rotationIndex, workoutsPerWeek, dayState, budget, today, resolveMuscles, deloadWeek } = input;
  const groups: FocusGroup<B>[] = blocks
    .filter((block) => blockStatus(block, today) === 'active')
    .sort((a, b) => a.priority - b.priority)
    .map((block) => {
      const selected = selectForDay(block, plannedLifts, rotationIndex, dayState, resolveMuscles, workoutsPerWeek);
      const selection = deloadWeek ? applyDeload(selected, block.deload) : selected;
      const trims = dayState && Object.prototype.hasOwnProperty.call(dayState.trims, block.id)
        ? dayState.trims[block.id] ?? []
        : [];
      return {
        block,
        selection: { ...selection, items: selection.items.filter((item) => !trims.includes(item.lift)) },
        trimmed: selection.items.filter((item) => trims.includes(item.lift)).map((item) => item.lift),
        deload: deloadWeek ? block.deload : null,
      };
    });

  let sets = 0;
  let seconds = 0;
  for (const group of groups) {
    for (const item of group.selection.items) {
      sets += item.sets;
      seconds += focusLiftCostSec(item.sets, group.block.timer);
    }
  }

  const over = sets > budget.sets || seconds / 60 > budget.minutes;
  let suggestion: FocusTrimSuggestion | null = null;
  if (over) {
    for (const { block, selection } of [...groups].reverse()) {
      const last = selection.items[selection.items.length - 1];
      if (last) {
        suggestion = {
          blockId: block.id,
          lift: last.lift,
          sets: sets - last.sets,
          seconds: seconds - focusLiftCostSec(last.sets, block.timer),
        };
        break;
      }
    }
  }

  return { groups, sets, seconds, over, suggestion };
}
