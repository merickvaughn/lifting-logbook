import type { TrainingMaxHistoryEntryResponse } from '@lifting-logbook/types';

/**
 * Settings → Training Maxes' Training Max History, the same on web and mobile (#3163): which
 * entries a filter keeps, the lifts to filter by, the entries by month, and what a failed mark says.
 */

export type MaxHistoryFilter = 'pr' | 'test' | 'goalMet';

export const MAX_HISTORY_FILTERS: readonly { filter: MaxHistoryFilter; label: string }[] = [
  { filter: 'pr', label: 'PRs' },
  { filter: 'test', label: 'Test Week' },
  { filter: 'goalMet', label: 'Goal Met' },
];

/** The lifts the history names, each once, in alphabetical order. */
export function maxHistoryLifts(
  entries: readonly TrainingMaxHistoryEntryResponse[],
  listing: (lift: string) => string,
): string[] {
  return Array.from(new Set(entries.map((e) => listing(e.lift)))).sort();
}

/** The entries every chosen filter keeps, and only the chosen lift's when one is chosen. */
export function filterMaxHistory(
  entries: readonly TrainingMaxHistoryEntryResponse[],
  filters: ReadonlySet<MaxHistoryFilter>,
  lift: string,
  listing: (lift: string) => string,
): TrainingMaxHistoryEntryResponse[] {
  let list = [...entries];
  if (lift) list = list.filter((e) => listing(e.lift) === lift);
  if (filters.has('pr')) list = list.filter((e) => e.isPR);
  if (filters.has('test')) list = list.filter((e) => e.source === 'test');
  if (filters.has('goalMet')) list = list.filter((e) => e.goalMet);
  return list;
}

/** The entries by month (`YYYY-MM`), the newest month first, each month in the given order. */
export function maxHistoryByMonth(
  entries: readonly TrainingMaxHistoryEntryResponse[],
): [string, TrainingMaxHistoryEntryResponse[]][] {
  const groups = new Map<string, TrainingMaxHistoryEntryResponse[]>();
  for (const e of entries) {
    const key = e.date.slice(0, 7);
    const group = groups.get(key) ?? [];
    group.push(e);
    groups.set(key, group);
  }
  return Array.from(groups.entries()).sort((a, b) => b[0].localeCompare(a[0]));
}

/** What the source column says: a test week's max, or one a new macrocycle set. */
export function maxHistorySource(entry: Pick<TrainingMaxHistoryEntryResponse, 'source'>): string {
  return entry.source === 'test' ? 'Test' : 'Program';
}

/** What a failed PR or goal-met mark says (#1889). */
export function maxHistoryMarkError(
  entry: Pick<TrainingMaxHistoryEntryResponse, 'isPR' | 'goalMet' | 'date'>,
  lift: string,
  mark: 'pr' | 'goalMet',
): string {
  const which = `${lift} on ${entry.date}`;
  if (mark === 'pr') {
    return entry.isPR ? `Couldn't remove the PR flag from ${which}. Try again.` : `Couldn't mark ${which} as a PR. Try again.`;
  }
  return `Couldn't ${entry.goalMet ? 'unmark goal met for' : 'mark goal met for'} ${which}. Try again.`;
}

export const MAX_HISTORY_EMPTY =
  'No history yet. History entries are recorded each time a new macrocycle starts or maxes are recalculated.';
