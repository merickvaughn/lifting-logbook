import type { Dispatch, MutableRefObject } from 'react';
import type { CommitImportOpts } from '@lifting-logbook/api-client';
import type { ImportSuggestionsResponse, WeightUnit } from '@lifting-logbook/types';
import type { ImportTarget, ImportWizardAction, ImportWizardState } from '@lifting-logbook/view-models/import';
import type { WizardModel } from './useWizardModel';

/** The import wizard's state as the web app holds it: a browser `File`, and its API client's commit options. */
export type WizardState = ImportWizardState<File, CommitImportOpts>;
export type WizardDispatch = Dispatch<ImportWizardAction<File, CommitImportOpts>>;

/** A request the commit, dry run, Assign or suggestions call takes. */
export type ImportRequest = { file: File; opts?: CommitImportOpts };

/**
 * What the wizard's async handlers coordinate through, outside its state: values read after an
 * `await` to tell whether what the request was for is still current, and requests to abort.
 */
export interface WizardRefs {
  /**
   * Bumped every time a preview is stored or discarded. A handler reads it after an `await` to
   * detect that the preview it was acting on has since been replaced (Back → re-pick destination
   * mid-request), and bails out instead of writing to rows that no longer exist (#911 review).
   */
  previewGeneration: MutableRefObject<number>;
  /**
   * Every lift id created by this wizard session. Scopes the 409 branch's merge (#921): a lift the
   * refetch doesn't know about is kept only if this session created it, so one deleted elsewhere
   * isn't resurrected.
   */
  sessionCreatedLiftIds: MutableRefObject<Set<string>>;
  /** The overwrite-scope read in flight: a read the lifter has since moved on from is dropped. */
  scopesGeneration: MutableRefObject<number>;
  /** The overwrite-range read in flight, by its days. */
  rangeKey: MutableRefObject<string | null>;
  suggestAbort: MutableRefObject<AbortController | null>;
  /** Ready suggestions by Review request and notes choice, for this file. */
  suggestCache: MutableRefObject<Map<string, ImportSuggestionsResponse>>;
}

export interface WizardProps {
  /** Where this user can import to. The first is preselected. */
  programs: ImportTarget[];
  /** A fetch behind `programs` failed, so it may be missing some, including the active one. */
  programsLoadFailed: boolean;
  /**
   * Display-only preference for a read-only conversion hint. Imported training-max values are
   * directly-known (see docs/standards/training-max-precision.md) and always committed in lbs, so
   * the editable weight value itself is never converted.
   */
  unit: WeightUnit;
}

/** What each step's handlers are built from. */
export interface WizardContext {
  state: WizardState;
  dispatch: WizardDispatch;
  refs: WizardRefs;
  model: WizardModel;
  props: WizardProps;
}
