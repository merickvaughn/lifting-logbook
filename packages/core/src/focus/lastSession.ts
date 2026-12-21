import type { FocusBlock, FocusPoolEntry } from '@lifting-logbook/types';
import { FOCUS_LIMITS, isStrengthQuality } from '@lifting-logbook/types/values';
import { lookupByStoredId } from '../catalog/liftIdentity';
import type { LiftRecord } from '../models/LiftRecord';
import { toIsoDate } from '../utils/dates';
import { blockRange } from './dates';
import { deloadSets } from './deload';
import { FOCUS_STYLE_SPECS, isWaveEntry, styleMaxFromSession, WAVE_RAISE_WEEK, waveIndex, waveRaiseOf, waveWeek } from './styles';

/** Whether `recordLastSessions` records `entry`'s last session: every lift of a `double` block, and a lift with a `style` in any block. */
export const recordsLastSession = (block: Pick<FocusBlock, 'progression'>, entry: FocusPoolEntry): boolean =>
  block.progression === 'double' || entry.style !== undefined;

/**
 * A block's pool with each lift's last session recorded on its entry (#1221), for the lifts
 * `recordsLastSession` names, or null when nothing changes. `prescribe` progresses from these.
 *
 * A lift running a program's `style` is recorded in any block (#2540): its `lastReps`, and as
 * its `trainingMax` the max the session was done at (`styleMaxFromSession`), leaving `weight`
 * alone. None of its sets logged in a deload week count, so a deload week leaves its max; nor do
 * sets the program planned, done at the program's weight, in any block; and a style whose rule
 * needs every set skips a session with fewer sets than the style plans, cut by an overlap or the
 * time budget, which can't show whether every set was reached. Its sessions are read from its own
 * `lastDate` when that is before the block's start, so a successor that copied the entry at
 * rollover still sees the sessions its predecessor logged after that.
 *
 * The 5/3/1 wave (#2570) is recorded the same way, but its max isn't worked out from the session:
 * it rises by the entry's raise (`waveRaiseOf`, #2595) once for each wave, counted from the entry's `waveStart`, with a session
 * in its 5/3/1 week after the entry's `lastDate`. A wave already counted at `lastDate`, a day in
 * that week, isn't counted again.
 *
 * A lift's last session is its sets on the latest day inside the block's range and before
 * `today`. Today's sets wait for a later day, so a session in progress never changes its
 * own plan. The entry's `lastReps` become that day's reps in set order, and its `weight`
 * the lightest weight among those sets, so a bump comes only after every set reached
 * `repsHigh` at that weight or above. A session is recorded on a day after the entry's
 * `lastDate`, and again when that day has gained sets: it was recorded part way through
 * (#2439). A weight the user edits afterwards, which drops `lastReps`, stands until the next
 * session.
 *
 * A workout dated in the past isn't covered by `today`, so for a workout's own plan the
 * caller leaves that workout's records out (#2439).
 *
 * A set logged in a deload week, which `inDeloadWeek` tells, isn't the lift's session when the
 * block's Reduce choice cuts that lift's sets: the top of the range is easier to reach in fewer
 * sets (#2363). A lift planned for one set isn't cut, so its session counts.
 *
 * Nor, for a strength quality, is a set of a lift the program planned in that workout, which
 * `plannedByProgram` tells: it was done at the program's weight (#2477).
 *
 * Values are capped at the bounds the focus block DTOs accept, which are tighter than a
 * lift record's, so the pool still saves when the setup page sends it back.
 *
 * A record counts for a pool entry as in `summarizeBlock`: by exact name or the catalog id.
 * The caller passes records whose `lift` holds a custom lift's name, not its id.
 */
