import { groupRounds, type LoggerGroup, type RoundSet } from './groups';
import { setKey } from './sets';
import type { GroupTiming } from '@lifting-logbook/types';
import type { LiftData, LoggedSet } from './types';

// Timed groups on the logger's group card (#2066, docs/proposals/2026-12-10-timed-groups.md).

/** What a group's timing is read from: where the group comes from, and its members as shown. */
type TimedGroupRef = { source: LoggerGroup['source']; members: readonly LiftData[] };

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

/** A work/rest timing in words (#2150): `20 s on, 10 s off, 8 rounds`. */
export function describeWorkRest(timing: Extract<GroupTiming, { kind: 'workrest' }>): string {
  return `${timing.workSeconds} s on, ${timing.restSeconds} s off, ${timing.rounds} ${timing.rounds === 1 ? 'round' : 'rounds'}`;
}

/**
 * The reps each round of a work/rest lift opens at (#2150): the lift's last session's, round by
 * round, when that session logged as many sets as the timing has rounds, so it was most likely the
 * same work/rest row. Absent otherwise, and for any other timing: each round then opens at its plan.
 */
export function workRestPrefill(
  timing: GroupTiming | undefined,
  lastSession: { reps: readonly number[] } | undefined,
): readonly number[] | undefined {
  if (timing?.kind !== 'workrest' || lastSession?.reps.length !== timing.rounds) return undefined;
  return lastSession.reps;
}

/** How many of the members' sets are logged: a capped zone starts when this visit sees it rise. */
export function loggedMemberSets(members: readonly LiftData[], loggedSets: ReadonlyMap<string, LoggedSet>): number {
  return members.reduce(
    (count, lift) => count + lift.workingSets.filter((set) => loggedSets.has(setKey(lift, set.setNum))).length,
    0,
  );
}
