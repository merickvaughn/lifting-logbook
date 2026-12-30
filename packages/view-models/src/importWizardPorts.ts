import type {
  CustomLiftResponse,
  GoogleSheetWorkbookResponse,
  ImportAssignResponse,
  ImportBreakdown,
  ImportCommitResponse,
  ImportDryRunResponse,
  ImportErrorList,
  ImportKind,
  ImportOverwriteCounts,
  ImportOverwriteCountsResponse,
  ImportPreviewResponse,
  ImportSuggestionsResponse,
  ImportUndoResponse,
  LiftClassification,
  LiftProgressionType,
} from '@lifting-logbook/types';
import type { ImportTarget } from './importSteps';
import type { ImportWizardAction } from './importWizardActions';
import type { ImportApiError } from './importWizardErrors';
import type { ImportWizardModel } from './importWizardModel';
import type { ImportWizardState } from './importWizardState';

// The import wizard's request handlers (#991) are shared by the web and mobile wizards (#3279), one
// file per step. They take everything platform-specific as the ports below: the API client, the
// error log, the lifter's day, how to make a CSV file, and how to read an API error. Each app's
// hook holds the state and refs.

/** The options an import request takes; the same shape as the API client's `CommitImportOpts`. */
export interface ImportRequestOpts {
  overrides?: Record<string, string> | undefined;
  excludeKeys?: string[] | undefined;
  liftOverrides?: Record<number, string> | undefined;
  liftNames?: Record<string, string> | undefined;
  splitDest?: boolean | undefined;
  breakdown?: ImportBreakdown | undefined;
  today?: string | undefined;
  rememberLifts?: Record<string, string> | undefined;
}

export type AssignOpts = Pick<ImportRequestOpts, 'overrides' | 'excludeKeys' | 'liftOverrides' | 'splitDest' | 'today'>;

/** A dry run's or commit's result: its counts, or the rows that block it. */
export type ImportCommitResult<T> = { ok: true; data: T } | ({ ok: false } & ImportErrorList);

/** A request the wizard can abort, as `AbortController` gives one. */
export interface ImportAbortHandle {
  readonly signal: { readonly aborted: boolean };
  abort(): void;
}

/** The API calls the wizard makes, with `F` the client's file handle. The API client has them all. */
export interface ImportWizardClient<F> {
  previewImport: (
    program: string,
    file: F,
    destination?: ImportKind,
    opts?: Pick<ImportRequestOpts, 'overrides' | 'liftOverrides' | 'today'>,
  ) => Promise<ImportPreviewResponse>;
  dryRunImport: (
    program: string,
    file: F,
    destination: ImportKind,
    opts?: ImportRequestOpts,
  ) => Promise<ImportCommitResult<ImportDryRunResponse>>;
  commitImport: (
    program: string,
    file: F,
    destination: ImportKind,
    opts?: ImportRequestOpts,
  ) => Promise<ImportCommitResult<ImportCommitResponse>>;
  undoImport: (program: string, batchId: string, today: string) => Promise<ImportUndoResponse>;
  assignImport: (program: string, file: F, opts?: AssignOpts) => Promise<ImportAssignResponse>;
  // A method, not a property like the rest, so its parameters are compared both ways: the client
  // takes the platform's `AbortSignal`, which view-models (no DOM lib) can only name by the part it
  // reads. The rest are properties so each app's client is checked against them one way (#3285).
  suggestImport(
    program: string,
    file: F,
    opts: AssignOpts & { notes: boolean },
    signal?: ImportAbortHandle['signal'],
  ): Promise<ImportSuggestionsResponse>;
  fetchCustomLifts: () => Promise<CustomLiftResponse[]>;
  createCustomLift: (body: {
    name: string;
    classification: LiftClassification;
  }) => Promise<{ ok: true; data: CustomLiftResponse } | { ok: false; conflictMessage: string }>;
  patchLiftMetadata: (lift: string, body: { progression: LiftProgressionType }) => Promise<unknown>;
  fetchGoogleSheetWorkbook: (program: string, url: string) => Promise<GoogleSheetWorkbookResponse>;
  fetchOverwriteCounts: (program: string) => Promise<ImportOverwriteCountsResponse>;
  fetchOverwriteRangeCounts: (program: string, from: string, to: string) => Promise<ImportOverwriteCounts>;
}

/** Everything platform-specific the handlers use. */
export interface ImportWizardPorts<F> {
  client: ImportWizardClient<F>;
  /** Reports a failed request. Context carries ids and op details only, never the file's text. */
  logError(operation: string, error: unknown, context?: Record<string, unknown>): void;
  /** The lifter's local day, `YYYY-MM-DD`. */
  today(): string;
  /** A CSV file holding `csv`, named `name`: a rebuilt training-max file, or a Google Sheets tab. */
  csvFile(csv: string, name: string): F;
  fileName(file: F): string;
  /** The status, code and body of an error the API client threw for a refused request, else null. */
  readApiError(error: unknown): ImportApiError | null;
  newAbortController(): ImportAbortHandle;
}

/** A value the handlers read after an `await`, held outside the state, as a React ref is. */
export interface ImportRef<T> {
  current: T;
}

/**
 * What the wizard's async handlers coordinate through, outside its state: values read after an
 * `await` to tell whether what the request was for is still current, and requests to abort.
 */
export interface ImportWizardRefs {
  /**
   * Bumped every time a preview is stored or discarded. A handler reads it after an `await` to
   * detect that the preview it was acting on has since been replaced (Back → re-pick destination
   * mid-request), and bails out instead of writing to rows that no longer exist (#911 review).
   */
  previewGeneration: ImportRef<number>;
  /**
   * Every lift id created by this wizard session. Scopes the 409 branch's merge (#921): a lift the
   * refetch doesn't know about is kept only if this session created it, so one deleted elsewhere
   * isn't resurrected.
   */
  sessionCreatedLiftIds: ImportRef<Set<string>>;
  /** The overwrite-scope read in flight: a read the lifter has since moved on from is dropped. */
  scopesGeneration: ImportRef<number>;
  /** The overwrite-range read in flight, by its days. */
  rangeKey: ImportRef<string | null>;
  suggestAbort: ImportRef<ImportAbortHandle | null>;
  /** Ready suggestions by Review request and notes choice, for this file. */
  suggestCache: ImportRef<Map<string, ImportSuggestionsResponse>>;
}

/** Fresh refs for one wizard instance. */
export function createImportWizardRefs(): ImportWizardRefs {
  return {
    previewGeneration: { current: 0 },
    sessionCreatedLiftIds: { current: new Set<string>() },
    scopesGeneration: { current: 0 },
    rangeKey: { current: null },
    suggestAbort: { current: null },
    suggestCache: { current: new Map<string, ImportSuggestionsResponse>() },
  };
}

/** A request the commit, dry run, Assign or suggestions call takes. */
export type ImportRequest<F> = { file: F; opts?: ImportRequestOpts };

/** What each step's handlers are built from. */
export interface ImportWizardContext<F> {
  state: ImportWizardState<F, ImportRequestOpts>;
  dispatch: (action: ImportWizardAction<F, ImportRequestOpts>) => void;
  refs: ImportWizardRefs;
  model: ImportWizardModel;
  /** Where this user can import to. */
  programs: readonly ImportTarget[];
  ports: ImportWizardPorts<F>;
}

/** An error's message, or `fallback` for a thrown value that isn't an `Error`. */
export const messageOf = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
