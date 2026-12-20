import { rangeLabel } from '@lifting-logbook/core';
import type { CreateFocusBlockRequest, FocusArea, FocusTarget } from '@lifting-logbook/types';
import { FOCUS_AREAS, STRENGTH_QUALITIES, isStrengthQuality } from '@lifting-logbook/types/values';
import type { SelectGroup } from '@/components/form/Select';

/** Each area's theme token (globals.css), which each theme tunes to its background. */
const FOCUS_AREA_COLOR: Record<FocusArea, string> = {
  Shoulders: 'var(--color-area-shoulders)',
  Biceps: 'var(--color-area-biceps)',
  Triceps: 'var(--color-area-triceps)',
  Back: 'var(--color-area-back)',
  Chest: 'var(--color-area-chest)',
  Calves: 'var(--color-area-calves)',
  Glutes: 'var(--color-area-glutes)',
  Core: 'var(--color-area-core)',
  Quads: 'var(--color-area-quads)',
  Hamstrings: 'var(--color-area-hamstrings)',
  Forearms: 'var(--color-area-forearms)',
};

/**
 * A focus block's bar and dot color (#1053). Text on it is `--color-text-inverted`. Every strength
 * quality shares one (#2306): the block's name is always beside it, and eight more hues couldn't
 * be told from the areas' eleven.
 */
export function focusAreaColor(area: FocusTarget): string {
  return isStrengthQuality(area) ? 'var(--color-area-quality)' : FOCUS_AREA_COLOR[area];
}

/** The `data-area` value, or `area…` class suffix, a stylesheet colors a focus block by. */
export function focusAreaKey(area: FocusTarget): FocusArea | 'Quality' {
  return isStrengthQuality(area) ? 'Quality' : area;
}

/** What a suggested focus block would be, before it is added: its dates, and the lifts it rotates (#2478). */
export function focusBlockSummary(block: CreateFocusBlockRequest): string {
  return `It runs for a ${block.period === 'quarterly' ? 'quarter' : 'month'}, ${rangeLabel(block)}, and adds one lift to each workout, in turn: ${block.pool.map((entry) => entry.lift).join(', ')}.`;
}

/** What a focus block can target, under two headings, leaving out `except`. */
export function focusTargetOptions(except?: FocusTarget, text?: (target: FocusTarget) => string): SelectGroup<FocusTarget>[] {
  const options = (targets: readonly FocusTarget[]) =>
    targets.filter((target) => target !== except).map((target) => [target, text?.(target) ?? target] as const);
  return [
    { heading: 'Muscle areas', options: options(FOCUS_AREAS) },
    { heading: 'Strength qualities', options: options(STRENGTH_QUALITIES) },
  ];
}
