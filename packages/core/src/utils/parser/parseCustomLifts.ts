import { CUSTOM_LIFT_HEADER_MAP } from "@src/core/constants";
import { SpreadsheetCell } from "@src/core/models";
import { unescapeCsvFormula } from "../export/serializeExportCsv";
import { tableToObjects } from "./tableToObjects";

/**
 * One row of `custom-lifts.csv` (#1531), as read. `validateCustomLiftImport` judges each value, and
 * `customLiftInputOf` narrows a valid row to what the repository stores.
 */
export interface CustomLiftImportRow {
  name: string;
  classification: string;
  patterns: string[];
  jointActions: string[];
  complexity: string;
  /** Null when the cell reads as neither TRUE nor FALSE. */
  isBodyweightComponent: boolean | null;
}

const list = (cell: string): string[] =>
  cell
    .split(";")
    .map((v) => v.trim().toLowerCase())
    .filter((v) => v !== "");

function bool(cell: string): boolean | null {
  const v = cell.toLowerCase();
  if (v === "" || v === "false" || v === "no" || v === "0") return false;
  if (v === "true" || v === "yes" || v === "1") return true;
  return null;
}

/**
 * Reads `custom-lifts.csv` rows. Lists split on `;`, and words are lower-cased, so a hand-typed
 * `Push; Vertical` reads as the export writes it. An empty `Complexity` is `simple` and an empty
 * `Bodyweight` is false, the values a lift created without them gets. The name loses the
 * apostrophe the export put in front of a formula character.
 */
export function parseCustomLifts(data: SpreadsheetCell[][]): CustomLiftImportRow[] {
  return tableToObjects(data, undefined).map((obj) => {
    const cell = (header: keyof typeof CUSTOM_LIFT_HEADER_MAP) => String(obj[header] ?? "").trim();
    return {
      // Trimmed again once the apostrophe is off, so `'<TAB>Squat` can't keep its whitespace past
      // the built-in-name check, which the custom-lift API runs on a trimmed name.
      name: unescapeCsvFormula(cell("Custom Lift")).trim(),
      classification: cell("Classification").toLowerCase(),
      patterns: list(cell("Patterns")),
      jointActions: list(cell("Joint Actions")),
      complexity: cell("Complexity").toLowerCase() || "simple",
      isBodyweightComponent: bool(cell("Bodyweight")),
    };
  });
}
