import type { ColumnMapping, ImportKind } from '@lifting-logbook/types';
import { columnRenames, effectiveColumnMappings, fieldsForKind } from './columnMapping';

/**
 * What the import wizard's Map columns step shows and checks (#991), from the server's mappings
 * and the lifter's overrides.
 */
export interface ColumnModel {
  /**
   * Each row as the lifter now has it. Every override is keyed by the source column header it
   * re-points, which is what `applyColumnOverrides` renames. A required field the file has no
   * column for is never a key: its row picks a source column instead (#1442).
   */
  effectiveMappings: ColumnMapping[];
  /** Whether row `i`'s required field is supplied. */
  requirementMet: (m: ColumnMapping, i: number) => boolean;
  allRequiredMapped: boolean;
  /** The column now feeding `field`, which is what that field's row shows as chosen. */
  chosenSourceFor: (field: string) => string;
  /** The columns a required field's row may offer. */
  availableSourceHeaders: (field: string) => string[];
  /** The column now feeding a sourceless required row: its own field, or one that stands in for it. */
  supplierFor: (m: ColumnMapping) => { header: string; field: string } | undefined;
  /**
   * What the previews after this step and the commit send as `overrides`: every mapping Map
   * columns shows, suggested or chosen, that the column's header doesn't already give the parser,
   * and '' for an unmapped column the parser would read anyway. Lifter choices alone left a
   * suggestion like `Wt` → Weight shown as mapped and never read (#1603). A standard file sends
   * none, so the first preview, which had no overrides, stands and Review doesn't preview again.
   */
  overridesRecord: Record<string, string>;
}

/** A destination field as Map columns names it, for a row that has no source header to show. */
export function fieldLabel(kind: ImportKind, key: string): string {
  return fieldsForKind(kind).find((f) => f.key === key)?.label ?? key;
}

export function columnModel(
  destination: ImportKind | null,
  serverMappings: readonly ColumnMapping[] | null,
  overrides: ReadonlyMap<string, string>,
): ColumnModel {
  const effectiveMappings = destination ? effectiveColumnMappings(destination, serverMappings ?? [], overrides) : [];

  // The destination fields a real column in the file now feeds.
  const suppliedFields = new Set(
    effectiveMappings.filter((m) => m.sourceHeader && m.destinationField).map((m) => m.destinationField),
  );

  // A required mapping naming a column of the file is met when that column feeds a field. A
  // required field the file has no column for is met only once a real column is pointed at it —
  // or at a field that stands in for it, a program spec's drop being either `WT Decrement %` or
  // `Weight %`. Until #1442 that second kind was met by any choice at all on its row, which
  // supplied nothing and was dropped again before the commit. Both kinds are judged against the
  // field the server required the row for, not whatever the row's column now points at:
  // re-pointing a required column elsewhere leaves that field unsupplied, however it is reached
  // (#1449).
  const requirementMet = (m: ColumnMapping, i: number): boolean => {
    const required = serverMappings?.[i]?.destinationField ?? m.destinationField;
    if (m.sourceHeader && required === '') return m.destinationField !== '' && m.confidence > 0;
    return suppliedFields.has(required) || (m.satisfiedBy ?? []).some((f) => suppliedFields.has(f));
  };

  // The file's own column headers, offered on a required field's row so the lifter can say which
  // of them holds it. Deduplicated: a file may repeat a header.
  const sourceHeaders = [...new Set((serverMappings ?? []).map((m) => m.sourceHeader).filter((h) => h !== ''))];

  return {
    effectiveMappings,
    requirementMet,
    allRequiredMapped: effectiveMappings.every((m, i) => !m.required || requirementMet(m, i)),
    // Read from the rows as shown, not the overrides, which keep a choice another column has
    // since taken (#1603).
    chosenSourceFor: (field) =>
      effectiveMappings.find((m) => m.sourceHeader && m.destinationField === field)?.sourceHeader ?? '',
    // The file's own columns, less any the lifter has pointed at something else that it still
    // feeds. Offering a claimed column would overwrite that claim on the next pick, silently
    // emptying the row that made it — one column feeds one field.
    availableSourceHeaders: (field) =>
      sourceHeaders.filter((h) => {
        const shown = effectiveMappings.find((m) => m.sourceHeader === h)?.destinationField ?? '';
        return !overrides.has(h) || shown === '' || shown === field;
      }),
    supplierFor: (m) => {
      const wanted = [m.destinationField, ...(m.satisfiedBy ?? [])];
      const hit = effectiveMappings.find((o) => o.sourceHeader && wanted.includes(o.destinationField));
      return hit ? { header: hit.sourceHeader, field: hit.destinationField } : undefined;
    },
    overridesRecord: destination ? columnRenames(destination, effectiveMappings) : {},
  };
}
