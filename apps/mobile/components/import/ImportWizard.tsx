import type { CustomLiftResponse } from '@lifting-logbook/types';
import { ImportStep, importStepLabel } from '@lifting-logbook/view-models/import';
import { usePreventRemove } from '@react-navigation/native';
import { useNavigation } from 'expo-router';
import { useEffect, useState, type RefObject } from 'react';
import { ActivityIndicator, Alert, Keyboard, ScrollView, Text, View } from 'react-native';

import { useImportWizard, type ImportWizardProps, type MobileImportWizard } from '../../lib/useImportWizard';
import { useOpenWeb } from '../../open-web';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { ClassifyStep } from './ClassifyStep';
import { DoneStep } from './DoneStep';
import { MapColumnsStep } from './MapColumnsStep';
import { Hint, Note, NoteText, StepTitle } from './parts';
import { PreviewStep } from './PreviewStep';
import { ReviewStep } from './ReviewStep';
import { SourceStep } from './SourceStep';

/**
 * The import wizard on the phone (#3281): choose a file, see what it is, map its columns, review
 * its rows, preview and commit, then undo if need be. It runs the web's reducer, handlers and
 * model (#3279); grouping lift history into macrocycles is on the web until #3290.
 */
export function ImportWizard({
  customLifts,
  scrollRef,
  ...props
}: ImportWizardProps & { customLifts: CustomLiftResponse[]; scrollRef: RefObject<ScrollView | null> }) {
  const { theme } = useTheme();
  const openWeb = useOpenWeb();
  const navigation = useNavigation();
  const w = useImportWizard(props, customLifts);
  const { state, model } = w;
  const { step, preview, commitResult } = state;
  const { destination } = model;
  const index = model.steps.indexOf(step);
  // The Review → Preview dry run, which Review is held for (#1123).
  const [previewing, setPreviewing] = useState(false);
  // Each step starts at its top, as a new page on the web does.
  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [step, scrollRef]);
  // Leaving mid-import loses the file and every choice made, and leaving during the commit hides
  // its result and its Undo, so Back asks first.
  const committing = state.busy && step === ImportStep.PREVIEW;
  const inProgress = step !== ImportStep.SOURCE && step !== ImportStep.DONE;
  const undoLater =
    destination === 'lift-records'
      ? ' History → Macrocycles can undo it later.'
      : destination === 'training-maxes'
        ? ' Settings → Training Maxes can undo it later.'
        : '';
  usePreventRemove(inProgress, ({ data }) => {
    Alert.alert(
      committing ? 'Leave while the import runs?' : 'Leave this import?',
      committing
        ? `It carries on, but you won’t see what it wrote or be offered Undo here.${undoLater}`
        : 'Your file and the choices you’ve made on these steps will be lost.',
      [
        { text: 'Stay', style: 'cancel' },
        { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
      ],
    );
  });
  return (
    <View style={{ gap: 16 }} testID="import-wizard">
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }} testID="import-progress" accessibilityLiveRegion="polite">
        {`Step ${index + 1} of ${model.steps.length}: ${importStepLabel(step, state.undoResult !== null)}`}
      </Text>

      {step === ImportStep.SOURCE ? <SourceStep w={w} /> : null}
      {step === ImportStep.ANALYZING ? (
        <View style={{ gap: 12, alignItems: 'center' }} accessibilityLiveRegion="polite">
          <ActivityIndicator color={theme.colorAccent} />
          <Hint>Analyzing your file…</Hint>
        </View>
      ) : null}
      {/* Said as soon as it's known, so the lifter doesn't map and fix a file only to be sent on (#3292). */}
      {model.assignActive && (step === ImportStep.CLASSIFY || step === ImportStep.MAP_COLUMNS || step === ImportStep.REVIEW) ? (
        <Note tone="warn" testID="import-needs-web">
          <NoteText tone="warn">
            This file’s sets will need grouping into macrocycles, which is on the web for now, so it can’t be imported from the phone yet.
          </NoteText>
          <Button label="Import on the web" variant="secondary" opensBrowser onPress={() => openWeb('/import')} />
        </Note>
      ) : null}
      {step === ImportStep.CLASSIFY && preview ? <ClassifyStep w={w} preview={preview} /> : null}
      {step === ImportStep.MAP_COLUMNS && preview && destination ? <MapColumnsStep w={w} preview={preview} destination={destination} /> : null}
      {step === ImportStep.REVIEW && preview ? <ReviewStep w={w} preview={preview} previewing={previewing} /> : null}
      {step === ImportStep.ASSIGN ? <AssignOnWeb /> : null}
      {step === ImportStep.PREVIEW && model.previewBody ? <PreviewStep w={w} /> : null}
      {step === ImportStep.DONE && commitResult ? <DoneStep w={w} commitResult={commitResult} /> : null}

      <ImportActions w={w} setPreviewing={setPreviewing} />
    </View>
  );
}

