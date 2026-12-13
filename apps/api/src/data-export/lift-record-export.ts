import { isIsoDate, toIsoDate } from '@lifting-logbook/core';
import { createHash } from 'node:crypto';
import {
  LiftRecordExportRow,
  liftRecordExportFileName as coreLiftRecordExportFileName,
  splitLiftRecordsForImport,
} from '@lifting-logbook/core/csv';
import type { LiftRecordExportPart } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { LiftRecordExportFilter, LiftRecordGroup } from '../ports/IUserDataExportRepository';
import { MAX_IMPORT_ROWS } from '../programs/import-file.util';

/** The `macrocycle` columns a status lookup reads. */
export interface MacrocycleStatusRow {
  program: string;
  macrocycleNum: number;
  status: string;
  statusChosen: boolean;
}

/**
 * Each set with its macrocycle's status where the lifter chose it (#1308). Import reads a `Status`
 * cell as chosen (decision 22), so an inferred one is left empty for the rules to suggest again,
 * and stays unlocked. A live run's `in-progress` is never chosen, so it doesn't come back stuck on
 * an imported macrocycle. A non-cycle workout has no status, and a set whose macrocycle has no row
 * gets none.
 */
export function withStatuses<R extends LiftRecordExportRow>(
  records: readonly R[],
  macrocycles: readonly MacrocycleStatusRow[],
): R[] {
  const key = (program: string, macrocycleNum: number) => JSON.stringify([program, macrocycleNum]);
  const statuses = new Map(
    macrocycles.filter((m) => m.statusChosen).map((m) => [key(m.program, m.macrocycleNum), m.status]),
  );
  return records.map((r) => ({
    ...r,
    status: r.program === NON_CYCLE_PROGRAM ? null : (statuses.get(key(r.program, r.macrocycleNum)) ?? null),
  }));
}

/**
 * The files a sets download comes in: under the importer's row limit each, cut between
 * macrocycles, oldest first (decision 22).
 */
export function exportParts<R extends LiftRecordExportRow>(
  records: readonly R[],
  macrocycles: readonly MacrocycleStatusRow[],
  maxRows = MAX_IMPORT_ROWS,
): R[][] {
  return splitLiftRecordsForImport(withStatuses(records, macrocycles), maxRows);
}

/** The per-workout counts of `records`, as `readLiftRecordGroups` reads them. */
export function groupsOf(records: readonly LiftRecordExportRow[]): LiftRecordGroup[] {
  const groups = new Map<string, LiftRecordGroup>();
  for (const r of records) {
    const key = JSON.stringify([r.program, r.macrocycleNum, r.workoutNum]);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { program: r.program, macrocycleNum: r.macrocycleNum, workoutNum: r.workoutNum, rows: 1, first: r.date });
    } else {
      group.rows++;
      if (r.date < group.first) group.first = r.date;
    }
  }
  return [...groups.values()];
}

/** Some of one macrocycle's sets, or one non-cycle workout's, in the order the repository reads them. */
export interface ExportSegment {
  program: string;
  macrocycleNum: number;
  /** Only for a non-cycle workout, which is its own group. */
  workoutNum?: number;
  skip: number;
  take: number;
  /** A slice of an oversized group, not all of it. */
  cut?: true;
  /** The group's earliest date, so a set moved to another day changes the split's fingerprint. */
  from: string;
}

/**
 * Where {@link exportParts} cuts, worked out from counts alone (#1341), so a part can be read
 * without the rest. It follows `splitLiftRecordsForImport`: groups oldest first, a part full
 * before the next group starts, and a group over the limit cut in read order.
 */
