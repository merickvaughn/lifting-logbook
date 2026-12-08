import { SAVED_GROUP_HEADER_MAP } from "@src/core/constants";
import { SpreadsheetCell } from "@src/core/models";
import { unescapeCsvFormula } from "../export/serializeExportCsv";
import { tableToObjects } from "./tableToObjects";

/** One row of `groups.csv` (#1742): a lift of the saved superset or circuit it names. */
export interface SavedGroupImportRow {
  group: string;
  /** The lift's 1-based position in the group. */
  position: number;
  lift: string;
}

const HEADER_OF = new Map(Object.entries(SAVED_GROUP_HEADER_MAP).map(([header, { key }]) => [key, header]));

/**
 * Reads `groups.csv` rows, as `parseComplexes` reads `complexes.csv`. A position that doesn't read
 * as a number is NaN, and text cells lose the apostrophe the export put in front of a formula
 * character, for `validateSavedGroupImport` to judge.
 */
export function parseSavedGroups(data: SpreadsheetCell[][]): SavedGroupImportRow[] {
  return tableToObjects(data, undefined).map((obj) => {
    const cell = (key: keyof SavedGroupImportRow): string => String(obj[HEADER_OF.get(key) ?? ""] ?? "").trim();
    // Trimmed again once the apostrophe is off, as `parseComplexes` does.
    const text = (key: keyof SavedGroupImportRow): string => unescapeCsvFormula(cell(key)).trim();
    const position = cell("position");
    return { group: text("group"), position: position === "" ? NaN : Number(position), lift: text("lift") };
  });
}
