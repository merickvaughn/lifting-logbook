import type { KeyboardEvent } from 'react';

/** The keys that move to the previous and next item, per the WAI-ARIA patterns (#2261, #2631). */
const STEPS: Record<'tab' | 'radio', Record<string, 1 | -1>> = {
  // Tabs: https://www.w3.org/WAI/ARIA/apg/patterns/tabs/ (horizontal tab lists).
  tab: { ArrowRight: 1, ArrowLeft: -1 },
  // Radio groups: https://www.w3.org/WAI/ARIA/apg/patterns/radio/
  radio: { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 },
};

/**
 * Arrow-key movement for a tab list or a radio group of buttons, put on the group's container
 * as `onKeyDown`. The arrows move focus to the next or previous `[role=tab]` / `[role=radio]`,
 * wrapping at the ends, and choose it by clicking it; a tab list also takes Home and End. The
 * items themselves keep a roving tabindex: the chosen one `0`, the rest `-1`, so the group is
 * one Tab stop.
 */
export function rovingKeyDown(e: KeyboardEvent<HTMLElement>, role: 'tab' | 'radio') {
  // Modified arrows belong to the browser and assistive tech: Alt+Left is Back, for one.
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(`[role="${role}"]:not(:disabled)`));
  const index = items.findIndex((item) => item === e.target);
  if (index === -1) return;
  const step = STEPS[role][e.key];
  const nextIndex =
    step !== undefined ? (index + step + items.length) % items.length
    : role === 'tab' && e.key === 'Home' ? 0
    : role === 'tab' && e.key === 'End' ? items.length - 1
    : null;
  if (nextIndex === null) return;
  e.preventDefault();
  const next = items[nextIndex];
  if (!next || next === items[index]) return;
  next.focus();
  next.click();
}
