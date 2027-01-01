import type {
  ImportCommitResponse,
  ImportDelta,
  ImportDryRunResponse,
  ImportPreviewResponse,
  ImportUndoResponse,
} from '@lifting-logbook/types';
import { ImportStep } from './importSteps';
import { UNDO_ALREADY_GONE, completedTabSummary, undoSummary } from './importUndo';
import {
  createImportWizardHandlers,
  createImportWizardRefs,
  type ImportRequestOpts,
  type ImportWizardClient,
  type ImportWizardPorts,
} from './importWizard';
import { createImportWizardModeler } from './importWizardModel';
import type { ImportWizardAction } from './importWizardActions';
import { importWizardReducer } from './importWizardReducer';
import { initialImportWizardState, type ImportWizardState } from './importWizardState';

// The shared handlers driven as a wizard would drive them (#3279), with a stand-in file handle and
// a fake client: each await settles before the next render's handlers are built.
type FakeFile = { name: string; csv?: string };
type State = ImportWizardState<FakeFile, ImportRequestOpts>;
type Action = ImportWizardAction<FakeFile, ImportRequestOpts>;

const TODAY = '2026-12-29';
const PROGRAMS = [{ id: 'p1', name: 'My program' }];

const create = (rowIndex: number): ImportDelta => ({ key: `__row_${rowIndex}`, label: 'Squat', kind: 'create', status: 'ok', rowIndex });

function previewOf(deltas: ImportDelta[]): ImportPreviewResponse {
  return {
    classification: { type: 'lift-records', confidence: 1, bucket: 'high', reasons: [], alternatives: [] },
    destination: 'lift-records',
    columnMappings: [],
    preview: { creates: deltas.length, updates: 0, skips: 0, unresolved: 0, deltas },
    errors: [],
  } as unknown as ImportPreviewResponse;
}

function harness(
  client: Partial<ImportWizardClient<FakeFile>>,
  readApiError: ImportWizardPorts<FakeFile>['readApiError'] = () => null,
  csvFile: ImportWizardPorts<FakeFile>['csvFile'] = (csv, name) => ({ name, csv }),
) {
  let state: State = initialImportWizardState<FakeFile, ImportRequestOpts>('p1', []);
  const actions: Action[] = [];
  const dispatch = (action: Action) => {
    actions.push(action);
    state = importWizardReducer(state, action);
  };
  const logError = jest.fn();
  const ports: ImportWizardPorts<FakeFile> = {
    client: client as ImportWizardClient<FakeFile>,
    logError,
    today: () => TODAY,
    csvFile,
    fileName: (file) => file.name,
    readApiError,
    newAbortController: () => ({ signal: { aborted: false }, abort: () => undefined }),
  };
  const refs = createImportWizardRefs();
  const modeler = createImportWizardModeler();
  const handlers = () =>
    createImportWizardHandlers({ state, dispatch, refs, model: modeler(state, PROGRAMS, TODAY), programs: PROGRAMS, ports });
  return { handlers, dispatch, actions, logError, state: () => state };
}

