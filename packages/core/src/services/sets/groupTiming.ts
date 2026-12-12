import type { GroupTiming } from '@lifting-logbook/types';
import { GROUP_TIMING_LIMITS } from '@lifting-logbook/types/values';

/**
 * A program group's timing (#2064, docs/proposals/2026-12-10-timed-groups.md): a cap (`cap 15m`,
 * `cap 90s`), a round every interval (`every 60s x10`), or rounds of work then rest
 * (`20s on 10s off x8`, #2150). Every member row of a group carries the
 * same value; this module reads, writes and checks it for the spec import, the custom-program API
 * and the database, which stores {@link formatGroupTiming}'s text.
 */

const CAP_TEXT = /^cap\s+(\d+)\s*(m|s)$/i;
const INTERVAL_TEXT = /^every\s+(\d+)\s*s\s+x\s*(\d+)$/i;
const WORK_REST_TEXT = /^(\d+)\s*s\s+on\s+(\d+)\s*s\s+off\s+x\s*(\d+)$/i;

/**
 * Whether a timing may time a group of one lift (#2150): only work/rest does. A cap or an interval,
 * or no timing, needs two lifts to make a group. The program checks, the workout read and the
 * editor all ask this.
 */
export function timesLoneLift(timing: Pick<GroupTiming, 'kind'> | null | undefined): boolean {
  return timing?.kind === 'workrest';
}

/** What a `Group Timing` cell or stored text reads as: a timing, or why it isn't one. */
export type GroupTimingRead = { timing: GroupTiming } | { problem: string };

const FORMAT_MESSAGE =
  'Group Timing must be cap <minutes>m, cap <seconds>s, every <seconds>s x<rounds>, or <seconds>s on <seconds>s off x<rounds>, or be blank';

/**
 * Why a timing is outside its bounds, or null for one inside them (#2064): a cap runs from 1 to 60
 * minutes, an interval from 1 second to `MAX_INTERVAL_SECONDS` for 1 to `MAX_ROUNDS` rounds, all
 * whole numbers. The API's request check and the spec import share it.
 */
export function groupTimingProblem(timing: GroupTiming): string | null {
  const { MIN_CAP_SECONDS, MAX_CAP_SECONDS, MAX_INTERVAL_SECONDS, MAX_ROUNDS } = GROUP_TIMING_LIMITS;
  if (timing.kind === 'cap') {
    const { seconds } = timing;
    return Number.isInteger(seconds) && seconds >= MIN_CAP_SECONDS && seconds <= MAX_CAP_SECONDS
      ? null
      : `A group's time cap runs from ${MIN_CAP_SECONDS / 60} to ${MAX_CAP_SECONDS / 60} minutes`;
  }
  if (timing.kind === 'workrest') {
    // Work and rest each from 1 second, as a timed complex's are (#2150): a zero rest is no split.
    const { workSeconds, restSeconds, rounds } = timing;
    const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_INTERVAL_SECONDS;
    if (!inRange(workSeconds)) return `A work/rest timing's work runs from 1 to ${MAX_INTERVAL_SECONDS} seconds`;
    if (!inRange(restSeconds)) return `A work/rest timing's rest runs from 1 to ${MAX_INTERVAL_SECONDS} seconds`;
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > MAX_ROUNDS)
      return `A work/rest timing runs for 1 to ${MAX_ROUNDS} rounds`;
    return null;
  }
  const { seconds, rounds } = timing;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_INTERVAL_SECONDS)
    return `A group's interval runs from 1 to ${MAX_INTERVAL_SECONDS} seconds`;
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > MAX_ROUNDS)
    return `A group's interval runs for 1 to ${MAX_ROUNDS} rounds`;
  return null;
}

/**
 * Reads a group timing's text (#2064): `cap <n>m`, `cap <n>s` or `every <n>s x<rounds>`, in any
 * case and spacing, then checks its bounds ({@link groupTimingProblem}).
 */
export function parseGroupTiming(text: string): GroupTimingRead {
  const raw = text.trim();
  const cap = CAP_TEXT.exec(raw);
  const every = INTERVAL_TEXT.exec(raw);
  const workRest = WORK_REST_TEXT.exec(raw);
  let timing: GroupTiming;
  if (cap) timing = { kind: 'cap', seconds: Number(cap[1]) * (cap[2]?.toLowerCase() === 'm' ? 60 : 1) };
  else if (every) timing = { kind: 'interval', seconds: Number(every[1]), rounds: Number(every[2]) };
  else if (workRest)
    timing = {
      kind: 'workrest',
      workSeconds: Number(workRest[1]),
      restSeconds: Number(workRest[2]),
      rounds: Number(workRest[3]),
    };
  else return { problem: FORMAT_MESSAGE };
  const problem = groupTimingProblem(timing);
  return problem ? { problem } : { timing };
}

/**
 * A timing as a spec file and the database write it (#2064): a cap in whole minutes as `cap 15m`,
 * otherwise in seconds as `cap 90s`; an interval as `every 60s x10`. {@link parseGroupTiming} reads
 * it back unchanged.
 */
