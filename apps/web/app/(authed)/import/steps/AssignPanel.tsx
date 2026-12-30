import { ImportStep } from '@lifting-logbook/view-models/import';
import AssignStep from '../AssignStep';
import { COUNTS_NOTICE, MISMATCH_NOTICE, REGROUP_NOTICES } from '@lifting-logbook/view-models/importWizard';
import type { ImportWizardController } from '../wizard/useImportWizard';
import styles from '../import.module.css';

/**
 * Why Assign was reloaded. A notice arrives as the wizard moves to Assign from Review or Preview,
 * with a fresh grouping that remounts the step, so the live region is mounted on all three steps:
 * the notice lands in a region that's already there, and is read out.
 */
export function AssignNotice({ w }: { w: ImportWizardController }) {
  const { step, assignNotice } = w.state;
  if (!w.model.assignActive || (step !== ImportStep.REVIEW && step !== ImportStep.ASSIGN && step !== ImportStep.PREVIEW)) {
    return null;
  }
  return (
    <div
      role="status"
      data-testid="assign-notice"
      className={step === ImportStep.ASSIGN && assignNotice ? styles.notice : undefined}
    >
      {step === ImportStep.ASSIGN ? assignNotice : null}
    </div>
  );
}

/** The Assign step (#1256), or a way to group the workouts again once the server refused a grouping. */
export function AssignPanel({ w }: { w: ImportWizardController }) {
  const { state, dispatch, props, assign } = w;
  const { assignRes, assignDraft, assignNotice } = state;
  return (
    <>
      {assignRes && assignDraft ? (
        // A fresh grouping remounts the step: its stretch ids name different stretches now.
        // After a mismatch the control the lifter used is gone, so focus starts at the step.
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
          focusHeading={REGROUP_NOTICES.has(assignNotice) || assignNotice === COUNTS_NOTICE}
          suggestions={{
            state: state.suggestState,
            notes: state.suggestNotes,
            onNotesChange: (notes) => dispatch({ type: 'set', patch: { suggestNotes: notes } }),
            onAnswer: (yes) => void assign.answerSuggestions(yes),
            answers: state.suggestAnswers,
            onAnswerSuggestion: (index, answer) => dispatch({ type: 'suggestionAnswered', index, answer }),
            focusYes: state.suggestFocus,
          }}
          overwriteCounts={{
            loadScopes: w.loadScopeCounts,
            loadRange: w.loadRangeCounts,
            scopes: state.scopesRead,
            range: w.model.shownRangeRead,
          }}
        />
      ) : (
        // The grouping the server refused is gone, so there's nothing to send until a reload works.
        <button
          type="button"
          className={styles.btnSecondary}
          disabled={state.busy}
          onClick={() => {
            dispatch({ type: 'set', patch: { assignNotice: null } });
            void assign.loadAssign(MISMATCH_NOTICE);
          }}
        >
          Group my workouts again
        </button>
      )}
      {state.error && (
        <p className={styles.errorNote} role="alert">
          {state.error}
        </p>
      )}
    </>
  );
}
