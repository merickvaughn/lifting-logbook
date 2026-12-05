import { importFieldsForKind, readsHeaderAs } from '@lifting-logbook/core';
import type { ColumnMapping, ImportKind } from '@lifting-logbook/types';

/** A field Map columns offers, labelled with the header its parser reads. */
export type FieldOption = { key: string; label: string };

/**
 * The fields a column of `kind` can be mapped to. Taken from the parsers' header maps, as
 * `applyColumnOverrides` is, so every field offered is one the commit can apply (#1603).
 */
export function fieldsForKind(kind: ImportKind): FieldOption[] {
  return importFieldsForKind(kind).map(({ key, header }) => ({ key, label: header }));
}

/**
 * Each Map columns row as the lifter now has it. `overrides` is keyed by the source column the
 * lifter re-pointed, so that row shows its choice. One column feeds one field, since the parser
 * reads only the last of two columns renamed to one header (#1603): a field the lifter has given a
 * column is taken from every other row showing it, the mapper's suggestion or an earlier choice.
 * The latest choice is the override inserted last, so a caller moves a changed entry to the end.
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
 * The column overrides the preview and commit send: every column whose mapping its header doesn't
 * already give the parser, whether the mapper suggested it or the lifter chose it. The API renames
 * a column only by an override, so a suggestion left out was shown as mapped and never read
 * (#1603). A column the mapper suggested a field for and that is now unmapped, by the lifter or
 * because another column took its field, is sent as `''`, which stops the API reading it.
 * `mappings` is the server's, row for row with `effective`. A kind with no fields to rename to,
 * strength goals, sends none, as the API would apply none.
 */
export function columnRenames(
  kind: ImportKind,
  mappings: readonly ColumnMapping[],
  effective: readonly ColumnMapping[],
): Record<string, string> {
  const fields = new Set(fieldsForKind(kind).map((f) => f.key));
  const renames: Record<string, string> = {};
  if (fields.size === 0) return renames;
  effective.forEach((m, i) => {
    if (!m.sourceHeader) return;
    if (m.destinationField !== '') {
      if (fields.has(m.destinationField) && !readsHeaderAs(kind, m.sourceHeader, m.destinationField)) {
        renames[m.sourceHeader] = m.destinationField;
      }
    } else if (mappings[i]?.destinationField) {
      renames[m.sourceHeader] = '';
    }
  });
  return renames;
}
