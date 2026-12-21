import { WeekType } from "@lifting-logbook/types";
import { LAST_SET_COLUMN_KEYS, LAST_SET_HEADERS, LIFTING_PROGRAM_SPEC_HEADER_MAP } from "@src/core/constants";
import { LiftingProgramSpec, SpreadsheetCell } from "@src/core/models";
import { readLastSetCells } from "../../services/sets/lastSetPlan";
import { parseGroupTiming } from "../../services/sets/groupTiming";
import { formatWarmUp, parseWarmUp, parseWarmUpBasis } from "../../services/sets/warmUp";
import { PROGRAM_GROUP_PATTERN } from "../../services/sets/programGroups";
import { LIFT_RECORD_MODIFICATION_SEPARATOR, unescapeCsvFormula } from "../export/serializeExportCsv";
import { tableToObjects } from "./tableToObjects";
import { storedActivation } from "../../timer/activation";

/** The header map's keys of the last-set columns (#1740), which the parser reads as one `lastSet`. */
const LAST_SET_KEYS: ReadonlySet<string> = new Set(Object.values(LAST_SET_COLUMN_KEYS));

/**
 * Reads a `Weight %` list (each set's weight as a share of the top set) as the single
 * decrement it implies. `1,.95,.9` is 0.05. NaN when the steps aren't even (or the list
 * isn't numbers), since one decrement can't represent it. A one-set list has no step: 0.
 */
function decrementFromWeightPct(raw: unknown): number {
  const pcts = String(raw ?? "").split(",").map((p) => Number(p.trim()));
  if (pcts.some((p) => isNaN(p))) return NaN;
  if (pcts.length < 2) return 0;
  const step = (pcts[0]! - pcts[pcts.length - 1]!) / (pcts.length - 1);
  const even = pcts.every((p, i) => Math.abs(pcts[0]! - i * step - p) < 1e-9);
  return even ? Math.round(step * 1e6) / 1e6 : NaN;
}

/** The text fields the export escapes (#1342). */
const ESCAPED_FIELDS: ReadonlySet<string> = new Set(["lift", "warmUpPct", "activation", "weekType"]);

/**
 * Converts a 2D array to an array of LiftingProgramSpec objects.
 * @param {SpreadsheetCell[][]} data
 * @returns {LiftingProgramSpec[]}
 */

