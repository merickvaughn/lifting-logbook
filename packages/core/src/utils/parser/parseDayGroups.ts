import { DAY_GROUP_HEADER_MAP } from "@src/core/constants";
import { SpreadsheetCell } from "@src/core/models";
import { unescapeCsvFormula } from "../export/serializeExportCsv";
import { tableToObjects } from "./tableToObjects";

/** A member of a `day-groups.csv` group: a lift, and which of the day's rows of it (1-based). */
export interface DayGroupImportMember {
  lift: string;
  /** 1 for the day's first row of the lift. A blank cell reads as 1; one that isn't a number, NaN. */
  occurrence: number;
}

/** One row of `day-groups.csv` (#1845): a program-day group, its day's offset and its members in order. */
export interface DayGroupImportRow {
  offset: number;
  members: DayGroupImportMember[];
}

const OFFSET_HEADER = Object.entries(DAY_GROUP_HEADER_MAP).find(([, { key }]) => key === "offset")?.[0] ?? "Day Offset";
const LIFT_HEADER = /^Lift (\d+)$/;

/**
 * Reads `day-groups.csv` rows, as `parseSavedGroups` reads `groups.csv`. A member is a `Lift N`
 * column with its `Occurrence N`, in N's order; a pair with both cells blank is no member, so a
 * group of two leaves the later columns empty. Every `Lift N` column is read, past the ten the
 * header map names too, so a group of more than ten is refused for its size rather than cut short.
 * A number that doesn't read as one is NaN, and a lift loses the apostrophe the export put in front
 * of a formula character, for `validateDayGroupImport` to judge.
 */
export function parseDayGroups(data: SpreadsheetCell[][]): DayGroupImportRow[] {
  return tableToObjects(data, undefined).map((obj) => {
    const cell = (header: string): string => String(obj[header] ?? "").trim();
    const numbers = Object.keys(obj)
      .map((header) => LIFT_HEADER.exec(header)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number)
      .sort((a, b) => a - b);
    const members: DayGroupImportMember[] = [];
    for (const n of numbers) {
      const lift = unescapeCsvFormula(cell(`Lift ${n}`)).trim();
      const occurrence = cell(`Occurrence ${n}`);
      if (lift === "" && occurrence === "") continue;
      members.push({ lift, occurrence: occurrence === "" ? 1 : Number(occurrence) });
    }
    const offset = cell(OFFSET_HEADER);
    return { offset: offset === "" ? NaN : Number(offset), members };
  });
}
