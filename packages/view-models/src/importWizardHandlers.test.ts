import type {
  ImportCommitResponse,
  ImportDelta,
  ImportDryRunResponse,
  ImportPreviewResponse,
  ImportUndoResponse,
} from '@lifting-logbook/types';
import { ImportStep } from './importSteps';
import {
  createImportWizardHandlers,
  createImportWizardRefs,
  type ImportRequestOpts,
  type ImportWizardClient,
  type ImportWizardPorts,
} from './importWizardHandlers';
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

function harness(client: Partial<ImportWizardClient<FakeFile>>) {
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
    csvFile: (csv, name) => ({ name, csv }),
    fileName: (file) => file.name,
    readApiError: () => null,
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
