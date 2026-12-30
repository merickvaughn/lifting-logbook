import type { ImportPreviewResponse } from '@lifting-logbook/types';
import { IMPORT_KIND_LABEL } from '@lifting-logbook/view-models/import';
import { router } from 'expo-router';
import { Text, View } from 'react-native';

import type { MobileImportWizard } from '../../lib/useImportWizard';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { Hint, Note, NoteText, StepTitle } from './parts';

const pct = (confidence: number) => `${Math.round(confidence * 100)}%`;

/** What the server took the file for, or a pick of destinations when it couldn't tell. */
export function ClassifyStep({ w, preview }: { w: MobileImportWizard; preview: ImportPreviewResponse }) {
  const { theme } = useTheme();
  const { model, source } = w;
  const { destination, availableKinds } = model;
  const { classification } = preview;
  return (
    <View style={{ gap: 16 }}>
      <StepTitle>What we found</StepTitle>
      {destination ? (
        <Card testID="import-classification">
          <Text style={{ fontSize: 18, fontWeight: '700', color: theme.colorTextHeading }}>{IMPORT_KIND_LABEL[destination]}</Text>
          <Hint>{`Confidence: ${classification.bucket}, ${pct(classification.confidence)}`}</Hint>
          {classification.reasons.length > 0 ? (
            <View style={{ gap: 4 }}>
              <Hint>Why this classification</Hint>
              {classification.reasons.map((r) => (
                <Text key={r} style={{ fontSize: 15, color: theme.colorText }}>{`• ${r}`}</Text>
              ))}
            </View>
          ) : null}
          {classification.alternatives.length > 0 ? (
            <View style={{ gap: 4 }}>
              <Hint>Other possibilities considered</Hint>
              {classification.alternatives.map((a) => (
                <Text key={a.type} style={{ fontSize: 15, color: theme.colorText }}>
                  {`• ${IMPORT_KIND_LABEL[a.type]} — ${pct(a.confidence)}${a.closeCall ? ' (close call)' : ''}`}
                </Text>
              ))}
            </View>
          ) : null}
          {model.destinationUnavailable ? (
            <Note tone="warn">
              <NoteText tone="warn">
                A program file can only be imported into a custom program, because it rewrites the program’s lifts and sets. Go back and pick a custom program, or create one.
              </NoteText>
              <Button label="Open Programs" variant="secondary" onPress={() => router.push('/programs')} />
            </Note>
          ) : null}
        </Card>
      ) : (
        <>
          <Hint>
            {'We couldn’t confidently tell what this file is. Pick what it holds.'}
            {model.selectedProgram?.isTemplate ? ' A program file needs a custom program, so that option is hidden for this template.' : ''}
          </Hint>
          <View style={{ gap: 8 }}>
            {availableKinds.map((kind) => {
              const alt = classification.alternatives.find((a) => a.type === kind);
              return (
                <Button
                  key={kind}
                  variant="secondary"
                  label={alt ? `${IMPORT_KIND_LABEL[kind]} (${pct(alt.confidence)})` : IMPORT_KIND_LABEL[kind]}
                  disabled={w.state.busy}
                  onPress={() => void source.handlePickDestination(kind)}
                />
              );
            })}
          </View>
        </>
      )}
      {w.state.error ? <Note tone="error" alert>{w.state.error}</Note> : null}
    </View>
  );
}
