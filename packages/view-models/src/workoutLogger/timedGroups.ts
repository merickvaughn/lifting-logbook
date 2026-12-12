import { groupRounds, type LoggerGroup, type RoundSet } from './groups';
import { setKey } from './sets';
import type { GroupTiming } from '@lifting-logbook/types';
import type { LiftData, LoggedSet } from './types';

// Timed groups on the logger's group card (#2066, docs/proposals/2026-12-10-timed-groups.md).

/** What a group's timing is read from: where the group comes from, and its members as shown. */
type TimedGroupRef = { source: LoggerGroup['source']; members: readonly LiftData[] };

/**
 * A capped group's time cap in seconds: the program's rows time the group with `cap`, which every
 * member carries. Absent for an untimed or interval group, and for a group made for this workout
 * or the program day, which no row times.
 */
export function groupCapSeconds(group: TimedGroupRef): number | undefined {
  const timing = groupTimingOf(group);
  return timing?.kind === 'cap' ? timing.seconds : undefined;
}

/**
 * How the program times a group: its rows' timing, which every member carries. Absent for an
 * untimed group, and for a group made for this workout or the program day, which no row times.
 */
export function groupTimingOf(group: TimedGroupRef): GroupTiming | undefined {
  return group.source === 'row' ? group.members[0]?.groupTiming : undefined;
}

/** Where a capped zone is: not started until its first set is logged, then running, then over. */
export type ZoneState =
  | { status: 'waiting' }
  | { status: 'running'; secondsLeft: number; startedAt: number }
  | { status: 'over' };

/** The zone `capSeconds` long that started at `startedAt` (epoch ms), at `now`. */
export function zoneState(startedAt: number | undefined, capSeconds: number, now: number): ZoneState {
  if (startedAt === undefined) return { status: 'waiting' };
  const secondsLeft = Math.ceil(capSeconds - (now - startedAt) / 1000);
  return secondsLeft > 0 ? { status: 'running', secondsLeft, startedAt } : { status: 'over' };
}

/** `secondsLeft` as `m:ss`. */
export function formatZoneClock(secondsLeft: number): string {
  const s = Math.max(0, Math.ceil(secondsLeft));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The set a capped zone offers next: the first set neither logged nor dropped, round by round in
 * the members' order. Absent once every such set is logged, when the zone needs another round.
 * `members` are the lifts as shown, which still list a dropped set; `isDropped` says which are.
 */
export function nextZoneSet(
  members: readonly LiftData[],
  loggedSets: ReadonlyMap<string, LoggedSet>,
  isDropped: (lift: LiftData, setNum: number) => boolean,
): RoundSet | undefined {
  for (const round of groupRounds(members)) {
    for (const entry of round) {
      const { lift, set } = entry;
      if (!loggedSets.has(setKey(lift, set.setNum)) && !isDropped(lift, set.setNum)) return entry;
    }
  }
  return undefined;
}

/** Whether any of the members' sets is logged: a capped zone starts with the first. */
export function anyMemberLogged(members: readonly LiftData[], loggedSets: ReadonlyMap<string, LoggedSet>): boolean {
  return members.some((lift) => lift.workingSets.some((set) => loggedSets.has(setKey(lift, set.setNum))));
}
