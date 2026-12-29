import { displayWeight, GROUP_KIND_LABELS, groupKindOf, liftIdFor } from '@lifting-logbook/core';
import type {
  LiftRecordResponse,
  MacrocycleOrigin,
  MacrocycleStatus,
  TrainingMaxHistoryEntryResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { loggedTotalLoad } from './bodyweightLoad';
import { liftListing, type CustomLiftName } from './liftNames';
import { buildTmAtTimeIndex } from './tmAtTime';

/**
 * The History page's lists (Lift History, TM Timeline, Macrocycles), shaped for a screen. Moved
 * from apps/web so the mobile History tab shows them as the web does (#3148).
 */

// What a History row shows of a bodyweight lift's set (#2976), for a screen importing this subpath only.
export { addedLoadNote, loggedTotalLoad } from './bodyweightLoad';
export { liftListing, type CustomLiftName } from './liftNames';
// Lift History's set edit and delete (#3267).
export {
  bodyWeightIncludedHint,
  deleteSetFailureMessage,
  editableMacrocycles,
  editMacrocycleId,
  editSetChanges,
  editSetName,
  editSetStartingWeight,
  editSetWeightLabel,
  lockedWeightHint,
  MAX_SET_NOTES_LENGTH,
  saveSetFailureMessage,
  setWeightLocked,
  type EditSetOutcome,
} from './editSet';

/** The History views, in the order their tabs show. Lift History is the default. */
export const HISTORY_TABS = ['history', 'timeline', 'macrocycles', 'measurements'] as const;
export type HistoryTab = (typeof HISTORY_TABS)[number];

/** Each view's tab label. */
export const HISTORY_TAB_LABELS: Readonly<Record<HistoryTab, string>> = {
  history: 'Lift History',
  timeline: 'TM Timeline',
  macrocycles: 'Macrocycles',
  measurements: 'Measurements',
};

/** The tab `?tab=` names; Lift History for none, an unknown name, or a repeated parameter (#2987). */
export function historyTab(value: string | string[] | null | undefined): HistoryTab {
  return HISTORY_TABS.find((tab) => tab === value) ?? 'history';
}

/** A logged set with what Lift History shows beside it. */
export type EnrichedRecord = LiftRecordResponse & {
  /** The lift's training max on the set's date; null for a non-cycle set or a lift with none. */
  tmAtTime: number | null;
  tmUnit: WeightUnit | null;
  /** The set's load as a % of `tmAtTime`, to one decimal place. */
  tmPercent: number | null;
  /** The first set at the lift's heaviest load. */
  isPR: boolean;
};

/**
 * Every set, newest first, with its training max at the time, its % of that max, and whether it is
 * the lift's PR. Sets stored under a lift's catalog id, its name or a custom lift's id share one PR
 * (#1135, #1503); a bodyweight lift's set counts as its total load (#2976). The first set, oldest
 * first, at the heaviest load is the PR: within a day, the earlier set (#1897).
 */
export function enrichLiftRecords(
  records: readonly LiftRecordResponse[],
  tmEntries: readonly TrainingMaxHistoryEntryResponse[],
  customLifts: readonly CustomLiftName[],
): EnrichedRecord[] {
  const newestFirst = records.slice().sort((a, b) => b.date.localeCompare(a.date));
  const listing = liftListing(newestFirst.map((r) => r.lift), customLifts);
  const maxByLift = new Map<string, number>();
  for (const r of newestFirst) {
    const lift = listing(r.lift);
    maxByLift.set(lift, Math.max(maxByLift.get(lift) ?? 0, loggedTotalLoad(r)));
  }
  // The sort is stable, so sets within a day keep their order.
  const oldestFirst = records.slice().sort((a, b) => a.date.localeCompare(b.date));
  const prIds = new Set<string>();
  const prSeen = new Set<string>();
  for (const r of oldestFirst) {
    const lift = listing(r.lift);
    if (!prSeen.has(lift) && loggedTotalLoad(r) >= (maxByLift.get(lift) ?? 0)) {
      prIds.add(r.id);
      prSeen.add(lift);
    }
  }
  // Built once, not filtered again per record (#981).
  const tmAtTime = buildTmAtTimeIndex(tmEntries);
  return newestFirst.map((r) => {
    // A non-cycle set wasn't done against any program's max, so it shows none.
    const tm = r.program === NON_CYCLE_PROGRAM ? null : tmAtTime.find(r.lift, r.date);
    // A bodyweight lift's max is total load, so its set is weighed against it as a total (#2976).
    const tmPercent = tm !== null ? Math.round((loggedTotalLoad(r) / tm.weight) * 1000) / 10 : null;
    return { ...r, tmAtTime: tm?.weight ?? null, tmUnit: tm?.unit ?? null, tmPercent, isPR: prIds.has(r.id) };
  });
}

/** The lifts to filter by: each record's listed name, once, sorted. */
export function historyLifts(lifts: readonly string[], listing: (lift: string) => string): string[] {
  return Array.from(new Set(lifts.map(listing))).sort();
}

/**
 * The records Lift History shows for a search and a lift filter. The search matches, ignoring case,
 * the lift as stored, as listed or by catalog id, the date, the complex, or the notes. A search of
 * spaces alone still filters: it is matched as typed.
 */
export function filterLiftHistory<R extends LiftRecordResponse>(
  records: readonly R[],
  { search, lift }: { search: string; lift: string },
  listing: (lift: string) => string,
): R[] {
  const q = search.toLowerCase();
  return records.filter((r) => {
    if (lift && listing(r.lift) !== lift) return false;
    if (!q) return true;
    const matchesLift = [r.lift, listing(r.lift), liftIdFor(r.lift)].some((name) => name.toLowerCase().includes(q));
    return matchesLift || r.date.includes(q) || r.notes.toLowerCase().includes(q) || (r.complex?.toLowerCase().includes(q) ?? false);
  });
}

/**
 * What Lift History says when its search and lift filter hide every record (#2281), and what the
 * button that clears them says; no button when neither is set.
 */
export function noHistoryMatches(search: string, lift: string): { message: string; clear: string | null } {
  if (!search && !lift) return { message: 'No records match the current filters.', clear: null };
  const term = search.trim() ? `“${search.trim()}”` : 'the search';
  const message = search ? `No ${lift ? `${lift} ` : ''}records match ${term}.` : `No ${lift} records.`;
  const clear = search && lift ? 'Clear search and lift filter' : search ? 'Clear search' : 'Clear lift filter';
  return { message, clear };
}

/** One lift's training-max entries, newest first. */
export type TmTimelineGroup = { lift: string; entries: TrainingMaxHistoryEntryResponse[] };

/** TM Timeline: the entries grouped by listed lift, lifts in order, each lift's newest first. */
export function tmTimeline(
  entries: readonly TrainingMaxHistoryEntryResponse[],
  lift: string,
  listing: (lift: string) => string,
): TmTimelineGroup[] {
  const groups = new Map<string, TrainingMaxHistoryEntryResponse[]>();
  for (const e of entries) {
    const name = listing(e.lift);
    if (lift && name !== lift) continue;
    const group = groups.get(name);
    if (group) group.push(e);
    else groups.set(name, [e]);
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, es]) => ({ lift: name, entries: es.slice().sort((a, b) => b.date.localeCompare(a.date)) }));
}

