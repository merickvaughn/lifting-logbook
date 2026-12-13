import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatZoneClock, zoneState, type ZoneState } from '@lifting-logbook/view-models';
import { buildZoneStartsKey } from '@/lib/workoutDayEdits';
import type { DraftWorkout } from './workoutDraftStorage';

/** A capped group the card times (#2066): its tag, its cap, and how many of its sets are logged. */
export interface CappedGroup {
  tag: string;
  capSeconds: number;
  logged: number;
}

/** When each capped zone started (epoch ms), by group tag, as this device stored it. */
function readStarts(key: string): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, number] => typeof e[1] === 'number'));
  } catch {
    return {};
  }
}

/**
 * The day's capped zones (#2066, docs/proposals/2026-12-10-timed-groups.md): each starts when a set
 * of its group is logged on this visit, with none of its sets logged before, and counts its cap
 * down. A zone whose logged sets were all deleted waits again. The start is kept on the device, so a
 * reload keeps the clock. A group whose sets were logged before this visit with no start kept here
 * (a finished workout, another device) has no zone: the clock it would show never ran.
 *
 * `groups` must keep its identity between renders unless a group changes (the logger memoizes it).
 * The logger re-renders only when a zone starts or ends: the clocks that count each second are
 * {@link ZoneClock}s, which tick on their own.
 */
export function useZoneClocks({ program, macrocycleNum, macrocycleId, workoutNum }: DraftWorkout, groups: readonly CappedGroup[]) {
  const key = buildZoneStartsKey(program, macrocycleNum, workoutNum, macrocycleId);
  const [starts, setStarts] = useState<Record<string, number> | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Read before the first paint, so a running zone's workout never shows read-only first.
  useLayoutEffect(() => {
    setStarts(readStarts(key));
  }, [key]);

  // Each group's logged-set count as this visit first saw it, lowered as sets are deleted: a zone
  // starts only when its count rises from none.
  const seen = useRef<Record<string, number> | null>(null);
  useEffect(() => {
    if (starts === null) return;
    seen.current ??= Object.fromEntries(groups.map((g) => [g.tag, g.logged]));
    const base = seen.current;
    const toStart = groups
      .filter((g) => starts[g.tag] === undefined && (base[g.tag] ?? 0) === 0 && g.logged > 0)
      .map((g) => g.tag);
    const toClear = groups.filter((g) => g.logged === 0 && starts[g.tag] !== undefined).map((g) => g.tag);
    for (const g of groups) base[g.tag] = Math.min(base[g.tag] ?? 0, g.logged);
    if (toStart.length === 0 && toClear.length === 0) return;
    const at = Date.now();
    const next = Object.fromEntries(Object.entries(starts).filter(([tag]) => !toClear.includes(tag)));
    for (const tag of toStart) next[tag] = at;
    setStarts(next);
    setNow(at);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage full or blocked: the clock still runs for this visit.
    }
  }, [groups, starts, key]);

  // Re-render when the next running zone runs out, so its card turns to Time's up.
  const nextEnd = Math.min(
    ...groups.flatMap((g) => {
      const start = starts?.[g.tag];
      const end = start === undefined ? undefined : start + g.capSeconds * 1000;
      return end !== undefined && end > now ? [end] : [];
    }),
  );
  useEffect(() => {
    if (!Number.isFinite(nextEnd)) return;
    const id = window.setTimeout(() => setNow(Date.now()), Math.max(0, nextEnd - Date.now()));
    return () => window.clearTimeout(id);
  }, [nextEnd]);

  const startOf = (group: CappedGroup): number | undefined => starts?.[group.tag];
  return {
    /** Where the zone is as of the last start or end. */
    stateOf: (group: CappedGroup): ZoneState => zoneState(startOf(group), group.capSeconds, now),
    /** Whether a set logged now is past the zone, read at the moment it is logged. */
    isOverTime: (group: CappedGroup): boolean => zoneState(startOf(group), group.capSeconds, Date.now()).status === 'over',
  };
}

/**
 * The seconds a running zone has left, redrawn on each whole second since it started, so every
 * clock of the zone turns over together.
 */
function useSecondsLeft(startedAt: number, capSeconds: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let id: number;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      id = window.setTimeout(tick, 1000 - ((at - startedAt) % 1000));
    };
    id = window.setTimeout(tick, 1000 - ((Date.now() - startedAt) % 1000));
    return () => window.clearTimeout(id);
  }, [startedAt]);
  const state = zoneState(startedAt, capSeconds, now);
  return state.status === 'running' ? state.secondsLeft : 0;
}

/** A running zone's time left as `m:ss`, ticking on its own. */
export function ZoneClock({ startedAt, capSeconds }: { startedAt: number; capSeconds: number }) {
  return <>{formatZoneClock(useSecondsLeft(startedAt, capSeconds))}</>;
}
