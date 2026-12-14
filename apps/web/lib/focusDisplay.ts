import type { FocusArea } from '@lifting-logbook/types';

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

/** An area's bar and dot color (#1053). Text on it is `--color-text-inverted`. */
export function focusAreaColor(area: FocusArea): string {
  return FOCUS_AREA_COLOR[area];
}