export function planParts(groups: readonly LiftRecordGroup[], maxRows = MAX_IMPORT_ROWS): ExportSegment[][] {
  const merged = new Map<string, ExportSegment & { rows: number; first: Date }>();
  for (const g of groups) {
    const nonCycle = g.program === NON_CYCLE_PROGRAM;
    const key = JSON.stringify(nonCycle ? [g.program, g.macrocycleNum, g.workoutNum] : [g.program, g.macrocycleNum]);
    const seen = merged.get(key);
    if (!seen) {
      merged.set(key, {
        program: g.program,
        macrocycleNum: g.macrocycleNum,
        ...(nonCycle && { workoutNum: g.workoutNum }),
        skip: 0,
        take: 0,
        from: '',
        rows: g.rows,
        first: g.first,
      });
    } else {
      seen.rows += g.rows;
      if (g.first < seen.first) seen.first = g.first;
    }
  }
  const ordered = [...merged.values()].sort(
    (a, b) =>
      a.first.getTime() - b.first.getTime() ||
      a.program.localeCompare(b.program) ||
      a.macrocycleNum - b.macrocycleNum ||
      (a.workoutNum ?? 0) - (b.workoutNum ?? 0),
  );

  const parts: ExportSegment[][] = [];
  let current: ExportSegment[] = [];
  let used = 0;
  const segment = (g: (typeof ordered)[number], skip: number, take: number): ExportSegment => {
    const { rows, first, ...rest } = g;
    return { ...rest, skip, take, ...(take < rows && { cut: true as const }), from: toIsoDate(first) };
  };
  for (const g of ordered) {
    if (used > 0 && used + g.rows > maxRows) {
      parts.push(current);
      current = [];
      used = 0;
    }
    let start = 0;
    for (; g.rows - start > maxRows; start += maxRows) parts.push([segment(g, start, maxRows)]);
    current.push(segment(g, start, g.rows - start));
    used += g.rows - start;
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

/**
 * The reads that fetch one part: a macrocycle's sets (or a slice of an oversized one) each, and
 * the whole non-cycle workouts of one macrocycle number together, so a part of many workouts
 * isn't one query each. A sliced read is never merged into, since its slice would cut the merged
 * workouts too.
 */
export function readsOf(part: readonly ExportSegment[]) {
  const reads: { filter: LiftRecordExportFilter; slice?: { skip: number; take: number } }[] = [];
  for (const s of part) {
    const filter: LiftRecordExportFilter = { program: s.program, macrocycleNum: s.macrocycleNum };
    if (s.workoutNum === undefined || s.cut) {
      reads.push({
        filter: s.workoutNum === undefined ? filter : { ...filter, workoutNums: [s.workoutNum] },
        slice: { skip: s.skip, take: s.take },
      });
      continue;
    }
    const last = reads[reads.length - 1];
    if (
      last?.filter.workoutNums &&
      !last.slice &&
      last.filter.program === s.program &&
      last.filter.macrocycleNum === s.macrocycleNum
    ) {
      last.filter.workoutNums.push(s.workoutNum);
    } else {
      reads.push({ filter: { ...filter, workoutNums: [s.workoutNum] } });
    }
  }
  return reads;
}

/**
 * Identifies how the sets split into parts, from `plan` and the per-workout `groups` it was made
 * from. A change to any workout's number of sets or earliest day changes it, since that can move a
 * macrocycle into another part, or shift where an oversized one is cut, and a lifter downloading
 * parts one at a time would then miss a set. Edits to a set's weight, reps or notes don't move
 * anything, so they don't count.
 *
 * Counts can't see a change that keeps both, such as one set removed and another added in the same
 * workout. That moves nothing between parts unless the workout's macrocycle is cut across two
 * (over 5,000 sets), where it can shift a set across the cut.
 */
export function splitFingerprint(
  plan: readonly (readonly ExportSegment[])[],
  groups: readonly LiftRecordGroup[],
): string {
  const workouts = groups
    .map((g) => [g.program, g.macrocycleNum, g.workoutNum, g.rows, toIsoDate(g.first)] as const)
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2] - b[2]);
  return createHash('sha256').update(JSON.stringify({ plan, workouts })).digest('hex').slice(0, 16);
}

/** {@link splitFingerprint} of the split already made, for a listing that has every set. */
export function partsFingerprint(parts: readonly (readonly LiftRecordExportRow[])[]): string {
  const groups = groupsOf(parts.flat());
  return splitFingerprint(planParts(groups), groups);
}

export function describeParts(parts: readonly (readonly LiftRecordExportRow[])[]): LiftRecordExportPart[] {
  return parts.map((rows, i) => {
    const times = rows.map((r) => r.date.getTime());
    return {
      part: i + 1,
      rows: rows.length,
      from: toIsoDate(new Date(Math.min(...times))),
      to: toIsoDate(new Date(Math.max(...times))),
    };
  });
}

/** For `Content-Disposition`. A download in parts names its part. */
export function liftRecordExportFileName(now: Date, part: number, parts: number): string {
  return coreLiftRecordExportFileName(toIsoDate(now), part, parts);
}

/** A `YYYY-MM-DD` query value as UTC midnight, or null when it isn't a real calendar day. */
export function calendarDay(text: string): Date | null {
  return isIsoDate(text) ? new Date(`${text}T00:00:00.000Z`) : null;
}
