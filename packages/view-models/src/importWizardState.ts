import type {
  CustomLiftResponse,
  GoogleSheetTab,
  ImportAssignResponse,
  ImportCommitResponse,
  ImportDryRunResponse,
  ImportErrorList,
  ImportKind,
  ImportPreviewResponse,
  ImportSuggestionsResponse,
  LiftClassification,
  LiftProgressionType,
} from '@lifting-logbook/types';
import type { AssignDraft } from './assignDraft';
import type { WizardUndoResult } from './importUndo';
import { NO_COLUMN_OVERRIDES, type ReviewFilter } from './importReview';
import { ImportStep, type ImportStepValue } from './importSteps';
import type { EditableMax } from './trainingMaxCommit';

/**
 * The import wizard's state (#991). `F` is the client's file handle and `O` the commit request
 * options its API client takes. This package can't name either: a browser `File` isn't in its
 * ES2020 lib, so a client supplies both. Only the web app uses it today.
 */

/** Tab name → the destination it will be imported as. A tab absent from the map is not imported. */
export type SheetTabChoices = Record<string, ImportKind>;

export type TabPreview =
  | { status: 'loading' }
  | { status: 'ready'; res: ImportPreviewResponse }
  | { status: 'error'; message: string };

/** Overview previews by `previewKey`. Owned by the wizard so a started tab can reuse its preview. */
export type TabPreviews = Record<string, TabPreview>;

export type QueuedTab = { name: string; csv: string; kind: ImportKind };

export type CompletedTab = {
  name: string;
  /** The workbook fetch the tab came from, the kind it was queued as, and the program it was committed to. */
  workbookId: number;
  kind: ImportKind;
  programId: string;
  result: ImportCommitResponse;
  batchId: string | null;
  undo: WizardUndoResult | null;
};

/**
 * Per-row transient state for the "create new lift" affordance on an ambiguous row (#911), keyed by
 * rowIndex, mirroring liftOverrides. `name` is the exact text a busy (in-flight) draft is creating,
 * set whenever `busy` becomes true. It must be the name actually being submitted, not the row's
 * original CSV text: two rows sharing original text can be retyped to different new names, and
 * rows that share no original text (two blank Lift cells) can be typed to the same new name. The
 * in-flight guard exists to deduplicate the latter, not conflate the former (#911 review, fourth
 * pass).
 */
export type CreateLiftDraft = {
  classification: LiftClassification | null;
  busy: boolean;
  error: string | null;
  name: string | null;
};

/**
 * What the wizard will send to commit, with the counts the server gave for it. The Preview step
 * shows these counts and Commit sends this exact request, so the two can't drift apart.
 */
export type PlannedCommit<F, O> = { file: F; opts?: O; counts: ImportDryRunResponse };

/**
 * Where the lifter is with the Assign step's optional LLM suggestions (#1174). The wizard owns it,
 * so a pending request outlives a re-render and is aborted when the lifter leaves the step.
 *
 * - `unasked`: the question is showing. Nothing has been sent.
 * - `declined`: the lifter said not this time.
 * - `pending`: the request is out.
 * - `done`: it came back; `result` is null when the request itself failed.
 */
export type SuggestState =
  | { phase: 'unasked' }
  | { phase: 'declined' }
  | { phase: 'pending'; notes: boolean }
  | { phase: 'done'; notes: boolean; result: ImportSuggestionsResponse | null };

export type SuggestionAnswer = 'accepted' | 'dismissed';

/** Where a read of counts stands: under way, failed, or neither (not started, or done). */
export type CountsRead = 'reading' | 'failed' | null;

/** What the Assign step's overwrite panel reads from the server, which each app's wizard does. */
export interface OverwriteCountsLoader {
  /** Reads what all and all imported history hold. */
  loadScopes: () => void;
  loadRange: (from: string, to: string) => void;
  scopes: CountsRead;
  range: CountsRead;
}

export interface ImportWizardState<F, O> {
  step: ImportStepValue;
  programId: string;
  file: F | null;
  preview: ImportPreviewResponse | null;
  commitResult: ImportCommitResponse | null;
  commitErrors: ImportErrorList | null;
  /** Rows the Assign step refused, shown on Review so they can be excluded there (#1402). */
  assignErrors: ImportErrorList | null;
  error: string | null;
  busy: boolean;

  // ── Review ──
  reviewMaxes: EditableMax[] | null;
  /** Text typed to map a training max the app doesn't recognise to a lift, by the row's lift (#1512). */
  maxLiftText: ReadonlyMap<string, string>;
  /** Text typed to map a name a program-spec, complexes or goal file uses that the app doesn't know (#1575). */
  unknownLiftText: ReadonlyMap<string, string>;
  /**
   * Whether the lifter changed a lift choice or a max at Review. Review fills `unknownLiftText`,
   * `maxLiftText`, `liftOverrides` and `reviewMaxes` itself, so a column remap reports only the
   * lifter's own choices as cleared (#1575, #1614).
   */
  reviewEdited: boolean;
  /** File spellings whose "Remember for future imports" the lifter unticked (#1574). */
  forgottenLifts: ReadonlySet<string>;
  /** Rows of a spelling collision the user kept as custom lifts, as `key|spelling` (#1135). */
  keptSpellings: ReadonlySet<string>;
  plannedCommit: PlannedCommit<F, O> | null;
  excludedKeys: ReadonlySet<string>;
  liftOverrides: ReadonlyMap<number, string>;
  /**
   * Seeded from the server-fetched list, then grown locally as the lifter creates lifts inline
   * during this session (#911). Never cleared by a reset: a lift created this session is real,
   * persisted server-side data, not session-local UI state.
   */
  customLifts: CustomLiftResponse[];
  createDrafts: ReadonlyMap<number, CreateLiftDraft>;
  reviewFilter: ReviewFilter;
  selectedKeys: ReadonlySet<string>;
  /** The row a shift-click selects a range from. */
  lastSelectedKey: string | null;
  /** The column remaps the current preview was taken with (`columnOverridesKey`). */
  previewedColumnOverrides: string;
  needsLiftSnapshot: ReadonlySet<string>;
  reviewEditsDiscarded: boolean;
  batchId: string | null;
  undoResult: WizardUndoResult | null;
  /** Column mapping overrides from the Map columns step, by source header. */
  columnOverrides: ReadonlyMap<string, string>;

