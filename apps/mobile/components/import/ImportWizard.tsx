import type { CustomLiftResponse } from '@lifting-logbook/types';
import { ImportStep, importStepLabel, openDecisions, tabPreviewsPending } from '@lifting-logbook/view-models/import';
import { MISMATCH_NOTICE } from '@lifting-logbook/view-models/importWizard';
import { usePreventRemove } from '@react-navigation/native';
import { useNavigation } from 'expo-router';
import { useEffect, useState, type RefObject } from 'react';
import { ActivityIndicator, Alert, Keyboard, ScrollView, Text, View } from 'react-native';

import { useImportWizard, type ImportWizardProps, type MobileImportWizard } from '../../lib/useImportWizard';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { AssignStep } from './AssignStep';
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
 * model (#3279), Assign included (#3290).
 */
export function ImportWizard({
  customLifts,
  scrollRef,
  ...props
}: ImportWizardProps & { customLifts: CustomLiftResponse[]; scrollRef: RefObject<ScrollView | null> }) {
  const { theme } = useTheme();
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
      {model.currentTab ? (
        <Text style={{ fontSize: 14, color: theme.colorTextMuted }} testID="import-tab-progress">
          {`Tab ${state.tabIndex + 1} of ${state.tabQueue.length}: ${model.currentTab.name}`}
        </Text>
      ) : null}

      {step === ImportStep.SOURCE ? <SourceStep w={w} /> : null}
      {step === ImportStep.ANALYZING ? (
        <View style={{ gap: 12, alignItems: 'center' }} accessibilityLiveRegion="polite">
          <ActivityIndicator color={theme.colorAccent} />
          <Hint>Analyzing your file…</Hint>
        </View>
      ) : null}
      {step === ImportStep.CLASSIFY && preview ? <ClassifyStep w={w} preview={preview} /> : null}
      {step === ImportStep.MAP_COLUMNS && preview && destination ? <MapColumnsStep w={w} preview={preview} destination={destination} /> : null}
      {step === ImportStep.REVIEW && preview ? <ReviewStep w={w} preview={preview} previewing={previewing} /> : null}
      <AssignNotice w={w} />
      {step === ImportStep.ASSIGN ? <AssignPanel w={w} /> : null}
      {step === ImportStep.PREVIEW && model.previewBody ? <PreviewStep w={w} /> : null}
      {step === ImportStep.DONE && commitResult ? <DoneStep w={w} commitResult={commitResult} /> : null}

      <ImportActions w={w} setPreviewing={setPreviewing} />
    </View>
  );
}

/**
 * Why Assign was reloaded: a refused grouping or changed overwrite counts. It's read out as the
 * wizard arrives at Assign with the fresh grouping, as on the web.
 */
function AssignNotice({ w }: { w: MobileImportWizard }) {
  const { step, assignNotice } = w.state;
  if (step !== ImportStep.ASSIGN || !assignNotice) return null;
  return (
    <Note tone="warn" alert testID="assign-notice">
      <NoteText tone="warn">{assignNotice}</NoteText>
    </Note>
  );
}

