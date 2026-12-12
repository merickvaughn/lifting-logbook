import { useEffect, useState } from 'react';
import { zoneState, type ZoneState } from '@lifting-logbook/view-models';
import { buildDayEditsKey } from '@/lib/workoutDayEdits';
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
 * group's first set is logged and counts its cap down. The start is kept on the device, so a reload
 * keeps the clock; a zone with sets logged on another device starts when this one first sees them.
 * It ticks once a second while a zone runs.
 */
export function useZoneClocks({ program, macrocycleNum, macrocycleId, workoutNum }: DraftWorkout, groups: readonly CappedGroup[]) {
  const key = `${buildDayEditsKey(program, macrocycleNum, workoutNum, macrocycleId)}:zones`;
  const [starts, setStarts] = useState<Record<string, number> | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setStarts(readStarts(key));
  }, [key]);

  // A zone starts with its group's first logged set. `groups` is a new array each render, so this
  // runs each render and writes only when a zone has just started.
  useEffect(() => {
    if (starts === null) return;
    const toStart = groups.filter((g) => g.started && starts[g.tag] === undefined).map((g) => g.tag);
    if (toStart.length === 0) return;
    const at = Date.now();
    const next = { ...starts, ...Object.fromEntries(toStart.map((tag) => [tag, at])) };
    setStarts(next);
    setNow(at);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage full or blocked: the clock still runs for this visit.
    }
  }, [groups, starts, key]);

  const stateOf = (group: CappedGroup): ZoneState => zoneState(starts?.[group.tag], group.capSeconds, now);
  const running = groups.some((g) => stateOf(g).status === 'running');
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  return { stateOf };
}
