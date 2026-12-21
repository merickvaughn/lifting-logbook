import type { ImportKind, ImportPreviewResponse } from '@lifting-logbook/types';
import { fieldLabel, fieldsForKind } from '@lifting-logbook/view-models/import';
import type { ImportWizardController } from '../wizard/useImportWizard';
import styles from '../import.module.css';

/** The file's columns against the destination's fields, each one remappable. */
export function MapColumnsStep({
  w,
  preview,
  destination,
}: {
  w: ImportWizardController;
  preview: ImportPreviewResponse;
  destination: ImportKind;
}) {
  const { state, dispatch } = w;
  const { effectiveMappings, allRequiredMapped, requirementMet, supplierFor, chosenSourceFor, availableSourceHeaders } =
    w.model.columns;
  const { busy } = state;
  return (
    <>
      <h2 className={styles.stepTitle}>Map columns</h2>
      {effectiveMappings.length > 0 ? (
        <>
          <p className={styles.stepHint}>
            We matched your CSV columns to the expected fields. Required fields are
            marked with a red star (<span className={styles.requiredStar}>★</span>). Override any mapping
            using the dropdowns below. A required field your file has no column for
            lists your columns instead — pick the one that holds it.
          </p>
          {!allRequiredMapped && (
            <div className={styles.unmappedAlert}>
              Some required fields are not yet mapped. Assign them before continuing.
            </div>
          )}
          <table className={styles.mappingTable} aria-label="Column mappings">
            <thead>
              <tr>
                <th>Your column</th>
                <th>Maps to</th>
                <th>Confidence</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {effectiveMappings.map((m, i) => {
                const allFields = fieldsForKind(destination);
                const confPct = Math.round(m.confidence * 100);
                const confClass =
                  m.confidence >= 0.7
                    ? styles.confHigh
                    : m.confidence >= 0.4
                      ? styles.confMedium
                      : styles.confLow;
                // The server's own mapping for this row, before an override of ours
                // re-pointed the column: picking it again clears the override.
                const original = preview.columnMappings?.[i] ?? m;
                const isUnmappedRequired = m.required && !requirementMet(m, i);
                // Set only on a required row standing for a field the file has no
                // column for, once a column of the file has been named for it.
                const supplied = !m.sourceHeader && m.required ? supplierFor(m) : undefined;

                return (
                  <tr
                    key={`${m.sourceHeader}-${i}`}
                    className={isUnmappedRequired ? styles.unmappedRequired : ''}
                  >
                    <td>
                      {m.sourceHeader ? (
                        <span className={styles.sourceHeaderCell}>{m.sourceHeader}</span>
                      ) : (
                        // The row stands for the field, not a column of the file, so it
                        // has to say which field — two missing fields otherwise give two
                        // rows a lifter cannot tell apart (#1442).
                        <span className={styles.unmappedSourceCell}>
                          {fieldLabel(destination, m.destinationField)} — no match in CSV
                        </span>
                      )}
                      {m.required && (
                        <span className={styles.requiredStar} aria-label="required">★</span>
                      )}
                    </td>
                    <td>
                      {m.sourceHeader ? (
                        <select
                          className={styles.mappingSelect}
                          aria-label={`Map column ${m.sourceHeader}`}
                          // A change while the preview runs would leave Review showing a
                          // different mapping from the one the commit sends.
                          disabled={busy}
                          value={m.destinationField}
                          onChange={(e) =>
                            dispatch({
                              type: 'columnMapped',
                              sourceHeader: m.sourceHeader,
                              value: e.target.value,
                              originalField: original.destinationField,
                            })
                          }
                        >
                          <option value="">— unmapped —</option>
                          {allFields.map(({ key, label }) => (
                            <option key={key} value={key}>{label}</option>
                          ))}
                        </select>
                      ) : (
                        // The file has no column for this required field, so the row
                        // names a column rather than a field: a field picked here would
                        // supply no data and never reach the commit (#1442).
                        <select
                          className={styles.mappingSelect}
                          aria-label={`Column for ${fieldLabel(destination, m.destinationField)}`}
                          disabled={busy}
                          value={chosenSourceFor(m.destinationField)}
                          onChange={(e) =>
                            dispatch({ type: 'columnChosen', field: m.destinationField, header: e.target.value })
                          }
                        >
                          <option value="">— choose a column —</option>
                          {availableSourceHeaders(m.destinationField).map((h) => (
                            <option key={h} value={h}>{h}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      <span className={`${styles.confidencePct} ${confClass}`}>
                        {m.sourceHeader ? `${confPct}%` : '—'}
                      </span>
                    </td>
                    <td>
                      {supplied ? (
                        // "Required field not found in CSV" is true of the file and
                        // stale the moment the lifter names a column, so say which.
                        <span className={styles.transformNote}>
                          Supplied by {supplied.header}
                          {supplied.field !== m.destinationField &&
                            ` as ${fieldLabel(destination, supplied.field)}`}
                        </span>
                      ) : (
                        m.transformationNote && (
                          <span className={styles.transformNote}>{m.transformationNote}</span>
                        )
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className={styles.mappingLegend}>
            <span className={styles.requiredStar}>★</span> = required field
          </p>
        </>
      ) : (
        // No mappings: the API sends none for strength goals, which it reads without a header map,
        // and the e2e mock none for training maxes. Say what Next does, not a dead end (#2210).
        <p className={styles.infoBox}>This file&apos;s columns need no mapping. Choose Next to review its rows.</p>
      )}
      {state.error && <p role="alert" className={styles.errorNote}>{state.error}</p>}
    </>
  );
}
