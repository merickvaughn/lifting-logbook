import type { FocusArea } from '@lifting-logbook/types';

/** Each area's hue, from the design prototype (docs/mockups/focus-work.html). */
const FOCUS_AREA_HUE: Record<FocusArea, number> = {
  Shoulders: 245,
  Biceps: 150,
  Triceps: 25,
  Back: 300,
  Chest: 200,
  Calves: 70,
  Glutes: 350,
  Core: 115,
};

/** An area's solid bar and dot color (#1053), dark enough for white text in every theme. */
export function focusAreaColor(area: FocusArea): string {
  return `oklch(0.52 0.12 ${FOCUS_AREA_HUE[area]})`;
}
