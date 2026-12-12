import { groupRounds, type LoggerGroup, type RoundSet } from './groups';
import { setKey } from './sets';
import type { LiftData, LoggedSet } from './types';

// Timed groups on the logger's group card (#2066, docs/proposals/2026-12-10-timed-groups.md).

/**
 * A capped group's time cap in seconds: the program's rows time the group with `cap`, which every
 * member carries. Absent for an untimed or interval group, and for a group made for this workout
 * or the program day, which no row times.
 */
export function groupCapSeconds(group: Pick<LoggerGroup, 'source' | 'members'>): number | undefined {
  if (group.source !== 'row') return undefined;
  const timing = group.members[0]?.groupTiming;
  return timing?.kind === 'cap' ? timing.seconds : undefined;
}

/** Where a capped zone is: not started until its first set is logged, then running, then over. */
export type ZoneState =
  | { status: 'waiting' }
  | { status: 'running'; secondsLeft: number }
  | { status: 'over' };

/** The zone `capSeconds` long that started at `startedAt` (epoch ms), at `now`. */
export function zoneState(startedAt: number | undefined, capSeconds: number, now: number): ZoneState {
  if (startedAt === undefined) return { status: 'waiting' };
  const secondsLeft = Math.ceil(capSeconds - (now - startedAt) / 1000);
  return secondsLeft > 0 ? { status: 'running', secondsLeft } : { status: 'over' };
}

/** `secondsLeft` as `m:ss`. */
export function formatZoneClock(secondsLeft: number): string {
  const s = Math.max(0, Math.ceil(secondsLeft));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The set a capped zone offers next: the first set not logged, round by round in the members'
 * order. Absent once every shown set is logged, when the zone needs another round.
 */
export function nextZoneSet(
  members: readonly LiftData[],
  loggedSets: ReadonlyMap<string, LoggedSet>,
): RoundSet | undefined {
  for (const round of groupRounds(members)) {
    for (const entry of round) if (!loggedSets.has(setKey(entry.lift, entry.set.setNum))) return entry;
  }
  return undefined;
}

/** Whether any of the members' sets is logged: a capped zone starts with the first. */
export function anyMemberLogged(members: readonly LiftData[], loggedSets: ReadonlyMap<string, LoggedSet>): boolean {
  return members.some((lift) => lift.workingSets.some((set) => loggedSets.has(setKey(lift, set.setNum))));
}