export function formatGroupTiming(timing: GroupTiming): string {
  if (timing.kind === 'interval') return `every ${timing.seconds}s x${timing.rounds}`;
  if (timing.kind === 'workrest') return `${timing.workSeconds}s on ${timing.restSeconds}s off x${timing.rounds}`;
  return timing.seconds % 60 === 0 ? `cap ${timing.seconds / 60}m` : `cap ${timing.seconds}s`;
}

/**
 * A stored timing read back (#2064): the database's text, or a timing an in-memory store kept,
 * as a timing in bounds, or null for none. Anything else (a hand edit, a limit tightened since)
 * reads as null too; the caller decides whether to report it.
 */
export function readGroupTiming(value: unknown): GroupTiming | null {
  if (typeof value === 'string') {
    const read = parseGroupTiming(value);
    return 'timing' in read ? read.timing : null;
  }
  const timing = groupTimingShape(value);
  return timing && groupTimingProblem(timing) === null ? timing : null;
}

/**
 * A value with a timing's fields (#2064): `kind` `cap` and a number of `seconds`, or `kind`
 * `interval` and numbers of `seconds` and `rounds`, as just those fields; null for anything else.
 * Its bounds are unchecked ({@link groupTimingProblem}).
 */
export function groupTimingShape(value: unknown): GroupTiming | null {
  if (typeof value !== 'object' || value === null) return null;
  const { kind, seconds, rounds, workSeconds, restSeconds } = value as Record<string, unknown>;
  if (kind === 'workrest')
    return typeof workSeconds === 'number' && typeof restSeconds === 'number' && typeof rounds === 'number'
      ? { kind, workSeconds, restSeconds, rounds }
      : null;
  if (typeof seconds !== 'number') return null;
  if (kind === 'cap') return { kind, seconds };
  return kind === 'interval' && typeof rounds === 'number' ? { kind, seconds, rounds } : null;
}

/** Whether two timings (or none) are the same, as one group's rows must give (#2064). */
export function sameGroupTiming(a: GroupTiming | null | undefined, b: GroupTiming | null | undefined): boolean {
  return (a ? formatGroupTiming(a) : null) === (b ? formatGroupTiming(b) : null);
}

/**
 * A row's timing as a write stores it (#2064): the timing sent, null for none; or, when the write
 * leaves it out (a spec file with no `Group Timing` column, an older client), the stored timing,
 * kept only while the row is still in the group it was stored in. A row a write takes out of its
 * group drops its timing with it, so clearing a `Group` cell never leaves a timing on a row in no
 * group, and moving a row to another group never carries its old group's timing into the new one.
 */
export function keptGroupTiming(
  sent: GroupTiming | null | undefined,
  stored: GroupTiming | null | undefined,
  group: string | null | undefined,
  storedGroup: string | null | undefined,
): GroupTiming | null {
  if (sent !== undefined) return sent;
  return group && group === storedGroup ? stored ?? null : null;
}

/** The fields of a program row its group and timing are read from (#2064). */
export interface TimedRow {
  week: number;
  offset: number;
  group?: string | null | undefined;
  groupTiming?: GroupTiming | null | undefined;
}

/** A row whose timing breaks a group rule, which {@link groupTimingConflicts} reports. */
export interface GroupTimingConflict {
  /** The position of the row in the rows given, from 0. */
  index: number;
  code: 'group-timing-no-group' | 'group-timing-mismatch';
  /** Why it is refused, for the import's error and the API's 400. */
  message: string;
}

/**
 * The rows whose timing breaks a group rule (#2064): a timing on a row in no group, and a row of
 * a group whose timing differs from the group's first row's (rows of one day, the same `week` and
 * `offset`, with the same `group`). Every member row of a group carries the same timing, so a
 * group whose first row has none and a later row has one disagrees too. The spec import and the
 * custom-program API both refuse these.
 */
export function groupTimingConflicts(rows: readonly TimedRow[]): GroupTimingConflict[] {
  const conflicts: GroupTimingConflict[] = [];
  const first = new Map<string, TimedRow>();
  rows.forEach((row, index) => {
    const { week, offset, group, groupTiming } = row;
    if (!group) {
      if (groupTiming)
        conflicts.push({
          index,
          code: 'group-timing-no-group',
          message: `Week ${week}, offset ${offset}: a row with a Group Timing needs a Group, as a timing belongs to a group.`,
        });
      return;
    }
    const key = `${week}|${offset}|${group}`;
    const lead = first.get(key);
    if (!lead) {
      first.set(key, row);
      return;
    }
    if (!sameGroupTiming(lead.groupTiming, groupTiming))
      conflicts.push({
        index,
        code: 'group-timing-mismatch',
        message:
          `Week ${week}, offset ${offset}: group ${group}'s rows give different timings. ` +
          'Every row of a group gives the same Group Timing.',
      });
  });
  return conflicts;
}
