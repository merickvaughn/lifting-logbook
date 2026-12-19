import { ImportKind } from '@lifting-logbook/types';
import { SpreadsheetCell } from '../../models';
import {
  COMPLEX_HEADER_MAP,
  CUSTOM_LIFT_HEADER_MAP,
  LEGACY_LIFT_RECORD_HEADERS,
  LIFT_RECORD_HEADER_MAP,
  LIFT_RECORD_OPTIONAL_HEADER_MAP,
  LIFTING_PROGRAM_SPEC_HEADER_MAP,
  SAVED_GROUP_HEADER_MAP,
  DAY_GROUP_HEADER_MAP,
  EQUIPMENT_HEADER_MAP,
  TRAINING_MAX_HEADER_MAP,
} from '../../constants/schema';

/**
 * Per-destination map from field key → canonical CSV header.
 * Built by inverting the parser header maps.
 *
 * Strength-goals uses a transposed layout (no simple header row) so it is
 * excluded — passing `strength-goals` as destination is a no-op.
 */
const DESTINATION_KEY_TO_HEADER: Partial<Record<ImportKind, Map<string, string>>> = {
  'lift-records': invertHeaderMap({ ...LIFT_RECORD_HEADER_MAP, ...LIFT_RECORD_OPTIONAL_HEADER_MAP }),
  'training-maxes': invertHeaderMap(TRAINING_MAX_HEADER_MAP),
  'program-spec': invertHeaderMap(LIFTING_PROGRAM_SPEC_HEADER_MAP),
  'complexes': invertHeaderMap(COMPLEX_HEADER_MAP),
  'custom-lifts': invertHeaderMap(CUSTOM_LIFT_HEADER_MAP),
  'groups': invertHeaderMap(SAVED_GROUP_HEADER_MAP),
  'day-groups': invertHeaderMap(DAY_GROUP_HEADER_MAP),
  'equipment': invertHeaderMap(EQUIPMENT_HEADER_MAP),
};

function invertHeaderMap(map: Record<string, { key: string }>): Map<string, string> {
  const inv = new Map<string, string>();
  for (const [header, { key }] of Object.entries(map)) {
    inv.set(key, header);
  }
  return inv;
}

/** A field a column can be mapped to, and the header its parser reads it under. */
export interface ImportField {
  key: string;
  header: string;
}

/**
 * The fields `destination`'s columns can be mapped to: exactly the keys `applyColumnOverrides`
 * can rename a column to, so a field offered on Map columns is never one the commit drops
 * (#1603). Empty for strength goals, which have no header row.
 */
export function importFieldsForKind(destination: ImportKind): ImportField[] {
  return [...(DESTINATION_KEY_TO_HEADER[destination] ?? new Map<string, string>())].map(([key, header]) => ({
    key,
    header,
  }));
}

/**
 * Whether `destination`'s parser reads a column headed `header` as `fieldKey` as it is, so a
 * mapping to that field needs no rename. That's the canonical header or, for a lift record, one
 * of its accepted alternates (`Cycle #`), or an optional column's header in any case, as
 * `parseLiftRecords` finds those.
 */
export function readsHeaderAs(destination: ImportKind, header: string, fieldKey: string): boolean {
  const canonical = DESTINATION_KEY_TO_HEADER[destination]?.get(fieldKey);
  if (canonical === undefined) return false;
  if (header === canonical) return true;
  if (destination !== 'lift-records') return false;
  if (canonical in LIFT_RECORD_OPTIONAL_HEADER_MAP) return header.trim().toLowerCase() === canonical.toLowerCase();
  return (LEGACY_LIFT_RECORD_HEADERS[canonical] ?? []).includes(header);
}

/**
 * Apply user-supplied column overrides to a CSV table (in-place clone of row 0).
 *
 * `overrides` maps a **source CSV header** (as it appears in the uploaded file)
 * to a **destination field key** (e.g. `"lift"`, `"weight"`). This function
 * renames matching cells in row 0 to the canonical CSV header that the
 * destination's parser expects, so the parser sees a standard header row even
 * when the uploaded file uses non-standard column names.
 *
 * A source header mapped to `''` is a column the lifter unmapped: it's renamed to a blank
 * header, which no parser reads, so the column isn't read as whatever its header says (#1603).
 * An unknown field key is skipped.
 *
 * Returns a new table reference only when row 0 is modified; returns the
 * original table unchanged otherwise.
 */
export function applyColumnOverrides(
  table: SpreadsheetCell[][],
  overrides: Record<string, string>,
  destination: ImportKind,
): SpreadsheetCell[][] {
  const keyToHeader = DESTINATION_KEY_TO_HEADER[destination];
  if (!keyToHeader || Object.keys(overrides).length === 0) return table;

  const headerRow = table[0];
  if (!headerRow) return table;

  // Build: sourceHeader → canonicalHeader, skipping unknown field keys.
  const renames = new Map<string, string>();
  for (const [sourceHeader, fieldKey] of Object.entries(overrides)) {
    const canonical = fieldKey === '' ? '' : keyToHeader.get(fieldKey);
    if (canonical !== undefined && canonical !== sourceHeader) {
      renames.set(sourceHeader, canonical);
    }
  }
  if (renames.size === 0) return table;

  // Matched trimmed: the column mapper reports each header trimmed, and the wizard keys its
  // overrides by that, so ` Wt` in a file written `a, b, c` is sent as `Wt` (#1603).
  const newHeader: SpreadsheetCell[] = headerRow.map((cell) => {
    const s = String(cell ?? '').trim();
    return renames.has(s) ? renames.get(s)! : cell;
  });

  return [newHeader, ...table.slice(1)];
}
