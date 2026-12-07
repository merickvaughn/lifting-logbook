/** The fields of a program row its group is read from (#1739). */
export interface GroupedRow {
  week: number;
  offset: number;
  group?: string | null | undefined;
}

/** A group a day plans with only one row, which {@link singletonGroups} reports. */
export interface SingletonGroup {
  week: number;
  offset: number;
  group: string;
  /** The position of the group's one row in the rows given, from 0. */
  index: number;
  /** Why it is refused, naming the day, for the import's error and the API's 400. */
  message: string;
}

/**
 * The groups each day of a program plans with fewer than two rows (#1739). Rows of one day (the
 * same `week` and `offset`) with the same `group` form a group: two make a superset and three or
 * more a circuit, so one row on its own is no group. The program-spec import and the custom-program
 * API both refuse these. A day is named as the program editor numbers a program's days from its
 * offsets, and by the offset a spec file gives.
 */
export function singletonGroups(rows: readonly GroupedRow[]): SingletonGroup[] {
  const groups = new Map<string, { week: number; offset: number; group: string; index: number; count: number }>();
  rows.forEach(({ week, offset, group }, index) => {
    if (!group) return;
    const key = `${week}|${offset}|${group}`;
    const seen = groups.get(key);
    if (seen) seen.count += 1;
    else groups.set(key, { week, offset, group, index, count: 1 });
  });
  return [...groups.values()]
    .filter(({ count }) => count === 1)
    .map(({ week, offset, group, index }) => ({
      week,
      offset,
      group,
      index,
      message:
        `Week ${week}, Day ${offset + 1} (offset ${offset}): group ${group} has only one lift. ` +
        "A group needs two or more: two make a superset, three or more a circuit.",
    }));
}