export function recordLastSessions(
  block: Pick<FocusBlock, 'area' | 'start' | 'period' | 'align' | 'progression' | 'deload' | 'pool'>,
  records: readonly LiftRecord[],
  today: string,
  inDeloadWeek: (record: LiftRecord) => boolean = () => false,
  plannedByProgram: (record: LiftRecord) => boolean = () => false,
): FocusPoolEntry[] | null {
  const recorded = block.pool.filter((entry) => recordsLastSession(block, entry));
  if (recorded.length === 0) return null;
  const { start } = blockRange(block);
  const poolLiftFor = lookupByStoredId(recorded.map((entry) => [entry.lift, entry.lift] as const));
  const styled = new Set(recorded.filter((entry) => entry.style !== undefined).map((entry) => entry.lift));
  // ISO dates compare correctly as strings.
  const from = new Map(
    recorded.map((entry) => [entry.lift, sessionsFrom(entry, start)] as const),
  );
  const cutLifts = new Set(
    block.deload === 'reduce'
      ? block.pool.filter((entry) => deloadSets(entry.sets) < entry.sets).map((entry) => entry.lift)
      : [],
  );
  const isQuality = isStrengthQuality(block.area);
  const waves = new Map(recorded.filter(isWaveEntry).map((entry) => [entry.lift, entry] as const));
  // Each wave lift's waves with a session in their 5/3/1 week since its last recorded one.
  const raises = new Map<string, Set<number>>();
  const latest = new Map<string, { day: string; sets: LiftRecord[] }>();
  for (const record of records) {
    const lift = poolLiftFor(record.lift);
    // A set done in a complex is loaded for the complex, not the lift, so it isn't the lift's
    // session (#1494).
    if (lift === undefined || record.complex || Number.isNaN(record.date.getTime())) continue;
    const day = toIsoDate(record.date);
    if (day < (from.get(lift) ?? start) || day >= today) continue;
    if ((cutLifts.has(lift) || styled.has(lift)) && inDeloadWeek(record)) continue;
    if ((isQuality || styled.has(lift)) && plannedByProgram(record)) continue;
    const wave = waves.get(lift);
    if (wave?.waveStart && day >= wave.waveStart && (wave.lastDate === undefined || day > wave.lastDate)) {
      if (waveWeek(wave.waveStart, day) === WAVE_RAISE_WEEK) {
        raises.set(lift, (raises.get(lift) ?? new Set()).add(waveIndex(wave.waveStart, day)));
      }
    }
    const current = latest.get(lift);
    if (!current || day > current.day) latest.set(lift, { day, sets: [record] });
    else if (day === current.day) current.sets.push(record);
  }

  let changed = false;
  const pool = block.pool.map((entry) => {
    const session = latest.get(entry.lift);
    if (!session) return entry;
    const sets = [...session.sets]
      .sort((a, b) => a.workoutNum - b.workoutNum || (a.occurrence ?? 0) - (b.occurrence ?? 0) || a.setNum - b.setNum)
      .slice(0, FOCUS_LIMITS.MAX_SETS);
    const gainedSets =
      session.day === entry.lastDate && entry.lastReps !== undefined && sets.length > entry.lastReps.length;
    if (entry.lastDate !== undefined && session.day <= entry.lastDate && !gainedSets) return entry;
    if (entry.style !== undefined) {
      const { row, rule } = FOCUS_STYLE_SPECS[entry.style];
      if (rule === 'linear' && sets.length < row.sets) return entry;
    }
    changed = true;
    const lastReps = sets.map((set) => Math.min(FOCUS_LIMITS.MAX_REPS, set.reps));
    if (waves.has(entry.lift)) {
      const counted = raises.get(entry.lift) ?? new Set<number>();
      const { lastDate, waveStart } = entry;
      if (waveStart !== undefined && lastDate !== undefined && waveWeek(waveStart, lastDate) === WAVE_RAISE_WEEK) {
        counted.delete(waveIndex(waveStart, lastDate));
      }
      if (counted.size === 0) return { ...entry, lastReps, lastDate: session.day };
      const raise = waveRaiseOf(entry);
      const trainingMax = Math.min(FOCUS_LIMITS.MAX_WEIGHT, entry.trainingMax + counted.size * raise);
      // The rest of the wave takes back what this raise added, even if the raise changes (#2595).
      return { ...entry, trainingMax, lastReps, lastDate: session.day, lastRaise: Math.min(raise, trainingMax - entry.trainingMax) };
    }
    if (entry.style !== undefined) {
      const done = styleMaxFromSession(entry.style, sets.map((set) => set.weight));
      return { ...entry, trainingMax: Math.min(FOCUS_LIMITS.MAX_WEIGHT, done), lastReps, lastDate: session.day };
    }
    return {
      ...entry,
      weight: Math.min(FOCUS_LIMITS.MAX_WEIGHT, ...sets.map((set) => set.weight)),
      lastReps,
      lastDate: session.day,
    };
  });
  return changed ? pool : null;
}

