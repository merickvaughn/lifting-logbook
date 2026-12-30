import type { ImportKind, ImportPreviewResponse } from '@lifting-logbook/types';
import { fieldLabel, fieldsForKind } from '@lifting-logbook/view-models/import';
import { Text, View } from 'react-native';

import type { MobileImportWizard } from '../../lib/useImportWizard';
import { useTheme } from '../../theme';
import { Card } from '../Card';
import { ChoiceSheet } from '../ChoiceSheet';
import { Hint, Note, StepTitle } from './parts';

/** The file's columns against the destination's fields, each one remappable, as a card per column. */
export function MapColumnsStep({
  w,
  preview,
  destination,
}: {
  w: MobileImportWizard;
  preview: ImportPreviewResponse;
  destination: ImportKind;
}) {
  const { theme } = useTheme();
  const { state, dispatch } = w;
  const { effectiveMappings, allRequiredMapped, requirementMet, supplierFor, chosenSourceFor, availableSourceHeaders } = w.model.columns;
  const fields = [{ value: '', label: '— unmapped —' }, ...fieldsForKind(destination).map(({ key, label }) => ({ value: key, label }))];
  return (
    <View style={{ gap: 16 }}>
      <StepTitle>Map columns</StepTitle>
      {effectiveMappings.length > 0 ? (
        <>
          <Hint>
            We matched your file’s columns to the fields we expect. Change any match below. A required field your file has no column for lists your columns instead: pick the one that holds it.
          </Hint>
          {!allRequiredMapped ? (
            <Note tone="warn" testID="import-unmapped">
              Some required fields aren’t mapped yet. Map them before you go on.
            </Note>
          ) : null}
          {effectiveMappings.map((m, i) => {
            // The server's own mapping for this row: picking it again clears an override.
            const original = preview.columnMappings?.[i] ?? m;
            const unmet = m.required && !requirementMet(m, i);
            const supplied = !m.sourceHeader && m.required ? supplierFor(m) : undefined;
            const field = fieldLabel(destination, m.destinationField);
            const title = m.sourceHeader ? m.sourceHeader : `${field}: no match in your file`;
            const note = supplied
              ? `Supplied by ${supplied.header}${supplied.field !== m.destinationField ? ` as ${fieldLabel(destination, supplied.field)}` : ''}`
              : m.transformationNote;
            return (
              <Card key={`${m.sourceHeader}-${i}`} testID={`import-mapping-${i}`}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: unmet ? theme.colorErrorText : theme.colorTextHeading }}>
                  {`${title}${m.required ? ' (required)' : ''}`}
                </Text>
                {m.sourceHeader ? (
                  <>
                    <ChoiceSheet
                      label={`Map ${m.sourceHeader} to`}
                      options={fields}
                      value={m.destinationField}
                      onChange={(value) => {
                        // A change during the preview would leave Review showing another mapping.
                        if (state.busy) return;
                        dispatch({ type: 'columnMapped', sourceHeader: m.sourceHeader, value, originalField: original.destinationField });
                      }}
                    />
                    <Hint>{`Confidence: ${Math.round(m.confidence * 100)}%`}</Hint>
                  </>
                ) : (
                  <ChoiceSheet
                    label={`Column for ${field}`}
                    options={[{ value: '', label: '— choose a column —' }, ...availableSourceHeaders(m.destinationField).map((h) => ({ value: h, label: h }))]}
                    value={chosenSourceFor(m.destinationField)}
                    onChange={(header) => {
                      if (state.busy) return;
                      dispatch({ type: 'columnChosen', field: m.destinationField, header });
                    }}
                  />
                )}
                {note ? <Hint>{note}</Hint> : null}
              </Card>
            );
          })}
        </>
      ) : (
        // Strength goals are read without a header map, so the API sends none (#2210).
        <Note>This file’s columns need no mapping. Choose Next to review its rows.</Note>
      )}
      {state.error ? (
        <Note tone="error" alert>
          {state.error}
        </Note>
      ) : null}
    </View>
  );
}