/** A TM entry's source, as TM Timeline names it. */
export function tmSourceLabel(source: TrainingMaxHistoryEntryResponse['source']): string {
  return source === 'test' ? 'Test Week' : 'Program';
}

// The import prototype's wording (docs/mockups/import-macrocycle-assignment.html), plus
// "Status unknown" for history whose status nothing records (proposal decision 18).
export const STATUS_LABEL: Record<MacrocycleStatus, string> = {
  completed: 'Completed',
  overran: 'Ran past its length',
  abandoned: 'Unfinished',
  'in-progress': 'In progress',
  unknown: 'Status unknown',
};

/** A mark beside each status, so it isn't told by color alone. */
export const STATUS_MARK: Record<MacrocycleStatus | 'unset', string> = {
  completed: '✓',
  overran: '⏱',
  abandoned: '○',
  'in-progress': '▶',
  unknown: '–',
  unset: '?',
};

/** Where a macrocycle's sets came from, as the Macrocycles view names it. */
export const ORIGIN_LABEL: Record<MacrocycleOrigin, string> = {
  imported: 'Imported',
  live: 'Logged here',
  legacy: 'Earlier records',
  'non-cycle': 'Outside a macrocycle',
};

/**
 * `Complex: Row, Clean, Press, Front Squat, round 1` for a set done in a barbell complex, `null`
 * for an ordinary set, so history can say which complex and round a set belonged to (#1721). A
 * complex set whose round wasn't recorded reads `Complex: <name>`.
 */
