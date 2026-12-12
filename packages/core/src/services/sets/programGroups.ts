import type { GroupTiming } from "@lifting-logbook/types";
import { timesLoneLift } from "./groupTiming";

/**
 * A program row's group (#1739): one letter, A to Z. The spec parser uppercases a lone letter
 * before testing it, and the database's CHECK on `custom_program_spec` holds the same rule.
 */
export const PROGRAM_GROUP_PATTERN = /^[A-Z]$/;

/** A group's kind by its size: two lifts are a superset, three or more a circuit (#1739, #1742). */
export type GroupKind = "superset" | "circuit";

/** What a group of `lifts` lifts is called: two make a superset and three or more a circuit. */
export function groupKindOf(lifts: number): GroupKind {
  return lifts <= 2 ? "superset" : "circuit";
}

/** A group kind as the lifter reads it. */
export const GROUP_KIND_LABELS: Readonly<Record<GroupKind, string>> = { superset: "Superset", circuit: "Circuit" };

/** The fields of a program row its group is read from (#1739). */
export interface GroupedRow {
  week: number;
  offset: number;
  group?: string | null | undefined;
  /** The row's group timing (#2150): only its `kind` matters here. */
  groupTiming?: Pick<GroupTiming, "kind"> | null | undefined;
}

/** A group a day plans with only one row, which {@link singletonGroups} reports. */
export interface SingletonGroup {
  week: number;
  offset: number;
  group: string;
  /** The position of the group's one row in the rows given, from 0. */
  index: number;
  /** Why it is refused, naming the day by its week and offset, for the import's error and the API's 400. */
  message: string;
}

/**
 * The groups each day of a program plans with fewer than two rows (#1739). Rows of one day (the
 * same `week` and `offset`) with the same `group` form a group: two make a superset and three or
 * more a circuit, so one row on its own is no group. The program-spec import and the custom-program
 * API both refuse these. A day is named by its week and offset, the two columns a spec file has;
 * the program editor numbers its days by position instead, so it writes its own message.
 *
 * A row with a work/rest timing (#2150) may be a group on its own: that timing times one lift as
 * well as several, so a group of one is kept for it. Every row of a group gives the same timing
 * (`groupTimingConflicts`), so the lone row's own timing decides.
 */
export function singletonGroups(rows: readonly GroupedRow[]): SingletonGroup[] {
  const groups = new Map<string, { week: number; offset: number; group: string; index: number; count: number }>();
  rows.forEach(({ week, offset, group, groupTiming }, index) => {
    if (!group || timesLoneLift(groupTiming)) return;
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
        `Week ${week}, offset ${offset}: group ${group} has only one lift. ` +
        "A group needs two or more: two make a superset, three or more a circuit.",
    }));
}
