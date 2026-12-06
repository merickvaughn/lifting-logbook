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
  ImportUndoResponse,
  LiftClassification,
  LiftProgressionType,
} from '@lifting-logbook/types';
import type {
  CompletedTab,
  ImportWizardState,
  SheetTabChoices,
  SuggestionAnswer,
  TabPreviews,
} from './importWizardState';

/** A value, or a function of the current one, as React's state setters take. */
export type Update<T> = T | ((prev: T) => T);

/**
 * Everything that changes the import wizard's state (#991). `set` assigns plain values; every
 * change computed from the current state is a named action, so it reads the latest state however
 * many dispatches precede it.
 */
export type ImportWizardAction<F, O> =
  | { type: 'set'; patch: Partial<ImportWizardState<F, O>> }
  // Source
  | { type: 'programSelected'; id: string; kinds: readonly ImportKind[] }
  | { type: 'sourceModeSet'; mode: 'file' | 'sheet' }
  | { type: 'sheetUrlChanged'; url: string }
  | { type: 'tabChoicesChanged'; choices: SheetTabChoices }
  | { type: 'tabPreviewsChanged'; update: Update<TabPreviews> }
  | { type: 'workbookFetched'; tabs: GoogleSheetTab[]; choices: SheetTabChoices }
  | { type: 'tabCompleted'; tab: CompletedTab }
  | { type: 'completedTabUndone'; entry: CompletedTab; undo: ImportUndoResponse }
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
      resolve: (raw: string) => string | undefined;
    }
  | { type: 'columnMapped'; sourceHeader: string; value: string; originalField: string }
  | { type: 'columnChosen'; field: string; header: string }
  // Review rows
  | { type: 'rowExcluded'; key: string }
  | { type: 'rowIncluded'; key: string }
  | { type: 'rowSelectToggled'; key: string; shift: boolean; keys: readonly string[] }
  | { type: 'selectedExcluded' }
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
  | { type: 'suggestionsReset' }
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
