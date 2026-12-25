import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { occurrenceKey, positionOfLift, type LiftData, type LoggerPosition } from '@lifting-logbook/view-models';
import type { GroupMade } from './groupMade';

/**
 * Where focus goes once the page has it: a group or a lift's position, by a lift, or a complex's
 * card; or, for a lift removed for today (#2669), the position shown once the page no longer has it.
 */
export type FocusTarget = GroupMade['focus'] | { kind: 'lift'; key: string } | { kind: 'removed'; key: string };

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
  /** The page is reloading with a change to the day's lifts (`useDayLiftChanges`). */
  refreshing = false,
) {
  const [shownPosition, setPosition] = useState(() => {
    // The address's `?lift=` first (#3013): Back can bring the page back with the server render
    // cached for the address it was opened at, before a move rewrote it. On a document load the two
    // agree, so the server's render and the browser's match. A repeated `lift` is ignored, as the
    // server ignores it.
    const inAddress = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).getAll('lift') : [];
    const wanted = inAddress.length === 1 ? inAddress[0] : openLift;
    const opened = lifts.find((l) => l.lift === wanted);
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
  // Whether the reload after a removal has been seen running, so its end can be told apart from
  // a render before it starts.
  const sawRefresh = useRef(false);
  // A move to another position keeps its lift in the address as `?lift=`, which the page opens on,
  // so a reload, or Back from another page, opens where the lifter was (#3013). It replaces the
  // address rather than adding a history entry; until the lifter moves, the address is left alone.
  // It follows the lift, not the position's number, so the next lift sliding into a removed one's
  // place is written too.
  //
  // Next's own history state is kept, so its router never takes `?lift=` in: with it in, the
  // refresh after a logged set asked for a page whose key carries the parameter, and Next treated
  // it as a new page, remounting the logger and scrolling to the top. That refresh writes the
  // router's address back, without `?lift=`; this runs after every render, the refresh's included,
  // and puts it back.
  const liftAt = (at: number) => {
    const p = positions[at];
    return (p?.kind === 'group' ? p.group.members[0] : p && lifts[p.index])?.lift;
  };
  const openedOn = useRef<string | undefined>(undefined);
  if (openedOn.current === undefined) openedOn.current = liftAt(shownPosition) ?? '';
  const moved = useRef(false);
  useEffect(() => {
    const lift = liftAt(shownPosition);
    if (!lift) return;
    if (!moved.current && lift === openedOn.current) return;
    moved.current = true;
    const url = new URL(window.location.href);
    const inAddress = url.searchParams.getAll('lift');
    if (inAddress.length === 1 && inAddress[0] === lift) return;
    url.searchParams.set('lift', lift);
    window.history.replaceState(window.history.state, '', url);
  });
  // Back and Forward, and a restore from the browser's page cache, hand Next's router the whole
  // address, `?lift=` included, with the page it rendered for the address before the move; the
  // next refresh would then fetch a page with another key and remount the logger. So when the
  // address's lift isn't the one the page was rendered for (`openLift`), the router is given the
  // address it rendered: `null` state makes it take the call in, restoring from the page it holds,
  // with no request. The render asked for alongside commits with Next's, so the effect above,
  // which runs after Next writes its address, puts the lift back. After a page-cache restore it
  // waits a task, so Next's own `pageshow` handler has run first.
  const [, setResynced] = useState(0);
  useEffect(() => {
    const resync = () => {
      const url = new URL(window.location.href);
      const inAddress = url.searchParams.getAll('lift');
      if (inAddress.length !== 1 || inAddress[0] === openLift) return;
      if (openLift === undefined) url.searchParams.delete('lift');
      else url.searchParams.set('lift', openLift);
      moved.current = true;
      window.history.replaceState(null, '', url);
      startTransition(() => setResynced((n) => n + 1));
    };
    resync();
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) setTimeout(resync, 0);
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [openLift]);
  // Each target starts unseen, so one replaced mid-reload doesn't let the next fire early.
  useEffect(() => {
    sawRefresh.current = false;
  }, [pending]);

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
    if (pending.kind === 'removed') {
      // The lift's place is the next lift's once it has gone, or the one before's if it was last.
      // A reload that ends with the lift still listed focuses its heading, so the announced
      // removal still moves focus somewhere it can be seen.
      if (refreshing) {
        sawRefresh.current = true;
        return;
      }
      if (lifts.some((l) => occurrenceKey(l) === pending.key) && !sawRefresh.current) return;
      sawRefresh.current = false;
      setPending(null);
      setFocusRequest((n) => n + 1);
      return;
    }
    const at = positionOfLift(positions, lifts, pending.key, pending.kind);
    if (at === -1) return;
    setPending(null);
    setShownPosition(at);
    setFocusRequest((n) => n + 1);
  }, [positions, pending, lifts, complexes, refreshing]);
  useEffect(() => {
    if (focusRequest === 0) return;
    // With no position left, the day's + Lift, so focus never falls to the page (#2669).
    (
      container.current?.querySelector<HTMLElement>('[data-position-heading]') ??
      container.current?.querySelector<HTMLElement>('[data-day-add-lift]')
    )?.focus();
  }, [focusRequest]);

  /** Clears the status line when `stale` says it no longer holds; stable, for a subscription. */
  const clearStatusIf = useCallback((stale: (status: string) => boolean) => {
    setStatus((s) => (stale(s) ? '' : s));
  }, []);

  return {
    container,
    clearStatusIf,
    shownPosition,
    setShownPosition,
    shownComplex,
    setShownComplex,
    status,
    /** Shows a position and focuses its heading: the Next button is gone at the last one (#2483). */
    toPosition(at: number) {
      // The last message was about the lift left behind.
      setStatus('');
      setShownPosition(at);
      setFocusRequest((n) => n + 1);
    },
    /** Focuses the heading of the lift's position, or of the one shown if the lift has left the workout. */
    toLift(key: string) {
      const at = positionOfLift(positions, lifts, key);
      if (at !== -1) setShownPosition(at);
      setFocusRequest((n) => n + 1);
    },
    announce(message: string, target?: FocusTarget) {
      setStatus(message);
      if (target) setPending(target);
    },
  };
}
