import { PROPOSED_ADDITION_LIMITS } from '@lifting-logbook/types/values';

/**
 * Proposed additions (#2846, #2854): the lifter's list of lifts they might add to a program. These
 * shape the list for a screen; the web editor and the mobile app (#2881) show it the same way.
 */

/** What either app says when the list is full, before asking the API or after it refuses. */
export const PROPOSED_ADDITIONS_FULL = `You can keep up to ${PROPOSED_ADDITION_LIMITS.MAX_ENTRIES} proposed additions. Remove one to add another.`;

/**
 * What a failed change says, in words the lifter can act on (#2854): the API's refusals by their
 * fixed words, anything else as a connection problem. `err` is the API client's error, read by its
 * `status` and `message` so this package needn't depend on the client.
 */
export function proposedAdditionError(err: unknown, action: string): string {
  if (proposedAdditionGone(err)) {
    return 'That lift is no longer in your proposed additions. It may have been removed on another device.';
  }
  const refused = err instanceof Error && (err as Error & { status?: unknown }).status === 400;
  if (refused) {
    // Anchored to each message's fixed words, since the names they quote are the lifter's own.
    if (/^You can keep up to \d+ proposed additions$/.test(err.message)) return PROPOSED_ADDITIONS_FULL;
    if (/' has no day \d+$/.test(err.message)) {
      return 'That program has no such day. Save the program first, or pick another day or none.';
    }
    if (/' is not one of your programs$/.test(err.message)) return 'That program no longer exists. Pick another, or none.';
    if (/' is not a lift$/.test(err.message)) return 'That lift no longer exists. Pick another.';
  }
  return `Couldn’t ${action}. Check your connection and try again.`;
}

/** Whether a change failed because its entry no longer exists (removed on another device: 404). */
export function proposedAdditionGone(err: unknown): boolean {
  return err instanceof Error && (err as Error & { status?: unknown }).status === 404;
}

/** The fields of a proposed addition the ordering reads. */
type Placed = { programId: string | null; day: number | null; createdAt: string };

/** Oldest first, so a new entry goes to the end of its group. */
const byCreated = (a: Placed, b: Placed): number => a.createdAt.localeCompare(b.createdAt);

/**
 * The list as the program editor shows it: entries naming `programId` first, by day (those with no
 * day after the days), then every other entry, oldest first. With no program open, oldest first.
 */
export function orderProposedAdditions<T extends Placed>(entries: readonly T[], programId: string | null): T[] {
  const mine = programId === null ? [] : entries.filter((e) => e.programId === programId);
  const rest = entries.filter((e) => !mine.includes(e));
  const byDay = (a: T, b: T): number => (a.day ?? Infinity) - (b.day ?? Infinity) || byCreated(a, b);
  return [...mine.sort(byDay), ...rest.sort(byCreated)];
}

/** The entries naming `programId`, by day, those with no day last: a program's read-only list. */
export function proposedAdditionsFor<T extends Placed>(entries: readonly T[], programId: string): T[] {
  return orderProposedAdditions(
    entries.filter((e) => e.programId === programId),
    programId,
  );
}

/** One program's entries, or (`program` null) the entries naming no program. */
export type ProposedAdditionGroup<T> = { program: { id: string; name: string } | null; entries: T[] };

/**
 * The whole list grouped for a screen with no program open (the mobile app, #2881): each program
 * with entries, in the order given, its entries as `proposedAdditionsFor` lists them, then the
 * entries naming no program, oldest first. An entry naming a program not in `programs` (deleted
 * between reading the entries and reading the programs) is grouped under "A deleted program", as
 * web names it, so it stays visible and can be removed.
 */
export function proposedAdditionGroups<T extends Placed>(
  entries: readonly T[],
  programs: readonly { id: string; name: string }[],
): ProposedAdditionGroup<T>[] {
  const known = new Set(programs.map((p) => p.id));
  const deleted = [
    ...new Set(entries.flatMap((e) => (e.programId !== null && !known.has(e.programId) ? [e.programId] : []))),
  ].map((id) => ({ id, name: 'A deleted program' }));
  const groups: ProposedAdditionGroup<T>[] = [...programs, ...deleted]
    .map((p) => ({ program: { id: p.id, name: p.name }, entries: proposedAdditionsFor(entries, p.id) }))
    .filter((g) => g.entries.length > 0);
  const unplaced = orderProposedAdditions(
    entries.filter((e) => e.programId === null),
    null,
  );
  return unplaced.length > 0 ? [...groups, { program: null, entries: unplaced }] : groups;
}

/** A lift an entry can name: what the API stores (a catalog name or a custom lift's id) and its name. */
export type ProposedLiftChoice = { value: string; label: string };

/**
 * The lifts an entry can name, as web's program editor offers them: every catalog lift, then the
 * lifter's custom lifts that aren't deleted, by id.
 */
export function proposedLiftChoices(
  catalogNames: readonly string[],
  customLifts: readonly { id: string; name: string; archivedAt?: string | null }[],
): ProposedLiftChoice[] {
  return [
    ...catalogNames.map((name) => ({ value: name, label: name })),
    ...customLifts.filter((l) => !l.archivedAt).map((l) => ({ value: l.id, label: l.name })),
  ];
}

/**
 * The choices whose name holds every word of `query`, in any order and case, at most `limit`: a
 * lift picker's matches on a phone, where the whole catalog is too long to scroll. An empty query
 * matches nothing, so the picker shows nothing until the lifter types.
 */
export function matchingLifts(
  choices: readonly ProposedLiftChoice[],
  query: string,
  limit: number,
): ProposedLiftChoice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return choices.filter((c) => words.every((w) => c.label.toLowerCase().includes(w))).slice(0, limit);
}

/**
 * The days an entry naming a saved custom program can take: each distinct day offset in its rows,
 * stored as offset plus one (#2853) and named by that number, as the lists of entries name them.
 */
export function savedProgramDays(specs: readonly { offset: number }[]): number[] {
  return [...new Set(specs.map((s) => s.offset + 1))].sort((a, b) => a - b);
}

/** An entry's line in a read-only list: its lift, then its day when it has one, as web shows it. */
export function proposedAdditionText(entry: { liftName: string; day: number | null }): string {
  return entry.day === null ? entry.liftName : `${entry.liftName}, Day ${entry.day}`;
}