describe('createImportWizardHandlers (#3279)', () => {
  it('previews, dry-runs, commits and undoes a file through the client', async () => {
    const file: FakeFile = { name: 'history.csv' };
    const preview = previewOf([create(1), create(2)]);
    const counts = { created: 2, updated: 0, skipped: 0 } as unknown as ImportDryRunResponse;
    const committed = { ...counts, batchId: 'b1' } as unknown as ImportCommitResponse;
    const undone = { removed: 2 } as unknown as ImportUndoResponse;
    const client = {
      previewImport: jest.fn().mockResolvedValue(preview),
      dryRunImport: jest.fn().mockResolvedValue({ ok: true, data: counts }),
      commitImport: jest.fn().mockResolvedValue({ ok: true, data: committed }),
      undoImport: jest.fn().mockResolvedValue(undone),
    };
    const h = harness(client);
    h.dispatch({ type: 'set', patch: { file } });

    await h.handlers().source.handleAnalyze();
    expect(client.previewImport).toHaveBeenCalledWith('p1', file, undefined, { today: TODAY });
    expect(h.state().step).toBe(ImportStep.CLASSIFY);
    expect(h.actions.map((a) => a.type)).toContain('previewLoaded');

    await h.handlers().source.enterReview();
    expect(h.state().step).toBe(ImportStep.REVIEW);

    await h.handlers().commit.enterPreview();
    // A lift-records dry run carries the lifter's day, and the split to training maxes.
    expect(client.dryRunImport).toHaveBeenCalledWith('p1', file, 'lift-records', { splitDest: true, today: TODAY });
    expect(h.state().step).toBe(ImportStep.PREVIEW);
    expect(h.state().plannedCommit?.counts).toBe(counts);

    await h.handlers().commit.handleCommit();
    expect(client.commitImport).toHaveBeenCalledWith('p1', file, 'lift-records', { splitDest: true, today: TODAY });
    expect(h.state().step).toBe(ImportStep.DONE);
    expect(h.state().batchId).toBe('b1');

    await h.handlers().commit.handleUndo();
    expect(client.undoImport).toHaveBeenCalledWith('p1', 'b1', TODAY);
    expect(h.state().undoResult).toBe(undone);
    expect(h.logError).not.toHaveBeenCalled();
  });

  // #3460: an import undone elsewhere, or reset, answers 404. That's not a failure to show as
  // "HTTP 404": the import is gone, so the entry stops offering Undo and says so.
  describe('an undo of an import that is already gone (#3460)', () => {
    const gone = Object.assign(new Error('Import batch b1 not found'), { name: 'ApiClientError', status: 404, code: 'import-batch-not-found' });
    const goneUndo = (batchId: string) => ({ batchId, restored: 0, removed: 0, skipped: 0, flagged: [], alreadyGone: true });

    it('marks Done’s import as already undone, with no error', async () => {
      const h = harness({ undoImport: jest.fn().mockRejectedValue(gone) });
      h.dispatch({ type: 'set', patch: { batchId: 'b1' } });

      await h.handlers().commit.handleUndo();

      expect(h.state().undoResult).toEqual(goneUndo('b1'));
      const result = h.state().undoResult;
      expect(result && undoSummary(result)).toBe(UNDO_ALREADY_GONE);
      expect(h.state().error).toBeNull();
      expect(h.logError).not.toHaveBeenCalled();
    });

    it('marks an earlier tab as already undone, so it no longer offers Undo', async () => {
      const h = harness({ undoImport: jest.fn().mockRejectedValue(gone) });
      const tab = {
        name: 'Maxes',
        workbookId: 1,
        kind: 'training-maxes' as const,
        programId: 'p1',
        result: { destination: 'training-maxes', batchId: 'b2', created: 1, updated: 0, skipped: 0 } as ImportCommitResponse,
        batchId: 'b2',
        undo: null,
      };
      h.dispatch({ type: 'tabCompleted', tab });

      const [queued] = h.state().completedTabs;
      if (!queued) throw new Error('the tab was not recorded');
      await h.handlers().source.handleUndoCompletedTab(queued);

      const [entry] = h.state().completedTabs;
      expect(entry?.undo).toEqual(goneUndo('b2'));
      expect(entry && completedTabSummary(entry).undone).toBe('Already undone: nothing was left to undo.');
      expect(h.state().error).toBeNull();
    });

    it('shows a 404 for anything but the import itself as a failure, and logs it', async () => {
      // A program deleted since, or a record the undo needed going missing mid-way: the import
      // is still there, so Undo must stay offered and the failure reach telemetry.
      const other = Object.assign(new Error("Program 'p1' not found"), { name: 'ApiClientError', status: 404, code: 'program-not-found' });
      const h = harness({ undoImport: jest.fn().mockRejectedValue(other) });
      h.dispatch({ type: 'set', patch: { batchId: 'b1' } });

      await h.handlers().commit.handleUndo();

      expect(h.state().undoResult).toBeNull();
      expect(h.state().error).not.toBeNull();
      expect(h.logError).toHaveBeenCalledWith('undoImport', other, { programId: 'p1', batchId: 'b1' });
    });

    it('still shows any other failure as one', async () => {
      const failure = Object.assign(new Error('Undo import failed (HTTP 500)'), { name: 'ApiClientError', status: 500 });
      const h = harness({ undoImport: jest.fn().mockRejectedValue(failure) });
      h.dispatch({ type: 'set', patch: { batchId: 'b1' } });

      await h.handlers().commit.handleUndo();

      expect(h.state().undoResult).toBeNull();
      expect(h.state().error).toBe('Undo import failed (HTTP 500)');
    });
  });

  it('logs a failed request by its op, and returns to Source with its message', async () => {
    const failure = new Error('Import preview failed (HTTP 500)');
    const h = harness({ previewImport: jest.fn().mockRejectedValue(failure) });
    h.dispatch({ type: 'set', patch: { file: { name: 'x.csv' } } });

    await h.handlers().source.handleAnalyze();

    expect(h.logError).toHaveBeenCalledWith('previewImport', failure, { programId: 'p1' });
    expect(h.state().step).toBe(ImportStep.SOURCE);
    expect(h.state().error).toBe('Import preview failed (HTTP 500)');
  });

  it('rebuilds a training-max file through the csvFile port, named after the upload', async () => {
    const preview = {
      ...previewOf([]),
      classification: { type: 'training-maxes', confidence: 1, bucket: 'high', reasons: [], alternatives: [] },
      destination: 'training-maxes',
    } as unknown as ImportPreviewResponse;
    const dryRunImport = jest.fn().mockResolvedValue({ ok: true, data: {} });
    const h = harness({ previewImport: jest.fn().mockResolvedValue(preview), dryRunImport });
    h.dispatch({ type: 'set', patch: { file: { name: 'maxes.csv' } } });
    await h.handlers().source.handleAnalyze();
    await h.handlers().source.enterReview();

    await h.handlers().commit.enterPreview();

    const sent = dryRunImport.mock.calls[0]?.[1] as FakeFile;
    expect(sent.name).toBe('maxes.csv');
    expect(typeof sent.csv).toBe('string');
  });

  it('shows a csvFile port that throws as a failed preview, not an unhandled rejection (#3292 review)', async () => {
    const preview = {
      ...previewOf([]),
      classification: { type: 'training-maxes', confidence: 1, bucket: 'high', reasons: [], alternatives: [] },
      destination: 'training-maxes',
    } as unknown as ImportPreviewResponse;
    const dryRunImport = jest.fn();
    const h = harness({ previewImport: jest.fn().mockResolvedValue(preview), dryRunImport }, () => null, () => {
      throw new Error('No space left on device');
    });
    h.dispatch({ type: 'set', patch: { file: { name: 'maxes.csv' } } });
    await h.handlers().source.handleAnalyze();
    await h.handlers().source.enterReview();

    await expect(h.handlers().commit.enterPreview()).resolves.toBeUndefined();

    expect(dryRunImport).not.toHaveBeenCalled();
    expect(h.state().error).toBe('No space left on device');
    expect(h.state().busy).toBe(false);
    expect(h.logError).toHaveBeenCalledWith('dryRunImport', expect.any(Error), expect.objectContaining({ programId: 'p1' }));
  });
});

