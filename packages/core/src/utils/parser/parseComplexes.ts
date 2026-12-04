import { COMPLEX_HEADER_MAP } from "@src/core/constants";
import { SpreadsheetCell } from "@src/core/models";
import { unescapeCsvFormula } from "../export/serializeExportCsv";
import { tableToObjects } from "./tableToObjects";

/** One row of `complexes.csv` (#1514): a component of the complex it names. */
export interface ComplexImportRow {
  complex: string;
  /** The component's 1-based position in the complex. */
  component: number;
  lift: string;
  reps: number;
  /** The complex's interval timing (#1556), each `null` when its cell is blank or absent. */
  workSeconds: number | null;
  restSeconds: number | null;
  rounds: number | null;
  /** The complex's own training max in lbs (#1571), `null` when blank or absent. */
  trainingMax: number | null;
}

/**
 * Reads `complexes.csv` rows. Numbers that don't read as numbers are NaN, and text cells lose the
 * apostrophe the export put in front of a formula character, for `validateComplexImport` to judge.
 * An optional number column (`number?`) that is blank, or missing from the file, is `null`.
 */
export function parseComplexes(data: SpreadsheetCell[][]): ComplexImportRow[] {
  return tableToObjects(data, undefined).map((obj) => {
    const result: Record<string, unknown> = {};
    for (const [header, { key, type }] of Object.entries(COMPLEX_HEADER_MAP)) {
      const value = obj[header];
      const blank = String(value ?? "").trim() === "";
      result[key] =
        type === "number?"
          ? blank
            ? null
            : Number(value)
          : type === "number"
            ? blank
              ? NaN
              : Number(value)
            : // Trimmed again once the apostrophe is off, as `parseCustomLifts` does.
              unescapeCsvFormula(String(value ?? "").trim()).trim();
    }
    return result as unknown as ComplexImportRow;
  });
}