export function complexTag(record: { complex?: string; complexRound?: number }): string | null {
  if (record.complex === undefined) return null;
  return record.complexRound === undefined
    ? `Complex: ${record.complex}`
    : `Complex: ${record.complex}, round ${record.complexRound}`;
}

/**
 * For each grouped set, by record id, the names of the other lifts of its group (#1746): those of
 * the same workout's sets with the same `setGroup`. `records` must hold every lift's sets, and
 * `nameOf` gives one name to each stored spelling of a lift.
 */
export function groupPartners(
  records: readonly LiftRecordResponse[],
  nameOf: (lift: string) => string,
): Record<string, string[]> {
  const keyOf = (r: LiftRecordResponse) =>
    JSON.stringify([r.program, r.macrocycleNum, r.workoutNum, r.setGroup]);
  const members = new Map<string, Set<string>>();
  for (const r of records) {
    if (r.setGroup === undefined) continue;
    const key = keyOf(r);
    members.set(key, (members.get(key) ?? new Set()).add(nameOf(r.lift)));
  }
  const partners: Record<string, string[]> = {};
  for (const r of records) {
    if (r.setGroup === undefined) continue;
    const own = nameOf(r.lift);
    partners[r.id] = [...(members.get(keyOf(r)) ?? [])].filter((name) => name !== own);
  }
  return partners;
}

/**
 * What history says of a grouped or staged set, one line each, none for an ordinary set (#1746):
 * `Superset with Barbell Row, round 2`, `Drop set: then 185 × 6, 135 × 8`,
 * `Rest-pause: 185 × 8 + 3 + 2`. Stored weights are lbs; they are shown in `unit`, unlabelled.
 */
export function setStructureTags(
  record: LiftRecordResponse,
  partners: readonly string[],
  unit: WeightUnit,
): string[] {
  const tags: string[] = [];
  if (record.setGroup !== undefined) {
    const kind = GROUP_KIND_LABELS[groupKindOf(partners.length + 1)];
    const others = partners.length > 0 ? ` with ${partners.join(', ')}` : '';
    tags.push(`${kind}${others}, round ${record.setNum}`);
  }
  const { setStyle, stages } = record;
  // A bodyweight lift's stages are stored as added load, like its set: shown as totals (#2976).
  const weight = (lbs: number) =>
    displayWeight(
      loggedTotalLoad({
        weight: lbs,
        ...(record.loggedBodyWeight !== undefined && { loggedBodyWeight: record.loggedBodyWeight }),
      }),
      'lbs',
      unit,
    );
  if (stages?.length && setStyle === 'drop') {
    tags.push(`Drop set: then ${stages.map((s) => `${weight(s.weight)} × ${s.reps}`).join(', ')}`);
  }
  if (stages?.length && setStyle === 'rest_pause') {
    tags.push(`Rest-pause: ${weight(record.weight)} × ${[record, ...stages].map((s) => s.reps).join(' + ')}`);
  }
  return tags;
}
