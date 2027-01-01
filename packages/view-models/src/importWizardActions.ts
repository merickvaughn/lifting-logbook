import type {
  CustomLiftResponse,
  GoogleSheetTab,
  ImportAssignResponse,
  ImportCommitResponse,
  ImportDelta,
  ImportKind,
  ImportOverwriteCounts,
  ImportOverwriteCountsResponse,
  ImportPreview,
  ImportPreviewResponse,
  ImportSpellingCollision,
  LiftClassification,
  LiftProgressionType,
} from '@lifting-logbook/types';
import type { ImportStepValue } from './importSteps';
import type { WizardUndoResult } from './importUndo';
import type {
  CompletedTab,
  ImportWizardState,
  SheetTabChoices,
  SuggestionAnswer,
  TabPreview,
} from './importWizardState';

/**
 * The fields `set` can't write: step moves and a request's lifecycle are named actions (#1731),
 * so the wizard's state machine reads from the reducer and its tests can cover it.
 */
type NamedOnly = 'step' | 'busy';

/**
 * Everything that changes the import wizard's state (#991). `set` assigns plain values; every
 * change computed from the current state is a named action, so it reads the latest state however
 * many dispatches precede it. Every action carries data, never a function, so the reducer's
 * result depends only on its state and the action.
 */
export type ImportWizardAction<F, O> =
  | { type: 'set'; patch: Partial<Omit<ImportWizardState<F, O>, NamedOnly>> }
  // Steps
  | { type: 'stepSet'; step: ImportStepValue }
  | { type: 'stepBack'; assignActive: boolean }
  // Requests: started, failed with a message for the lifter, and ended however it went.
  | { type: 'requestStarted'; clearError: boolean }
  | { type: 'requestFailed'; message: string }
  | { type: 'requestEnded' }
  // Source
  | { type: 'programSelected'; id: string; kinds: readonly ImportKind[] }
  | { type: 'sourceModeSet'; mode: 'file' | 'sheet' }
  | { type: 'sheetUrlChanged'; url: string }
  | { type: 'tabChoicesChanged'; choices: SheetTabChoices }
  | { type: 'tabPreviewSet'; key: string; preview: TabPreview }
  /** Drops the failed previews among `keys`, so they are fetched again. */
  | { type: 'failedTabPreviewsCleared'; keys: readonly string[] }
  | { type: 'workbookFetched'; tabs: GoogleSheetTab[]; choices: SheetTabChoices }
  | { type: 'tabCompleted'; tab: CompletedTab }
  | { type: 'completedTabUndone'; entry: CompletedTab; undo: WizardUndoResult }
  // Previews
  | { type: 'previewLoaded'; res: ImportPreviewResponse }
  | { type: 'previewRowsCleared' }
  | { type: 'previewReplaced'; res: ImportPreviewResponse }
  | {
      type: 'reviewEntered';
      rows: ImportPreview | null;
      rowsReplaced: boolean;
      editsDiscarded: boolean;
      destination: ImportKind | null;
      suggested: ReadonlyMap<string, string>;
      /** The lift each of `rows`' unknown spellings already resolves to, where it resolves to one. */
      resolvedSpellings: ReadonlyMap<string, string>;
    }
  | { type: 'columnMapped'; sourceHeader: string; value: string; originalField: string }
  | { type: 'columnChosen'; field: string; header: string }
  // Review rows
  | { type: 'rowExcluded'; key: string }
  | { type: 'rowIncluded'; key: string }
  | { type: 'rowSelectToggled'; key: string; shift: boolean; keys: readonly string[] }
  | { type: 'selectedExcluded' }
  /** The header checkbox: tick every shown row, or clear the selection (#2309). */
  | { type: 'shownSelectionSet'; keys: readonly string[]; selected: boolean }
  /** The shown rows changed: untick any row no longer shown, so nothing unseen is acted on (#2309). */
  | { type: 'selectionPruned'; keys: readonly string[] }
  | { type: 'needsLiftShown'; keys: ReadonlySet<string> }
  | { type: 'liftTextChanged'; rowIndex: number; text: string }
  | { type: 'maxLiftTextChanged'; lift: string; text: string }
  | { type: 'unknownLiftTextChanged'; spelling: string; text: string }
  | { type: 'maxWeightChanged'; lift: string; weight: string }
  | { type: 'rememberToggled'; spelling: string; remember: boolean }
  // Creating lifts
  | { type: 'createDraftClassified'; rowIndex: number; classification: LiftClassification }
  | { type: 'createStarted'; rowIndex: number; classification: LiftClassification; name: string }
  | { type: 'createDraftFailed'; rowIndex: number; error: string }
  | { type: 'createDraftCleared'; rowIndex: number }
  | {
      type: 'liftResolved';
      deltas: readonly ImportDelta[];
      excludedKeys: ReadonlySet<string>;
      matchOriginalLift: string;
      liftId: string;
      rowIndex: number;
    }
  | { type: 'customLiftAdded'; lift: CustomLiftResponse }
  | { type: 'customLiftsRefetched'; fetched: CustomLiftResponse[]; sessionCreated: ReadonlySet<string> }
  | { type: 'customLiftsReplaced'; latest: CustomLiftResponse[]; droppedNames: ReadonlyMap<string, string> }
  | {
      type: 'collisionRowKept';
      collision: ImportSpellingCollision;
      row: ImportSpellingCollision['rows'][number];
      lift: CustomLiftResponse;
    }
  | {
      type: 'goalRowKept';
      overrides: ReadonlyMap<number, string>;
      res: ImportPreviewResponse;
      excludedRows: ReadonlySet<number | undefined>;
    }
  // Assign
  | { type: 'assignCleared' }
  | { type: 'assignLoaded'; res: ImportAssignResponse; key: string; notice: string | null; focusYes: boolean }
  | { type: 'scopeCountsRead'; scopes: ImportOverwriteCountsResponse }
  | { type: 'rangeCountsRead'; from: string; to: string; range: ImportOverwriteCounts }
  | { type: 'countsChanged'; counts: ImportOverwriteCounts; notice: string }
  | { type: 'liftConfirmed'; name: string; progression: LiftProgressionType }
  | { type: 'liftSaveStarted'; name: string; progression: LiftProgressionType }
  | { type: 'liftSaveFailed'; name: string }
  | { type: 'liftSaveEnded'; name: string }
  | { type: 'suggestionAnswered'; index: number; answer: SuggestionAnswer }
  | { type: 'breakdownRefused' }
  // Commit
  | { type: 'committed'; result: ImportCommitResponse }
  | { type: 'fileReset' }
  | { type: 'wizardReset' };
