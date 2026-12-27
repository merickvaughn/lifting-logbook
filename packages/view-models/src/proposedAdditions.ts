/**
 * Proposed additions (#2846, #2854): the lifter's list of lifts they might add to a program. These
 * shape the list for a screen; the web editor and, later, the mobile app show it the same way.
 */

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
 * entries naming no program, oldest first. An entry naming a program not in `programs` can't
 * happen (deleting a program clears its entries' program), so it isn't shown.
 */
export function proposedAdditionGroups<T extends Placed>(
  entries: readonly T[],
  programs: readonly { id: string; name: string }[],
): ProposedAdditionGroup<T>[] {
  const groups: ProposedAdditionGroup<T>[] = programs
    .map((p) => ({ program: { id: p.id, name: p.name }, entries: proposedAdditionsFor(entries, p.id) }))
    .filter((g) => g.entries.length > 0);
  const unplaced = orderProposedAdditions(
    entries.filter((e) => e.programId === null),
    null,
  );
  return unplaced.length > 0 ? [...groups, { program: null, entries: unplaced }] : groups;
}

/** An entry's line in a read-only list: its lift, then its day when it has one, as web shows it. */
export function proposedAdditionText(entry: { liftName: string; day: number | null }): string {
  return entry.day === null ? entry.liftName : `${entry.liftName}, Day ${entry.day}`;
}