/** A refusal as the client throws it, and how the port reads it. */
class FakeApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: Record<string, unknown>,
    message = `HTTP ${status} for /lifts/Secret Lift`,
  ) {
    super(message);
  }
}
const readFake: ImportWizardPorts<FakeFile>['readApiError'] = (e) =>
  e instanceof FakeApiError
    ? { status: e.status, code: e.code, body: e.body, withMessage: (message) => new FakeApiError(e.status, e.code, {}, message) }
    : null;

describe('the handlers read coded API errors through the port (#3285 review)', () => {
  async function atReview(client: Partial<ImportWizardClient<FakeFile>>) {
    const h = harness({ previewImport: jest.fn().mockResolvedValue(previewOf([create(1)])), ...client }, readFake);
    h.dispatch({ type: 'set', patch: { file: { name: 'lifts.csv' } } });
    await h.handlers().source.handleAnalyze();
    await h.handlers().source.enterReview();
    return h;
  }

  it('shows the per-row errors of a refused grouping, with no top-level message', async () => {
    const errors = [{ row: 2, code: 'weight-invalid', message: 'bad weight' }];
    const h = await atReview({ assignImport: jest.fn().mockRejectedValue(new FakeApiError(400, 'validation-failed', { errors })) });

    expect(await h.handlers().assign.loadAssign(null)).toBe(false);

    expect(h.state().assignErrors).toEqual({ errors, errorTotal: 1, errorCodes: ['weight-invalid'] });
    expect(h.state().error).toBeNull();
  });

  it('keeps the grouping and shows the new counts when what would be replaced changed', async () => {
    const counts = { sets: 3, macrocycles: 1, current: 0, shortened: 0 };
    const h = await atReview({
      dryRunImport: jest.fn().mockRejectedValue(new FakeApiError(409, 'overwrite-counts-changed', { counts })),
    });

    await h.handlers().commit.enterPreview();

    expect(h.actions).toContainEqual(expect.objectContaining({ type: 'countsChanged', counts }));
    expect(h.logError).toHaveBeenCalledWith('dryRunImport', new Error('overwrite-counts-changed'), expect.anything());
  });

  it('groups the file again when the server refuses its breakdown', async () => {
    const assignImport = jest.fn().mockResolvedValue({ macrocycles: [], lifts: [] });
    const h = await atReview({
      dryRunImport: jest.fn().mockRejectedValue(new FakeApiError(400, 'breakdown-mismatch', {})),
      assignImport,
    });

    await h.handlers().commit.enterPreview();

    expect(h.actions.map((a) => a.type)).toContain('breakdownRefused');
    expect(assignImport).toHaveBeenCalledTimes(1);
  });

  it('reports a failed lift save by its status, through the error the port builds', async () => {
    const h = harness({ patchLiftMetadata: jest.fn().mockRejectedValue(new FakeApiError(409, 'conflict', {})) }, readFake);

    await h.handlers().assign.saveLiftProgression({ name: 'Secret Lift', metadataLift: 'secret-lift' } as never, 'linear' as never);

    const reported = h.logError.mock.calls[0]?.[1] as FakeApiError;
    expect(h.logError.mock.calls[0]?.[0]).toBe('patchLiftMetadata');
    expect(reported).toBeInstanceOf(FakeApiError);
    // The lift's name, in the client's own message, is left out.
    expect(reported.code).toBe('conflict');
    expect(reported.message).toBe('Saving a lift progression failed (409)');
  });
});

describe('createImportWizardModeler (#3279)', () => {
  it('returns the same Review counts while the rows and exclusions are unchanged', () => {
    const modeler = createImportWizardModeler();
    let state: State = initialImportWizardState<FakeFile, ImportRequestOpts>('p1', []);
    state = importWizardReducer(state, { type: 'previewLoaded', res: previewOf([create(1)]) });
    const first = modeler(state, PROGRAMS, TODAY);
    // A keystroke elsewhere in the state, as the remap input makes.
    const typed = importWizardReducer(state, { type: 'set', patch: { sheetUrl: 'h' } });
    expect(modeler(typed, PROGRAMS, TODAY).reviewCounts).toBe(first.reviewCounts);

    const excluded = importWizardReducer(typed, { type: 'rowExcluded', key: '__row_1' });
    expect(modeler(excluded, PROGRAMS, TODAY).reviewCounts).not.toBe(first.reviewCounts);
  });
});