/**
 * The first day whose sessions count for `entry` in a block starting `start`. A lift copied into a
 * successor at rollover counts from its own last session, so the sessions logged since the copy
 * aren't lost: a style lift's (#2540), and any lift a same-target successor copied (#2580). A
 * wave lift copied before it had one counts from the start of its wave, whose raises the copy
 * doesn't have yet (#2570).
 */
export function sessionsFrom(entry: FocusPoolEntry, start: string): string {
  const { lastDate, waveStart } = entry;
  if (lastDate !== undefined) return lastDate < start ? lastDate : start;
  if (entry.style === undefined) return start;
  return isWaveEntry(entry) && waveStart !== undefined && waveStart < start ? waveStart : start;
}

/**
 * `pool` for a workout's own plan, where `own` are the sets logged in it: `lastReps` is dropped
 * from each entry whose recorded session has some of them. Another workout's plan can record a
 * workout dated in the past while it is still being logged, and its own sets mustn't raise the
 * ones still to do (#2439). The weight stays, as the one those sets were done at.
 */
export function withoutOwnSession(pool: readonly FocusPoolEntry[], own: readonly LiftRecord[]): FocusPoolEntry[] {
  const poolLiftFor = lookupByStoredId(pool.map((entry) => [entry.lift, entry.lift] as const));
  const ownDays = new Set(
    own
      .filter((record) => !record.complex && !Number.isNaN(record.date.getTime()))
      .map((record) => `${toIsoDate(record.date)} ${poolLiftFor(record.lift)}`),
  );
  return pool.map((entry) => {
    if (entry.lastReps === undefined || !ownDays.has(`${entry.lastDate} ${entry.lift}`)) return entry;
    const { lastReps: _dropped, ...rest } = entry;
    return rest;
  });
}

/**
 * `next` with `lastReps` dropped from each entry whose weight was edited away from `prior`'s
 * for the same lift while its `lastReps` came back unchanged, as the setup page sends them:
 * those reps were done at the old weight, and would otherwise bump the new one. `lastDate`
 * stays, so the same session isn't recorded again (#1221).
 *
 * For a lift with a `style` the same holds for its training max, which its sets are worked out
 * from; and a lift whose style changed drops them too, as they were done to the old style (#2540).
 */
export function withoutStaleLastReps(prior: readonly FocusPoolEntry[], next: FocusPoolEntry[]): FocusPoolEntry[] {
  const before = new Map(prior.map((entry) => [entry.lift, entry] as const));
  return next.map((entry) => {
    const old = before.get(entry.lift);
    if (!old?.lastReps || entry.lastReps === undefined) return entry;
    const edited =
      entry.style !== old.style ||
      (entry.style === undefined ? entry.weight !== old.weight : entry.trainingMax !== old.trainingMax);
    if (!edited) return entry;
    if (entry.lastReps.join() !== old.lastReps.join()) return entry;
    const { lastReps: _dropped, ...rest } = entry;
    return rest;
  });
}