/** Grouping lift history into macrocycles needs the web for now (#3290). */
function AssignOnWeb() {
  const openWeb = useOpenWeb();
  return (
    <View style={{ gap: 16 }}>
      <StepTitle>Group into macrocycles</StepTitle>
      <Note tone="warn" testID="import-assign-on-web">
        <NoteText tone="warn">
          This file’s sets need grouping into macrocycles before they’re imported, and that step isn’t on the phone yet. Import this file on the web, where you can group them.
        </NoteText>
        <Button label="Import on the web" variant="secondary" opensBrowser onPress={() => openWeb('/import')} />
      </Note>
    </View>
  );
}

/** Back and the step's forward button, as the web's wizard footer has them. */
function ImportActions({ w, setPreviewing }: { w: MobileImportWizard; setPreviewing: (on: boolean) => void }) {
  const { state, dispatch, model, source, commit, resets } = w;
  const { step, busy, programId } = state;
  const { assignActive } = model;
  const back =
    step >= ImportStep.CLASSIFY && step <= ImportStep.PREVIEW ? (
      <Button label="Back" variant="secondary" disabled={busy} onPress={() => dispatch({ type: 'stepBack', assignActive })} />
    ) : null;
  let next: { label: string; onPress: () => void; disabled: boolean } | null = null;
  switch (step) {
    case ImportStep.SOURCE:
      if (state.sourceMode === 'file') next = { label: 'Analyze', onPress: () => void source.handleAnalyze(), disabled: !programId || !state.file || busy };
      break;
    case ImportStep.CLASSIFY:
      if (model.destination && !model.destinationUnavailable)
        next = { label: 'Next', onPress: () => dispatch({ type: 'stepSet', step: ImportStep.MAP_COLUMNS }), disabled: false };
      break;
    case ImportStep.MAP_COLUMNS:
      next = { label: 'Next', onPress: () => void source.enterReview(), disabled: !model.columns.allRequiredMapped || busy };
      break;
    case ImportStep.REVIEW:
      next = {
        label: busy ? 'Checking…' : 'Next',
        // The phone's Assign step only links to the web until #3290, so it fetches no grouping.
        onPress: () => {
          // A lift box still focused would take typing during the dry run (#1123).
          Keyboard.dismiss();
          if (assignActive) {
            dispatch({ type: 'stepSet', step: ImportStep.ASSIGN });
            return;
          }
          setPreviewing(true);
          void commit.enterPreview().finally(() => setPreviewing(false));
        },
        disabled:
          busy ||
          // A create resolving after the dry run would change what Commit should send.
          model.busyLiftNames.size > 0 ||
          !model.previewBody ||
          model.trainingMaxRowsToSend === 0 ||
          // Text naming no lift would commit as the file's name, not the lift typed (#1512).
          model.unmatchedMaxCount > 0 ||
          model.maxLiftClashes.size > 0 ||
          // A program or goal row naming no lift fails the commit (#1575).
          model.unmappedUnknownCount > 0,
      };
      break;
    case ImportStep.PREVIEW:
      next = {
        label: busy ? 'Importing…' : 'Import',
        onPress: () => void commit.handleCommit(),
        disabled: busy || !state.plannedCommit || model.unresolvedCount > 0,
      };
      break;
    case ImportStep.DONE:
      next = { label: 'Import another file', onPress: resets.reset, disabled: false };
      break;
  }
  if (!back && !next) return null;
  return (
    <View style={{ gap: 8 }}>
      {next ? <Button label={next.label} onPress={next.onPress} disabled={next.disabled} /> : null}
      {back}
    </View>
  );
}
