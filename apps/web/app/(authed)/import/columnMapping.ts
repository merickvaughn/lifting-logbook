import { importFieldsForKind, readsHeaderAs } from '@lifting-logbook/core';
import type { ColumnMapping, ImportKind } from '@lifting-logbook/types';

/** A field Map columns offers, labelled with the header its parser reads. */
type FieldOption = { key: string; label: string };

/**
 * The fields a column of `kind` can be mapped to. Taken from the parsers' header maps, as
 * `applyColumnOverrides` is, so every field offered is one the commit can apply (#1603).
 */
export function fieldsForKind(kind: ImportKind): FieldOption[] {
  return importFieldsForKind(kind).map(({ key, header }) => ({ key, label: header }));
}

/**
 * `overrides` with the column `header` pointed at `field` (`''` to unmap it). The entry is moved
 * last, which makes it the latest choice: `effectiveColumnMappings` gives a field to the column
 * chosen for it last, so every change to a choice goes through here.
 */
export function withChoice(
  overrides: ReadonlyMap<string, string>,
  header: string,
  field: string,
): Map<string, string> {
  const next = new Map(overrides);
  next.delete(header);
  next.set(header, field);
  return next;
}

/**
 * Each Map columns row as the lifter now has it. `overrides` is keyed by the source column the
 * lifter re-pointed, so that row shows its choice. One column feeds one field, since the parser
 * reads only the last of two columns renamed to one header (#1603): a field the lifter has given a
 * column is taken from every other row showing it, the mapper's suggestion or an earlier choice.
 * The latest choice is the override inserted last (`withChoice`).
 */
export function effectiveColumnMappings(
  kind: ImportKind,
  mappings: readonly ColumnMapping[],
  overrides: ReadonlyMap<string, string>,
): ColumnMapping[] {
  const claimedBy = new Map<string, string>();
  for (const [header, field] of overrides) if (field !== '') claimedBy.set(field, header);
  return mappings.map((m) => {
    if (!m.sourceHeader) return m;
    const chosen = overrides.get(m.sourceHeader);
    const shown = chosen === undefined ? m : { ...m, destinationField: chosen, confidence: 1 };
    const claimant = shown.destinationField ? claimedBy.get(shown.destinationField) : undefined;
    if (claimant === undefined || claimant === m.sourceHeader) return shown;
    const label = fieldsForKind(kind).find((f) => f.key === shown.destinationField)?.label ?? shown.destinationField;
    return { ...shown, destinationField: '', confidence: 0, transformationNote: `${label} is read from ${claimant}` };
  });
}

/**
 * The column overrides the preview and commit send, from the rows `effectiveColumnMappings`
 * gives: every column whose mapping its header doesn't already give the parser, whether the mapper
 * suggested it or the lifter chose it. The API renames a column only by an override, so a
 * suggestion left out was shown as mapped and never read (#1603). An unmapped column whose header
 * the parser would read as a field anyway is sent as `''`, which stops the API reading it, unless
 * another column of the same name is mapped: overrides are keyed by header, so that would blank
 * both.
 */
export function columnRenames(kind: ImportKind, effective: readonly ColumnMapping[]): Record<string, string> {
  const fields = fieldsForKind(kind).map((f) => f.key);
  const mapped = new Set(effective.filter((m) => m.sourceHeader && m.destinationField).map((m) => m.sourceHeader));
  const renames: Record<string, string> = {};
  for (const m of effective) {
    if (!m.sourceHeader) continue;
    if (m.destinationField !== '') {
      if (fields.includes(m.destinationField) && !readsHeaderAs(kind, m.sourceHeader, m.destinationField)) {
        renames[m.sourceHeader] = m.destinationField;
      }
    } else if (!mapped.has(m.sourceHeader) && fields.some((f) => readsHeaderAs(kind, m.sourceHeader, f))) {
      renames[m.sourceHeader] = '';
    }
  }
  return renames;
}
