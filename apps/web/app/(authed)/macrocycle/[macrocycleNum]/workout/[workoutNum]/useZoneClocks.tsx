import { useEffect, useState } from 'react';
import { formatZoneClock, zoneState, type ZoneState } from '@lifting-logbook/view-models';
import { buildZoneStartsKey } from '@/lib/workoutDayEdits';
import type { DraftWorkout } from './workoutDraftStorage';

/** A capped group the card times (#2066): its tag, its cap, and whether any of its sets is logged. */
export interface CappedGroup {
  tag: string;
  capSeconds: number;
  started: boolean;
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
 * The day's capped zones (#2066, docs/proposals/2026-12-10-timed-groups.md): each starts when its
 * group's first set is logged and counts its cap down. A zone whose logged sets were all deleted
 * waits again. The start is kept on the device, so a reload keeps the clock; a zone with sets logged
 * on another device starts when this one first sees them.
 *
 * `groups` must keep its identity between renders unless a group changes (the logger memoizes it).
 * The logger re-renders only when a zone starts or ends: the clocks that count each second are
 * {@link ZoneClock}s, which tick on their own.
 */
export function useZoneClocks({ program, macrocycleNum, macrocycleId, workoutNum }: DraftWorkout, groups: readonly CappedGroup[]) {
  const key = buildZoneStartsKey(program, macrocycleNum, workoutNum, macrocycleId);
  const [starts, setStarts] = useState<Record<string, number> | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setStarts(readStarts(key));
  }, [key]);

  // A zone starts with its group's first logged set, and waits again once none is logged.
  useEffect(() => {
    if (starts === null) return;
    const toStart = groups.filter((g) => g.started && starts[g.tag] === undefined).map((g) => g.tag);
    const toClear = groups.filter((g) => !g.started && starts[g.tag] !== undefined).map((g) => g.tag);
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
    startOf,
    /** Whether a set logged now is past the zone, read at the moment it is logged. */
    isOverTime: (group: CappedGroup): boolean => zoneState(startOf(group), group.capSeconds, Date.now()).status === 'over',
  };
}

/** The seconds a running zone has left, counted each second by the component that shows them. */
export function useSecondsLeft(startedAt: number, capSeconds: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const state = zoneState(startedAt, capSeconds, now);
  return state.status === 'running' ? state.secondsLeft : 0;
}

/** A running zone's time left as `m:ss`, ticking on its own. */
export function ZoneClock({ startedAt, capSeconds }: { startedAt: number; capSeconds: number }) {
  return <>{formatZoneClock(useSecondsLeft(startedAt, capSeconds))}</>;
}
