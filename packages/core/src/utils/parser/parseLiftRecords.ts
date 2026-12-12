import {
  LEGACY_LIFT_RECORD_HEADERS,
  LIFT_RECORD_HEADER_MAP,
} from "@src/core/constants";
import { LiftRecord, SpreadsheetCell } from "@src/core/models";
import {
  LIFT_RECORD_COMPLEX_HEADER,
  LIFT_RECORD_EXPORT_TOKEN,
  LIFT_RECORD_GROUP_HEADER,
  LIFT_RECORD_HOLDS_MAX_HEADER,
  LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER,
  LIFT_RECORD_MODIFICATION_SEPARATOR,
  LIFT_RECORD_ROUND_HEADER,
  LIFT_RECORD_SET_STYLE_HEADER,
  LIFT_RECORD_STAGES_HEADER,
  LIFT_RECORD_MODIFICATION_AMOUNTS_HEADER,
  unescapeCsvFormula,
} from "../export/serializeExportCsv";
import { parseSetStyle, parseStages } from "../../services/sets/setStages";
import { isLiftRecordExport } from "../import/liftHistoryRows";
import { parseDateStringUTC, toUTCMidnight } from "../dates";
import { tableToObjects } from "./tableToObjects";

/** A field the Assign step reads as "the file doesn't say" when its cell is blank (#1253). */
export type AssignBlankField = "macrocycleNum" | "workoutNum" | "date";

/**
 * A parsed lift record. With `assign`, `blankFields` names the fields whose cell was blank or
 * whose column is missing, so a validator can tell them from a cell it couldn't read: both
 * parse to `NaN` or an invalid date, but only a blank one is left to the Assign step.
 *
 * With `assign`, an exported file's `Occurrence` cell is read into `occurrence` (`NaN` when it
 * can't be read), and its `Status` cell into `status`, trimmed and lower-cased (#1254, decision
 * 22). A blank cell leaves either absent. A file that isn't an export may have a `Status` column
 * of its own, so neither is read from one. Both headers match as `isLiftRecordExport` does,
 * trimmed and in any case. Its `Modifications` cell is read into `modifications` the same way
 * (#1308): the ids the export joined, which the importer checks against the account.
 *
 * In any file, optional `Complex` and `Round` columns are read into `complex` and `complexRound`
 * (#1494), matched trimmed and in any case. A blank `Complex` cell leaves both absent. An
 * optional `Holds Max?` column reads `true`, in any case, as `holdsMax` (#1578), and `false` or a
 * blank cell leaves it absent. Any other cell is kept as its text, which validation rejects. An
 * optional `Logged Body Weight` column is read as `loggedBodyWeight` (#1643), saying `Weight` is
 * the added load; a blank cell, or a file without the column, leaves it absent, so `Weight` is
 * the whole load. A cell that isn't a number reads as `NaN`, which validation rejects.
 *
 * In any file, optional `Group`, `Set Style` and `Stages` columns (#1738) are read into
 * `setGroup`, `setStyle` and `stages`. A blank cell leaves its field absent. A `Set Style` or
 * `Stages` cell that can't be read is kept as its text, which validation rejects.
 *
 * In any exported file, `Program`, `Lift` and `Notes` lose the apostrophe the export put in front
 * of a formula character (decision 22, `unescapeCsvFormula`).
 */
export type ParsedLiftRecord = LiftRecord & { blankFields?: readonly AssignBlankField[]; status?: string };

/** The export's `Status` column (decision 22). */
const STATUS_HEADER = "Status";
/** The export's `Modifications` column (decision 22). */
const MODIFICATIONS_HEADER = "Modifications";
/** The text fields the export escapes. */
const ESCAPED_FIELDS: ReadonlySet<string> = new Set(["program", "lift", "notes"]);

const ASSIGN_BLANK_FIELDS: ReadonlySet<string> = new Set<AssignBlankField>(["macrocycleNum", "workoutNum", "date"]);

/**
 * Converts a 2D array to an array of LiftRecord objects.
 *
 * With `assign`, a blank `Macrocycle #` or `Workout #` cell reads as `NaN`, the same as a
 * missing column, rather than `Number("")`'s 0: the Assign step reads either as "the file
 * doesn't say" (#1253), while 0 is a number a file can really use. Those fields and a blank
 * date are named in `blankFields`.
 *
 * In either mode, a blank `Reps` cell reads as `NaN`, so validation rejects the row: it's a set
 * never logged. An explicit 0 stays 0, a missed set (#1317).
 * @param {SpreadsheetCell[][]} data
 * @returns {ParsedLiftRecord[]}
 */