  // ── Assign (#1256) ──
  // The server's grouping, the lifter's edits to it, the Review request it was taken for, and
  // why it was last reloaded. Edits belong to that request's rows, so a Review change that
  // alters the request discards them.
  assignRes: ImportAssignResponse | null;
  assignDraft: AssignDraft | null;
  assignKey: string | null;
  assignNotice: string | null;
  /** Reading what replacing would remove (#1182): all and imported history. */
  scopesRead: CountsRead;
  /** A range read's state belongs to the days it read, so a failure isn't shown for days entered since. */
  rangeRead: { key: string; read: CountsRead } | null;
  /** How many groupings have loaded, which keys the step so each one starts it afresh. */
  assignLoads: number;
  /**
   * A changed lift progression is saved to the lift before it counts as confirmed (#1212). The
   * saves live here, not in the step, so Back and Next wait for them.
   */
  liftSaves: ReadonlyMap<string, LiftProgressionType>;
  failedLiftSaves: ReadonlySet<string>;
  suggestState: SuggestState;
  suggestNotes: boolean;
  suggestAnswers: Record<number, SuggestionAnswer>;
  /** Yes takes focus when a fresh grouping shows the question, not on every return to the step. */
  suggestFocus: boolean;

  // ── Google Sheets source (#1111) ──
  sourceMode: 'file' | 'sheet';
  sheetUrl: string;
  sheetTabs: GoogleSheetTab[] | null;
  tabChoices: SheetTabChoices;
  tabQueue: QueuedTab[];
  tabIndex: number;
  completedTabs: CompletedTab[];
  tabPreviews: TabPreviews;
  /**
   * Bumped on every workbook fetch. Preview keys and completed tabs carry it, so a late response
   * or a same-named tab from an earlier workbook can't be mistaken for the current one.
   */
  workbookId: number;
}

export function initialImportWizardState<F, O>(
  programId: string,
  customLifts: CustomLiftResponse[],
): ImportWizardState<F, O> {
  return {
    step: ImportStep.SOURCE,
    programId,
    file: null,
    preview: null,
    commitResult: null,
    commitErrors: null,
    assignErrors: null,
    error: null,
    busy: false,
    reviewMaxes: null,
    maxLiftText: new Map(),
    unknownLiftText: new Map(),
    reviewEdited: false,
    forgottenLifts: new Set(),
    keptSpellings: new Set(),
    plannedCommit: null,
    excludedKeys: new Set(),
    liftOverrides: new Map(),
    customLifts,
    createDrafts: new Map(),
    reviewFilter: 'all',
    selectedKeys: new Set(),
    lastSelectedKey: null,
    previewedColumnOverrides: NO_COLUMN_OVERRIDES,
    needsLiftSnapshot: new Set(),
    reviewEditsDiscarded: false,
    batchId: null,
    undoResult: null,
    columnOverrides: new Map(),
    assignRes: null,
    assignDraft: null,
    assignKey: null,
    assignNotice: null,
    scopesRead: null,
    rangeRead: null,
    assignLoads: 0,
    liftSaves: new Map(),
    failedLiftSaves: new Set(),
    suggestState: { phase: 'unasked' },
    suggestNotes: false,
    suggestAnswers: {},
    suggestFocus: false,
    sourceMode: 'file',
    sheetUrl: '',
    sheetTabs: null,
    tabChoices: {},
    tabQueue: [],
    tabIndex: 0,
    completedTabs: [],
    tabPreviews: {},
    workbookId: 0,
  };
}

/** Identifies one tab preview: which workbook fetch, program, tab and kind it was taken for. */
export function previewKey(workbookId: number, programId: string, tabName: string, kind: ImportKind): string {
  return [workbookId, programId, tabName, kind].join('\u0000');
}

/**
 * Kinds pre-selected when a workbook loads. Strength goals and program spec are listed but start
 * unchecked: a program-spec import rewrites the program.
 */
const DEFAULT_TAB_KINDS: readonly ImportKind[] = ['lift-records', 'training-maxes'];

/** Pre-selects the most confident tab for each default kind. */
export function defaultTabChoices(tabs: GoogleSheetTab[]): SheetTabChoices {
  const choices: SheetTabChoices = {};
  for (const kind of DEFAULT_TAB_KINDS) {
    const best = tabs
      .filter((t) => t.csv !== null && t.classification.type === kind)
      .sort((a, b) => b.classification.confidence - a.classification.confidence)[0];
    if (best) choices[best.name] = kind;
  }
  return choices;
}
