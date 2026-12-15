import { useEffect, useRef, useState } from 'react';
import { occurrenceKey, positionOfLift, type LiftData, type LoggerPosition } from '@lifting-logbook/view-models';
import type { GroupMade } from './groupMade';

/** Where focus goes once the page has it: a group or a lift's position, by a lift, or a complex's card. */
export type FocusTarget = GroupMade['focus'] | { kind: 'lift'; key: string };

/**
 * Which of the logger's positions is shown, and what the last grouping or ungrouping did (#1744):
 * `announce` puts a message on the logger's status line for screen readers and, with a target,
 * shows that target's position, or its complex card, and moves focus to its heading once a reload
 * has it. `container` is the logger's root, which the headings are found in. It opens on
 * `openLift`'s position, if the workout has that lift, else on the first (#2293).
 */
export function useLoggerFocus(
  positions: readonly LoggerPosition[],
  lifts: readonly LiftData[],
  complexes: readonly unknown[],
  openLift?: string,
) {
  const [shownPosition, setPosition] = useState(() => {
    const opened = lifts.find((l) => l.lift === openLift);
    return opened ? Math.max(positionOfLift(positions, lifts, occurrenceKey(opened)), 0) : 0;
  });
  /** The complex the lift navigation last moved to (#1877), by index; null while a position is shown. */
  const [shownComplex, setShownComplex] = useState<number | null>(null);
  // Every move to a position leaves the complex, so the navigation marks one item current.
  const setShownPosition = (at: number) => {
    setShownComplex(null);
    setPosition(at);
  };
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState<FocusTarget | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pending) return;
    if (pending.kind === 'complex') {
      const headings = container.current?.querySelectorAll<HTMLElement>('[id^="complex-"][id$="-heading"]') ?? [];
      const heading = [...headings].find((h) => h.textContent === pending.name);
      if (!heading) return;
      setPending(null);
      heading.focus();
      return;
    }
    const at = positionOfLift(positions, lifts, pending.key, pending.kind);
    if (at === -1) return;
    setPending(null);
    setShownPosition(at);
    setFocusRequest((n) => n + 1);
  }, [positions, pending, lifts, complexes]);
  useEffect(() => {
    if (focusRequest === 0) return;
    container.current?.querySelector<HTMLElement>('[data-position-heading]')?.focus();
  }, [focusRequest]);

  return {
    container,
    shownPosition,
    setShownPosition,
    shownComplex,
    setShownComplex,
    status,
    announce(message: string, target?: FocusTarget) {
      setStatus(message);
      if (target) setPending(target);
    },
  };
}
