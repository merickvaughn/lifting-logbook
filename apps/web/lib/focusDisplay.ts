import type { FocusArea, FocusTarget } from '@lifting-logbook/types';
import { isStrengthQuality } from '@lifting-logbook/types/values';
import { focusTargetGroups } from '@lifting-logbook/view-models/focus';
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

// Moved to the view-models package so the mobile app's Focus work screen says the same (#3377).
export { focusAreaKey, focusPeriodName } from '@lifting-logbook/view-models/focus';

// Moved to the view-models package so the mobile app's Settings → Phases says the same (#3166).
export { focusBlockSummary } from '@lifting-logbook/view-models';

/** What a focus block can target, under two headings, leaving out `except`. */
export function focusTargetOptions(except?: FocusTarget, text?: (target: FocusTarget) => string): SelectGroup<FocusTarget>[] {
  return focusTargetGroups(except, text);
}
