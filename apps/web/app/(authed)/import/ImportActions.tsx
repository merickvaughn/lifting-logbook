import { ImportStep, openDecisions, tabPreviewsPending } from '@lifting-logbook/view-models/import';
import type { ImportWizardController } from './wizard/useImportWizard';
import styles from './import.module.css';

/** The wizard's Back and forward buttons, for the step it's on. */
export function ImportActions({ w }: { w: ImportWizardController }) {
  const { state, dispatch, model, source, assign, commit, resets } = w;
  const { step, busy, programId, sourceMode, sheetTabs, assignRes, assignDraft } = state;
  const { assignActive, pendingSheetTabs, nextTab } = model;
  return (
    <>
      {step >= ImportStep.CLASSIFY && step <= ImportStep.PREVIEW && (
        <button
          type="button"
          className={styles.btnSecondary}
          onClick={() => dispatch({ type: 'stepBack', assignActive })}
          disabled={busy || (step === ImportStep.ASSIGN && state.liftSaves.size > 0)}
        >
          Back
        </button>
      )}

      {step === ImportStep.SOURCE && sourceMode === 'file' && (
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={source.handleAnalyze}
          disabled={!programId || !state.file || busy}
        >
          Analyze
        </button>
      )}

      {step === ImportStep.SOURCE && sourceMode === 'sheet' && !sheetTabs && (
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={source.handleFetchSheet}
          disabled={!programId || !state.sheetUrl.trim() || busy}
        >
          {busy ? 'Fetching…' : 'Fetch workbook'}
        </button>
      )}

      {step === ImportStep.SOURCE && sourceMode === 'sheet' && sheetTabs && (
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={source.handleStartSheetImport}
          // A preview still to come would land after the first tab's commit and be taken as the
          // later tab's analysis (#3415 review, #3417).
          disabled={
            !programId ||
            pendingSheetTabs.length === 0 ||
            busy ||
            tabPreviewsPending(state.tabChoices, state.tabPreviews, state.workbookId, programId)
          }
        >
          Import {pendingSheetTabs.length} tab{pendingSheetTabs.length === 1 ? '' : 's'}
        </button>
      )}

      {step === ImportStep.CLASSIFY && model.destination && !model.destinationUnavailable && (
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={() => dispatch({ type: 'stepSet', step: ImportStep.MAP_COLUMNS })}
        >
          Next
        </button>
      )}

      {step === ImportStep.MAP_COLUMNS && (
        <button
          type="button"
          className={styles.btnPrimary}
          disabled={!model.columns.allRequiredMapped || busy}
          onClick={source.enterReview}
        >
          Next
        </button>
      )}

      {step === ImportStep.REVIEW && (
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={assignActive ? assign.enterAssign : commit.enterPreview}
          disabled={
            busy ||
            // A create resolving after the dry run would change what Commit should send.
            model.busyLiftNames.size > 0 ||
            !model.previewBody ||
            model.trainingMaxRowsToSend === 0 ||
            // Text that names no lift would commit as the file's name, not the lift typed (#1512).
            model.unmatchedMaxCount > 0 ||
            model.maxLiftClashes.size > 0 ||
            // A program or goal row naming no lift fails the commit; a complex is skipped (#1575).
            model.unmappedUnknownCount > 0
          }
        >
          Next
        </button>
      )}

      {step === ImportStep.ASSIGN && (
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={commit.enterPreview}
          disabled={
            busy || !assignRes || !assignDraft || state.liftSaves.size > 0 || openDecisions(assignDraft, assignRes) > 0
          }
        >
          Next
        </button>
      )}

      {step === ImportStep.PREVIEW && (
        <button
          type="button"
          className={styles.btnSuccess}
          onClick={commit.handleCommit}
          disabled={busy || !state.plannedCommit || model.unresolvedCount > 0}
        >
          {busy ? 'Importing…' : 'Commit import'}
        </button>
      )}

      {step === ImportStep.DONE && nextTab && (
        <button type="button" className={styles.btnPrimary} onClick={source.handleNextTab} disabled={busy}>
          Next tab: {nextTab.name}
        </button>
      )}

      {step === ImportStep.DONE && !nextTab && (
        <button type="button" className={styles.btnPrimary} onClick={resets.reset}>
          Import another file
        </button>
      )}
    </>
  );
}