export function parseLiftingProgramSpec(data: SpreadsheetCell[][]): LiftingProgramSpec[] {
  // Use header map from constants
  const headerMap = LIFTING_PROGRAM_SPEC_HEADER_MAP;
  // Convert using tableToObjects, then cast/convert types
  const rawObjects = tableToObjects(data, undefined);
  // A one-week program repeats a single block, so its sheet has no Week column: every row is week 1.
  // Trimmed, as tableToObjects keys each row (#1656).
  const headers = (data[0] ?? []).map((h) => String(h).trim());
  const hasWeekColumn = headers.includes("Week");
  const hasLoadPctColumn = headers.includes("Load %");
  const hasHoldsMaxColumn = headers.includes("Holds Max?");
  const hasGroupColumn = headers.includes("Group");
  const hasGroupTimingColumn = headers.includes("Group Timing");
  const hasModificationsColumn = headers.includes("Modifications");
  const hasAscendingColumn = headers.includes("Ascending?");
  const hasSetRepsColumn = headers.includes("Set Reps");
  const hasWarmUpOfColumn = headers.includes("Warm-Up Of");
  const hasLastSetColumn = headers.includes(LAST_SET_HEADERS.style);
  const useWeightPct = !headers.includes("WT Decrement %") && headers.includes("Weight %");
  const parsed = rawObjects.map((obj) => {
    const result: Record<string, unknown> = {};
    for (const header in headerMap) {
      const { key, type } = headerMap[header]!;
      // `Weight %` is in the header map so the column mapper and `applyColumnOverrides`
      // know it (#1401), but only the `useWeightPct` branch below may populate it: a
      // sheet carrying both columns keeps `WT Decrement %` as its decrement, and an
      // always-set `weightPct` would re-point that column's validation error at
      // `weightPct` (validateProgramSpecImport).
      if (key === "weightPct" || key === "warmUpBasis" || key === "loadPct" || key === "holdsMax" || key === "group" || key === "groupTiming" || key === "modifications" || key === "ascending" || key === "setReps" || LAST_SET_KEYS.has(key)) {
        continue;
      }
      let value: unknown = key === "week" && !hasWeekColumn ? 1 : obj[header];
      if (type === "number") {
        value = Number(value);
      } else if (type === "boolean|string") {
        if (value === "TRUE" || value === true) value = true;
        else if (value === "FALSE" || value === false) value = false;
        // else leave as string
      }
      if (ESCAPED_FIELDS.has(key) && typeof value === "string") value = unescapeCsvFormula(value);
      // A movement name or nothing (#973): an older export carries "compound", which is no movement.
      if (key === "activation" && typeof value === "string") value = storedActivation(value);
      result[key] = value;
    }
    // `Load %` (#1526): left out when the sheet has no such column, so an import keeps the
    // stored value; a blank cell is null, no load percentage. A fraction (`0.85`) as the other
    // percent columns are, or a sheet's percent cell (`85%`). Text that isn't a number stays NaN
    // for the validator to name.
    if (hasLoadPctColumn) {
      const raw = String(obj["Load %"] ?? "").trim();
      result.loadPct =
        raw === "" ? null : raw.endsWith("%") ? Number(raw.slice(0, -1)) / 100 : Number(raw);
    }
    // `Holds Max?` (#1527), read the same way: left out with no such column, so an import keeps the
    // stored value; a blank cell is null, a row that moves the max. TRUE or FALSE, as `AMRAP?` is,
    // in any case; anything else stays text for the validator to name.
    if (hasHoldsMaxColumn) {
      const cell = obj["Holds Max?"];
      const raw = String(cell ?? "").trim();
      result.holdsMax =
        typeof cell === "boolean" ? cell
        : raw === "" ? null
        : raw.toUpperCase() === "TRUE" ? true
        : raw.toUpperCase() === "FALSE" ? false
        : raw;
    }
    // `Group` (#1739), the same way: no column keeps the stored value and a blank cell is null, no
    // group. One letter in either case is stored uppercase; anything else stays as written for the
    // validator to name.
    if (hasGroupColumn) {
      const raw = String(obj["Group"] ?? "").trim();
      const upper = raw.toUpperCase();
      result.group = raw === "" ? null : PROGRAM_GROUP_PATTERN.test(upper) ? upper : raw;
    }
    // `Modifications` (#1539), the same way: no column keeps the stored list, and a blank cell is
    // [], none. Ids joined as a set's are, each trimmed, empties and repeats dropped.
    if (hasModificationsColumn) {
      const ids = String(obj["Modifications"] ?? "")
        .split(LIFT_RECORD_MODIFICATION_SEPARATOR)
        .map((id) => id.trim())
        .filter((id) => id !== "");
      result.modifications = [...new Set(ids)];
    }
    // `Ascending?` (#1819), read as `Holds Max?` is: no column keeps the stored value, a blank cell
    // is null (a descending row), TRUE or FALSE in any case, and anything else stays text for the
    // validator to name.
    if (hasAscendingColumn) {
      const cell = obj["Ascending?"];
      const raw = String(cell ?? "").trim();
      result.ascending =
        typeof cell === "boolean" ? cell
        : raw === "" ? null
        : raw.toUpperCase() === "TRUE" ? true
        : raw.toUpperCase() === "FALSE" ? false
        : raw;
    }
    // `Set Reps` (#1819): no column keeps the stored list, and a blank cell is null, `Reps` on every
    // set. Comma-separated, each entry trimmed; an entry that isn't a number is NaN for the
    // validator to name.
    if (hasSetRepsColumn) {
      const raw = String(obj["Set Reps"] ?? "").trim();
      result.setReps = raw === "" ? null : raw.split(",").map((entry) => Number(entry.trim() === "" ? NaN : entry.trim()));
    }
    // `Group Timing` (#2064), the same way: no column keeps the stored value and a blank cell is null,
    // an untimed group. Text that isn't a timing in bounds leaves `groupTimingProblem` for the
    // validator to name.
    if (hasGroupTimingColumn) {
      const raw = String(obj["Group Timing"] ?? "").trim();
      if (raw === "") result.groupTiming = null;
      else {
        const read = parseGroupTiming(raw);
        if ("timing" in read) result.groupTiming = read.timing;
        else result.groupTimingProblem = read.problem;
      }
    }
    // The last-set plan (#1740), from its six columns, the same way: no `Last Set` column keeps the
    // stored plan, and a row whose six cells are blank is null, no plan. A missing column of the
    // other five reads as a blank cell. Cells that don't make a plan leave `lastSetProblem` for the
    // validator to name.
    if (hasLastSetColumn) {
      const cell = (header: string) => String(obj[header] ?? "");
      const read = readLastSetCells({
        style: cell(LAST_SET_HEADERS.style),
        stages: cell(LAST_SET_HEADERS.stages),
        reps: cell(LAST_SET_HEADERS.reps),
        dropPct: cell(LAST_SET_HEADERS.dropPct),
        restSeconds: cell(LAST_SET_HEADERS.restSeconds),
        rule: cell(LAST_SET_HEADERS.rule),
      });
      if ("plan" in read) result.lastSet = read.plan;
      else result.lastSetProblem = read.problem;
    }
    // `Warm-Up %` (#2697), written as the database stores it (core formatWarmUp), so `40%×5` and
    // `40x5` are one value. Text that isn't a warm-up stays as written, with `warmUpProblem` for
    // the validator to name.
    {
      const raw = String(result.warmUpPct ?? "");
      const read = parseWarmUp(raw);
      if ("warmUp" in read) result.warmUpPct = formatWarmUp(read.warmUp);
      else {
        result.warmUpPct = raw;
        result.warmUpProblem = read.problem;
      }
    }
    // `Warm-Up Of` (#2697): no column keeps the stored value; a blank cell is the top set. Anything
    // else leaves `warmUpBasisProblem` for the validator to name.
    if (hasWarmUpOfColumn) {
      const raw = String(obj["Warm-Up Of"] ?? "");
      const basis = parseWarmUpBasis(raw);
      if (basis) result.warmUpBasis = basis;
      else result.warmUpBasisProblem = `Warm-Up Of must be top set, training max, or blank, not "${raw.trim()}"`;
    }
    if (useWeightPct) {
      result.weightPct = String(obj["Weight %"] ?? "");
      result.wtDecrementPct = decrementFromWeightPct(obj["Weight %"]);
    }
    return result as unknown as LiftingProgramSpec;
  });

  // Apply week-level weekType inheritance: blank rows inherit the first non-blank
  // value in the same week; an all-blank week defaults to 'training'.
  const isBlank = (v: WeekType | undefined): boolean => !v || (v as string) === '';
  const weekGroups = new Map<number, typeof parsed>();
  for (const row of parsed) {
    const grp = weekGroups.get(row.week) ?? [];
    grp.push(row);
    weekGroups.set(row.week, grp);
  }
  for (const rows of weekGroups.values()) {
    const firstNonBlank = rows.find((r) => !isBlank(r.weekType))?.weekType ?? 'training';
    for (const r of rows) {
      if (isBlank(r.weekType)) r.weekType = firstNonBlank as WeekType;
    }
  }

  // Sort by offset, then order
  parsed.sort((a, b) => {
    if (a.offset !== b.offset) {
      return a.offset - b.offset;
    }
    return (a.order ?? 0) - (b.order ?? 0);
  });

  return parsed;
}