export function parseLiftRecords(
  data: SpreadsheetCell[][],
  options: { assign?: boolean } = {},
): ParsedLiftRecord[] {
  const headerMap = LIFT_RECORD_HEADER_MAP;
  const rawObjects = tableToObjects(data, undefined);
  // Trimmed, as tableToObjects keys each row (#1656).
  const headers = (data[0] ?? []).map((h) => String(h).trim());
  const isExport = isLiftRecordExport(headers);
  const exported = options.assign === true && isExport;
  const exportHeader = (name: string) =>
    exported ? headers.find((h) => h.trim().toLowerCase() === name.toLowerCase()) : undefined;
  const occurrenceHeader = exportHeader(LIFT_RECORD_EXPORT_TOKEN);
  const statusHeader = exportHeader(STATUS_HEADER);
  const modificationsHeader = exportHeader(MODIFICATIONS_HEADER);
  const anyHeader = (name: string) => headers.find((h) => h.trim().toLowerCase() === name.toLowerCase());
  const complexHeader = anyHeader(LIFT_RECORD_COMPLEX_HEADER);
  const roundHeader = anyHeader(LIFT_RECORD_ROUND_HEADER);
  const holdsMaxHeader = anyHeader(LIFT_RECORD_HOLDS_MAX_HEADER);
  const loggedBodyWeightHeader = anyHeader(LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER);
  const groupHeader = anyHeader(LIFT_RECORD_GROUP_HEADER);
  const setStyleHeader = anyHeader(LIFT_RECORD_SET_STYLE_HEADER);
  const stagesHeader = anyHeader(LIFT_RECORD_STAGES_HEADER);
  const modificationAmountsHeader = anyHeader(LIFT_RECORD_MODIFICATION_AMOUNTS_HEADER);
  return rawObjects.map((obj) => {
    const result: Record<string, unknown> = {};
    const blankFields: AssignBlankField[] = [];
    for (const header in headerMap) {
      const { key, type } = headerMap[header]!;
      // The canonical header wins; otherwise the first accepted alternate present.
      let value: unknown = obj[header];
      for (const alternate of LEGACY_LIFT_RECORD_HEADERS[header] ?? []) {
        if (value !== undefined) break;
        value = obj[alternate];
      }
      const blank = value === undefined || value === null || String(value).trim() === "";
      const assignBlank = options.assign === true && blank && ASSIGN_BLANK_FIELDS.has(key);
      if (assignBlank) blankFields.push(key as AssignBlankField);
      if (type === "number") {
        // A blank Reps cell is a set never logged, not 0 reps, so it reads as NaN and fails
        // validation; an explicit 0 is a missed set and stays (#1317).
        value = assignBlank || (blank && key === "reps") ? NaN : Number(value);
      }
      if (key === "date") {
        // Non-ISO date strings (the common case here -- CSV cells like
        // "12/16/2025") parse at LOCAL midnight, not UTC midnight (ECMA-262),
        // which lands on the WRONG UTC calendar day on any host ahead of UTC
        // (issue #894) -- toUTCMidnight alone only fixes the time-of-day
        // component, not which day it truncates to. parseDateStringUTC parses
        // the string as UTC explicitly, so the calendar day always matches
        // what the cell says regardless of host timezone; toUTCMidnight
        // remains as belt-and-suspenders for any input shape it falls back to
        // `new Date(value)` for. The natural key / public id /
        // SkippedRecord.naturalKey all encode this date as a UTC calendar day
        // and reconstruct UTC midnight when parsing a key back apart, so
        // normalizing here keeps every ingest path agreeing on the same
        // calendar day regardless of the parsing host's timezone (issue #884).
        value = toUTCMidnight(parseDateStringUTC(String(value ?? "")));
      }
      // A file with no Notes column says nothing about notes, as a blank cell does (#2008).
      if (key === "notes" && (value === undefined || value === null)) value = "";
      if (isExport && ESCAPED_FIELDS.has(key) && typeof value === "string") {
        value = unescapeCsvFormula(value);
      }
      result[key] = value;
    }
    if (blankFields.length > 0) result.blankFields = blankFields;
    const cell = (header: string | undefined) =>
      header === undefined ? "" : String(obj[header] ?? "").trim();
    const occurrence = cell(occurrenceHeader);
    if (occurrence !== "") result.occurrence = Number(occurrence);
    const status = cell(statusHeader).toLowerCase();
    if (status !== "") result.status = status;
    const modifications = cell(modificationsHeader)
      .split(LIFT_RECORD_MODIFICATION_SEPARATOR)
      .map((id) => id.trim())
      .filter((id) => id !== "");
    if (modifications.length > 0) result.modifications = modifications;
    // Any file, not only an export, can say a set was done in a complex (#1494). A round is read
    // only beside a complex; one that isn't a number reads as NaN, which validation rejects.
    const complex = cell(complexHeader);
    if (complex !== "") {
      result.complex = isExport ? unescapeCsvFormula(complex) : complex;
      const round = cell(roundHeader);
      if (round !== "") result.complexRound = Number(round);
    }
    // TRUE holds the max; FALSE or blank moves it. Any other cell is kept as written, so
    // validation rejects the row rather than reading it as moving the max.
    const holdsMax = cell(holdsMaxHeader);
    if (holdsMax.toLowerCase() === "true") result.holdsMax = true;
    else if (holdsMax !== "" && holdsMax.toLowerCase() !== "false") result.holdsMax = holdsMax;
    // A number says `Weight` is the added load; blank says it is the whole load (#1643).
    const loggedBodyWeight = cell(loggedBodyWeightHeader);
    if (loggedBodyWeight !== "") result.loggedBodyWeight = Number(loggedBodyWeight);
    // A group label, and the stages past the first (#1738). A cell that can't be read is kept as
    // its text, so validation rejects the row rather than dropping what the file said.
    const group = cell(groupHeader);
    if (group !== "") result.setGroup = isExport ? unescapeCsvFormula(group) : group;
    const style = cell(setStyleHeader);
    if (style !== "") result.setStyle = parseSetStyle(style) ?? style;
    const stages = cell(stagesHeader);
    if (stages !== "") result.stages = parseStages(stages) ?? stages;
    // `id:amount` pairs (#2156). An amount that isn't a number reads as NaN, which the importer drops.
    const amounts = cell(modificationAmountsHeader);
    if (amounts !== "") {
      const parsed: Record<string, number> = {};
      for (const pair of amounts.split(LIFT_RECORD_MODIFICATION_SEPARATOR)) {
        const at = pair.lastIndexOf(":");
        if (at <= 0) continue;
        parsed[pair.slice(0, at).trim()] = Number(pair.slice(at + 1).trim());
      }
      if (Object.keys(parsed).length > 0) result.modificationAmounts = parsed;
    }
    return result as unknown as ParsedLiftRecord;
  });
}
