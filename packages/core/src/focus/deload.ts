import type { FocusDeload } from '@lifting-logbook/types';
import type { FocusSelectionResult } from './select';

/**
 * A focus lift's sets in a deload week under `reduce`: half, rounded up, never below 1. Wendler
 * cuts Boring But Big's 5×10 to 3×10 in the deload week, and this gives the same 5 → 3 (#2234).
 */
export function deloadSets(sets: number): number {
  return Math.max(1, Math.ceil(sets / 2));
}

/**
 * A block's day selection in a deload week. `none` leaves it alone; `reduce` halves each lift's
 * sets by {@link deloadSets}, noting the count before in `deloadFrom`; `skip` plans no lifts,
 * offers none to pick, and lists each one it would have planned as skipped for the deload. Applied after the overlap
 * response, so an overlap Reduce and a deload Reduce both apply.
 */
export function applyDeload(selection: FocusSelectionResult, deload: FocusDeload): FocusSelectionResult {
  switch (deload) {
    case 'none':
      return selection;
    case 'reduce':
      return {
        ...selection,
        items: selection.items.map((item) =>
          deloadSets(item.sets) < item.sets ? { ...item, sets: deloadSets(item.sets), deloadFrom: item.sets } : item,
        ),
      };
    case 'skip':
      // No pick suggestions either: a lift picked today would only be skipped again.
      return {
        ...selection,
        items: [],
        suggestions: [],
        skipped: [...selection.skipped, ...selection.items.map((item) => ({ lift: item.lift, reason: 'deload' as const, detail: '' }))],
      };
    default: {
      const unknown: never = deload;
      throw new Error(`Unknown focus deload choice: ${String(unknown)}`);
    }
  }
}
