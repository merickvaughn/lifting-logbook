import type { EquipmentItem } from "@lifting-logbook/types";
import { EQUIPMENT_ITEMS } from "@lifting-logbook/types/values";
import { EQUIPMENT_HEADER_MAP } from "@src/core/constants";
import { SpreadsheetCell } from "@src/core/models";
import { unescapeCsvFormula } from "../export/serializeExportCsv";
import { tableToObjects } from "./tableToObjects";

/** One row of `equipment.csv` (#2287): a checklist item, and whether the lifter has it. */
export interface EquipmentImportRow {
  /** The item as the file writes it, for an error to quote. */
  written: string;
  /** Undefined when `written` names no checklist item. */
  item: EquipmentItem | undefined;
  /** Undefined when the cell isn't a yes or a no. */
  have: boolean | undefined;
}

const HEADER_OF = new Map(Object.entries(EQUIPMENT_HEADER_MAP).map(([header, { key }]) => [key, header]));
const ITEM_OF = new Map(
  EQUIPMENT_ITEMS.flatMap(({ id, label }) => [
    [id, id],
    [label.toLowerCase(), id],
  ]),
);
// Spreadsheets write a ticked cell as TRUE.
const HAVE_OF = new Map([
  ["yes", true],
  ["y", true],
  ["true", true],
  ["no", false],
  ["n", false],
  ["false", false],
]);

/**
 * Reads `equipment.csv` rows. An item is read by its label or its id, ignoring case, and `Have` as
 * yes or no. Neither is judged here: `validateEquipmentImport` reports what didn't read.
 */
export function parseEquipment(data: SpreadsheetCell[][]): EquipmentImportRow[] {
  return tableToObjects(data, undefined).map((obj) => {
    const cell = (key: string): string => unescapeCsvFormula(String(obj[HEADER_OF.get(key) ?? ""] ?? "").trim()).trim();
    const written = cell("equipment");
    return { written, item: ITEM_OF.get(written.toLowerCase()), have: HAVE_OF.get(cell("have").toLowerCase()) };
  });
}