/** The Assign step (#3290), or a way to group the workouts again once the server refused a grouping. */
function AssignPanel({ w }: { w: MobileImportWizard }) {
  const { state, dispatch, props, assign } = w;
  const { assignRes, assignDraft } = state;
  return (
    <View style={{ gap: 16 }}>
      {assignRes && assignDraft ? (
        // A fresh grouping remounts the step: its stretch ids name different stretches now.
        <AssignStep
          key={state.assignLoads}
          targets={props.programs.map((p) => p.id)}
          res={assignRes}
          draft={assignDraft}
          onChange={(next) => dispatch({ type: 'set', patch: { assignDraft: next } })}
          onConfirmLift={(name, progression) => dispatch({ type: 'liftConfirmed', name, progression })}
          liftSaves={state.liftSaves}
          failedLiftSaves={state.failedLiftSaves}
          onSaveLift={(lift, progression) => void assign.saveLiftProgression(lift, progression)}
          suggestions={{
            state: state.suggestState,
            notes: state.suggestNotes,
            onNotesChange: (notes) => dispatch({ type: 'set', patch: { suggestNotes: notes } }),
            onAnswer: (yes) => void assign.answerSuggestions(yes),
            answers: state.suggestAnswers,
            onAnswerSuggestion: (index, answer) => dispatch({ type: 'suggestionAnswered', index, answer }),
          }}
          overwriteCounts={{ loadScopes: w.loadScopeCounts, loadRange: w.loadRangeCounts, scopes: state.scopesRead, range: w.model.shownRangeRead }}
        />
      ) : (
        <>
          <StepTitle>Assign your history to macrocycles</StepTitle>
          {/* The grouping the server refused is gone, so there's nothing to send until a reload works. */}
          <Button
            label="Group my workouts again"
            variant="secondary"
            disabled={state.busy}
            onPress={() => {
              dispatch({ type: 'set', patch: { assignNotice: null } });
              void assign.loadAssign(MISMATCH_NOTICE);
            }}
          />
        </>
      )}
      {state.busy && !assignRes ? <ActivityIndicator /> : null}
      {state.error ? (
        <Note tone="error" alert testID="assign-error">
          <NoteText tone="error">{state.error}</NoteText>
        </Note>
      ) : null}
    </View>
  );
}

/** Back and the step's forward button, as the web's wizard footer has them. */
function ImportActions({ w, setPreviewing }: { w: MobileImportWizard; setPreviewing: (on: boolean) => void }) {
  const { state, dispatch, model, source, assign, commit, resets } = w;
  const { step, busy, programId, assignRes, assignDraft } = state;
  const { assignActive } = model;
  const back =
    step >= ImportStep.CLASSIFY && step <= ImportStep.PREVIEW ? (
      <Button label="Back" variant="secondary" disabled={busy || (step === ImportStep.ASSIGN && state.liftSaves.size > 0)} onPress={() => dispatch({ type: 'stepBack', assignActive })} />
    ) : null;
  let next: { label: string; onPress: () => void; disabled: boolean } | null = null;
  switch (step) {
    case ImportStep.SOURCE:
      if (state.sourceMode === 'file') next = { label: 'Analyze', onPress: () => void source.handleAnalyze(), disabled: !programId || !state.file || busy };
      else if (!state.sheetTabs)
        next = { label: busy ? 'Fetching…' : 'Fetch workbook', onPress: () => void source.handleFetchSheet(), disabled: !programId || !state.sheetUrl.trim() || busy };
      else {
        const count = model.pendingSheetTabs.length;
        next = {
          label: `Import ${count} ${count === 1 ? 'tab' : 'tabs'}`,
          onPress: () => void source.handleStartSheetImport(),
          // A preview still to come would land after the first tab's commit and be taken as the
          // later tab's analysis (#3415 review).
          disabled: !programId || count === 0 || busy || tabPreviewsPending(state.tabChoices, state.tabPreviews, state.workbookId, programId),
        };
      }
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
        onPress: () => {
          // A lift box still focused would take typing during the dry run (#1123).
          Keyboard.dismiss();
          if (assignActive) {
            void assign.enterAssign();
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
    case ImportStep.ASSIGN:
      next = {
        label: busy ? 'Checking…' : 'Next',
        onPress: () => {
          Keyboard.dismiss();
          void commit.enterPreview();
        },
        disabled: busy || !assignRes || !assignDraft || state.liftSaves.size > 0 || openDecisions(assignDraft, assignRes) > 0,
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
      next = model.nextTab
        ? { label: `Next tab: ${model.nextTab.name}`, onPress: () => void source.handleNextTab(), disabled: busy }
        : { label: 'Import another file', onPress: resets.reset, disabled: false };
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
