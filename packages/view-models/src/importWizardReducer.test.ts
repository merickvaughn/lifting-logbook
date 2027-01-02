import { importErrorList } from '@lifting-logbook/core';
import type {
  CustomLiftResponse,
  ImportCommitResponse,
  ImportDelta,
  ImportPreviewResponse,
  ImportSpellingCollision,
} from '@lifting-logbook/types';
import { NO_COLUMN_OVERRIDES } from './importReview';
import { ImportStep } from './importSteps';
import { importWizardReducer, type ImportWizardAction } from './importWizardReducer';
import { initialImportWizardState, type ImportWizardState } from './importWizardState';

// The wizard's state as the web app holds it, with a stand-in for its File and commit options.
type State = ImportWizardState<string, { tag: string }>;
type Action = ImportWizardAction<string, { tag: string }>;

const reduce = (state: State, ...actions: Action[]): State => actions.reduce(importWizardReducer, state);

function ambiguous(rowIndex: number, originalLift: string): ImportDelta {
  return { key: `__ambiguous_${rowIndex}`, label: originalLift, kind: 'create', status: 'ambiguous', rowIndex, originalLift };
}

function previewOf(deltas: ImportDelta[], extra: Partial<ImportPreviewResponse> = {}): ImportPreviewResponse {
  return {
    classification: { type: 'lift-records', confidence: 1, bucket: 'high', reasons: [], alternatives: [] },
    destination: 'lift-records',
    columnMappings: [],
    preview: { creates: deltas.length, updates: 0, skips: 0, unresolved: 0, deltas },
    errors: [],
    ...extra,
  } as ImportPreviewResponse;
}

const custom = (id: string, name: string): CustomLiftResponse => ({ id, name }) as CustomLiftResponse;

function start(): State {
  return initialImportWizardState<string, { tag: string }>('p1', [custom('c1', 'Zercher Squat')]);
}

/** A state with a preview in Review and some edits made to it, so a reset has something to clear. */
function edited(): State {
  return reduce(
    start(),
    { type: 'set', patch: { file: 'file.csv' } },
    { type: 'stepSet', step: ImportStep.REVIEW },
    { type: 'previewLoaded', res: previewOf([ambiguous(1, 'Squats'), ambiguous(2, 'Squats')]) },
    { type: 'columnMapped', sourceHeader: 'Wt', value: 'weight', originalField: '' },
    { type: 'rowExcluded', key: '__ambiguous_2' },
    { type: 'rowSelectToggled', key: '__ambiguous_1', shift: false, keys: [] },
    { type: 'liftTextChanged', rowIndex: 1, text: 'Squat' },
    { type: 'createDraftFailed', rowIndex: 1, error: 'taken' },
    { type: 'maxLiftTextChanged', lift: 'x', text: 'Bench' },
    { type: 'rememberToggled', spelling: 'Squats', remember: false },
    { type: 'set', patch: { commitErrors: importErrorList([{ row: 1, code: 'weight-invalid', message: 'bad' }]), batchId: 'b1', error: 'oops' } },
  );
}

describe('importWizardReducer', () => {
  it('starts at Source with the program and custom lifts it was given', () => {
    const state = start();
    expect(state.step).toBe(ImportStep.SOURCE);
    expect(state.programId).toBe('p1');
    expect(state.customLifts.map((l) => l.id)).toEqual(['c1']);
    expect(state.previewedColumnOverrides).toBe(NO_COLUMN_OVERRIDES);
  });

  it('records a Google Sheets tab once when its commit is reported twice (#3415 review)', () => {
    const tab = (batchId: string | null) => ({
      name: 'Maxes',
      workbookId: 1,
      kind: 'training-maxes' as const,
      programId: 'p1',
      result: { destination: 'training-maxes' as const, created: 1, updated: 0, skipped: 0, batchId },
      batchId,
      undo: null,
    });
    const state = reduce(start(), { type: 'tabCompleted', tab: tab('b1') }, { type: 'tabCompleted', tab: tab('b1') }, { type: 'tabCompleted', tab: tab('b2') });
    expect(state.completedTabs.map((t) => t.batchId)).toEqual(['b1', 'b2']);
  });

  describe('clearing per-preview row state', () => {
    it('clears every row-keyed edit when a new preview loads, and the column overrides with them', () => {
      const before = edited();
      expect(before.excludedKeys.size).toBe(1);
      const res = previewOf([ambiguous(1, 'Bench')]);
      const state = reduce(before, { type: 'previewLoaded', res });
      expect(state.preview).toBe(res);
      expect(state.liftOverrides.size).toBe(0);
      expect(state.createDrafts.size).toBe(0);
      expect(state.excludedKeys.size).toBe(0);
      expect(state.selectedKeys.size).toBe(0);
      expect(state.lastSelectedKey).toBeNull();
      expect(state.maxLiftText.size).toBe(0);
      expect(state.forgottenLifts.size).toBe(0);
      expect(state.reviewEdited).toBe(false);
      expect(state.commitErrors).toBeNull();
      expect(state.columnOverrides.size).toBe(0);
      expect(state.previewedColumnOverrides).toBe(NO_COLUMN_OVERRIDES);
      // Not row state: the file and the lifts created this session stay.
      expect(state.file).toBe('file.csv');
      expect(state.customLifts).toHaveLength(1);
    });

    it('keeps the column overrides when only the rows are cleared, as a column remap does', () => {
      const state = reduce(edited(), { type: 'previewRowsCleared' });
      expect(state.excludedKeys.size).toBe(0);
      expect(state.columnOverrides.get('Wt')).toBe('weight');
    });

    it('drops the Assign grouping and its suggestions with the rows', () => {
      const withAssign = reduce(edited(), {
        type: 'set',
        patch: { assignNotice: 'n', assignKey: 'k', suggestState: { phase: 'declined' }, suggestAnswers: { 0: 'accepted' } },
      });
      const state = reduce(withAssign, { type: 'previewRowsCleared' });
      expect(state.assignNotice).toBeNull();
      expect(state.assignKey).toBeNull();
      expect(state.suggestState).toEqual({ phase: 'unasked' });
      expect(state.suggestAnswers).toEqual({});
    });
  });

  describe('resetting', () => {
    it('clears the file and its edits for the next tab, keeping the workbook run', () => {
      const withRun = reduce(edited(), {
        type: 'set',
        patch: { tabQueue: [{ name: 'A', csv: 'x', kind: 'lift-records' }], tabIndex: 0, sheetUrl: 'u' },
      });
      const state = reduce(withRun, { type: 'fileReset' });
      expect(state.file).toBeNull();
      expect(state.preview).toBeNull();
      expect(state.batchId).toBeNull();
      expect(state.error).toBeNull();
      expect(state.columnOverrides.size).toBe(0);
      expect(state.reviewFilter).toBe('all');
      expect(state.tabQueue).toHaveLength(1);
      expect(state.customLifts).toHaveLength(1);
    });

    it('starts over at Source with no workbook run on a full reset', () => {
      const withRun = reduce(edited(), {
        type: 'set',
        patch: {
          sheetTabs: [],
          tabChoices: { A: 'lift-records' },
          tabQueue: [{ name: 'A', csv: 'x', kind: 'lift-records' }],
          tabIndex: 1,
          tabPreviews: { k: { status: 'loading' } },
        },
      });
      const state = reduce(withRun, { type: 'wizardReset' });
      expect(state.step).toBe(ImportStep.SOURCE);
      expect(state.file).toBeNull();
      expect(state.sheetTabs).toBeNull();
      expect(state.tabChoices).toEqual({});
      expect(state.tabQueue).toEqual([]);
      expect(state.tabIndex).toBe(0);
      expect(state.tabPreviews).toEqual({});
      expect(state.completedTabs).toEqual([]);
      expect(state.customLifts).toHaveLength(1);
    });
  });

  describe('selecting rows', () => {
    const keys = ['a', 'b', 'c', 'd', 'e'];

    it('toggles a row on a plain click', () => {
      const on = reduce(start(), { type: 'rowSelectToggled', key: 'b', shift: false, keys });
      expect([...on.selectedKeys]).toEqual(['b']);
      const off = reduce(on, { type: 'rowSelectToggled', key: 'b', shift: false, keys });
      expect(off.selectedKeys.size).toBe(0);
    });

    it('selects the range from the last row clicked on a shift-click, in either direction', () => {
      const down = reduce(
        start(),
        { type: 'rowSelectToggled', key: 'b', shift: false, keys },
        { type: 'rowSelectToggled', key: 'd', shift: true, keys },
      );
      expect([...down.selectedKeys].sort()).toEqual(['b', 'c', 'd']);
      const up = reduce(
        start(),
        { type: 'rowSelectToggled', key: 'e', shift: false, keys },
        { type: 'rowSelectToggled', key: 'c', shift: true, keys },
      );
      expect([...up.selectedKeys].sort()).toEqual(['c', 'd', 'e']);
    });

    it('excludes the selected rows and clears the selection', () => {
      const state = reduce(
        start(),
        { type: 'rowSelectToggled', key: 'a', shift: false, keys },
        { type: 'rowSelectToggled', key: 'c', shift: true, keys },
        { type: 'selectedExcluded' },
      );
      expect([...state.excludedKeys].sort()).toEqual(['a', 'b', 'c']);
      expect(state.selectedKeys.size).toBe(0);
    });

    it('ticks every shown row from the header checkbox, and clears them (#2309)', () => {
      const all = reduce(start(), { type: 'shownSelectionSet', keys: ['b', 'c'], selected: true });
      expect([...all.selectedKeys].sort()).toEqual(['b', 'c']);
      const none = reduce(all, { type: 'shownSelectionSet', keys: ['b', 'c'], selected: false });
      expect(none.selectedKeys.size).toBe(0);
    });

    it('unticks rows a filter hides and keeps the rows still shown (#2309)', () => {
      const ticked = reduce(
        start(),
        { type: 'rowSelectToggled', key: 'a', shift: false, keys },
        { type: 'rowSelectToggled', key: 'c', shift: false, keys },
      );
      const pruned = reduce(ticked, { type: 'selectionPruned', keys: ['b', 'c', 'd'] });
      expect([...pruned.selectedKeys]).toEqual(['c']);
      expect(pruned.lastSelectedKey).toBe('c');
      // Exclude selected then leaves the hidden row alone.
      expect([...reduce(pruned, { type: 'selectedExcluded' }).excludedKeys]).toEqual(['c']);
    });

    it('returns the same state when the prune hides nothing ticked (#2309)', () => {
      const ticked = reduce(start(), { type: 'rowSelectToggled', key: 'b', shift: false, keys });
      expect(reduce(ticked, { type: 'selectionPruned', keys })).toBe(ticked);
    });
  });

  describe('resolving a created lift across matching rows', () => {
    const deltas = [ambiguous(1, 'Squats'), ambiguous(2, 'Squats'), ambiguous(3, 'Squats'), ambiguous(4, 'Lunge'), ambiguous(5, '')];

    it('resolves the triggering row and every untouched row with the same file text', () => {
      const state = reduce(start(), {
        type: 'liftResolved',
        deltas,
        excludedKeys: new Set(),
        matchOriginalLift: 'Squats',
        liftId: 'c9',
        rowIndex: 1,
      });
      expect([...state.liftOverrides]).toEqual([
        [1, 'c9'],
        [2, 'c9'],
        [3, 'c9'],
      ]);
      expect(state.reviewEdited).toBe(true);
    });

    it('leaves a row the lifter remapped differently, and an excluded row', () => {
      const state = reduce(
        start(),
        { type: 'liftTextChanged', rowIndex: 2, text: 'Front Squat' },
        {
          type: 'liftResolved',
          deltas,
          excludedKeys: new Set(['__ambiguous_3']),
          matchOriginalLift: 'Squats',
          liftId: 'c9',
          rowIndex: 1,
        },
      );
      expect(state.liftOverrides.get(1)).toBe('c9');
      expect(state.liftOverrides.get(2)).toBe('Front Squat');
      expect(state.liftOverrides.has(3)).toBe(false);
    });

    it('resolves only its own row for a blank file name', () => {
      const blanks = [ambiguous(5, ''), ambiguous(6, '')];
      const state = reduce(start(), {
        type: 'liftResolved',
        deltas: blanks,
        excludedKeys: new Set(),
        matchOriginalLift: '',
        liftId: 'c9',
        rowIndex: 5,
      });
      expect([...state.liftOverrides]).toEqual([[5, 'c9']]);
    });

    it('tracks a create from start to failure, and clears the error when the row is retyped', () => {
      const started = reduce(start(), { type: 'createStarted', rowIndex: 1, classification: 'compound', name: 'Squats' });
      expect(started.createDrafts.get(1)).toEqual({ classification: 'compound', busy: true, error: null, name: 'Squats' });
      const failed = reduce(started, { type: 'createDraftFailed', rowIndex: 1, error: 'exists' });
      expect(failed.createDrafts.get(1)).toEqual({ classification: 'compound', busy: false, error: 'exists', name: 'Squats' });
      const retyped = reduce(failed, { type: 'liftTextChanged', rowIndex: 1, text: 'Squat 2' });
      expect(retyped.createDrafts.get(1)?.error).toBeNull();
      expect(retyped.liftOverrides.get(1)).toBe('Squat 2');
    });

    it('keeps a lift this session created that a refetch has not caught up with, and drops one deleted elsewhere', () => {
      const state = reduce(
        start(),
        { type: 'customLiftAdded', lift: custom('c2', 'Mine') },
        { type: 'customLiftsRefetched', fetched: [custom('c3', 'Theirs')], sessionCreated: new Set(['c2']) },
      );
      expect(state.customLifts.map((l) => l.id)).toEqual(['c3', 'c2']);
    });

    it('turns a row holding a dropped lift back into its name', () => {
      const state = reduce(
        start(),
        { type: 'liftTextChanged', rowIndex: 1, text: 'c1' },
        { type: 'customLiftsReplaced', latest: [], droppedNames: new Map([['c1', 'Zercher Squat']]) },
      );
      expect(state.customLifts).toEqual([]);
      expect(state.liftOverrides.get(1)).toBe('Zercher Squat');
    });
  });

  describe('keeping a spelling-collision row as a custom lift', () => {
    const storedRow = { spelling: 'Squat', lift: 'back-squat', weight: 300, dateUpdated: '2025-03-01' };
    const olderRow = { spelling: 'BS', lift: 'back-squat', weight: 280, dateUpdated: '2025-02-01' };
    const collision: ImportSpellingCollision = { key: 'back-squat', label: 'Back Squat', rows: [storedRow, olderRow] };
    const withMaxes = () =>
      reduce(start(), {
        type: 'set',
        patch: { reviewMaxes: [{ lift: 'back-squat', label: 'Squat', weight: '305', date: undefined }] },
      });

    it('moves the stored row, with its edited weight, to the new lift, and lets the older row take its place', () => {
      const state = reduce(withMaxes(), {
        type: 'collisionRowKept',
        collision,
        row: storedRow,
        lift: custom('c5', 'Squat'),
      });
      expect(state.reviewMaxes).toEqual([
        { lift: 'back-squat', label: 'Squat', weight: '280', date: '2025-02-01' },
        { lift: 'c5', label: 'Squat', weight: '305', date: undefined },
      ]);
      expect([...state.keptSpellings]).toEqual(['back-squat|Squat']);
      expect(state.reviewEdited).toBe(true);
    });

    it('adds an older row under its new lift with the file weight, leaving the stored row alone', () => {
      const state = reduce(withMaxes(), {
        type: 'collisionRowKept',
        collision,
        row: olderRow,
        lift: custom('c6', 'BS'),
      });
      expect(state.reviewMaxes).toEqual([
        { lift: 'back-squat', label: 'Squat', weight: '305', date: undefined },
        { lift: 'c6', label: 'BS', weight: '280', date: '2025-02-01' },
      ]);
    });
  });

  describe('entering Review', () => {
    it('lists training maxes from the preview and pre-fills a suggested lift without overwriting typed text', () => {
      const deltas: ImportDelta[] = [
        { key: 'squat', label: 'Squat', kind: 'create', after: '300', date: '2025-01-01' },
        { key: 'mystery', label: 'Mystery', kind: 'update', before: '1', after: '2' },
        { key: 'bench', label: 'Bench', kind: 'skip' },
      ];
      const state = reduce(
        start(),
        { type: 'maxLiftTextChanged', lift: 'typed', text: 'mine' },
        {
          type: 'reviewEntered',
          rows: previewOf(deltas).preview,
          rowsReplaced: false,
          editsDiscarded: true,
          destination: 'training-maxes',
          suggested: new Map([
            ['mystery', 'Deadlift'],
            ['typed', 'Squat'],
          ]),
          resolvedSpellings: new Map(),
        },
      );
      expect(state.reviewMaxes?.map((m) => m.lift)).toEqual(['squat', 'mystery']);
      expect(state.maxLiftText.get('mystery')).toBe('Deadlift');
      expect(state.maxLiftText.get('typed')).toBe('mine');
      expect(state.reviewEditsDiscarded).toBe(true);
      expect(state.step).toBe(ImportStep.REVIEW);
    });

    it('pre-fills an unknown spelling from the lifts it was resolved to, and a suggestion wins', () => {
      const rows = {
        ...previewOf([]).preview,
        unknownLifts: [{ spelling: 'BS' }, { spelling: 'DL' }, { spelling: 'Zzz' }],
      } as ImportPreviewResponse['preview'];
      const state = reduce(start(), {
        type: 'reviewEntered',
        rows,
        rowsReplaced: false,
        editsDiscarded: false,
        destination: 'program-spec',
        suggested: new Map([['DL', 'Deadlift']]),
        resolvedSpellings: new Map([
          ['BS', 'Back Squat'],
          ['DL', 'Romanian Deadlift'],
        ]),
      });
      expect([...state.unknownLiftText]).toEqual([
        ['BS', 'Back Squat'],
        ['DL', 'Deadlift'],
      ]);
    });
  });

  // Step moves (#1731). Back follows the visible steps, so it skips Assign unless Assign is shown.
  describe('steps', () => {
    const at = (step: (typeof ImportStep)[keyof typeof ImportStep]) => reduce(start(), { type: 'stepSet', step });

    it.each([
      [ImportStep.CLASSIFY, false, ImportStep.SOURCE],
      [ImportStep.MAP_COLUMNS, false, ImportStep.CLASSIFY],
      [ImportStep.REVIEW, false, ImportStep.MAP_COLUMNS],
      [ImportStep.PREVIEW, false, ImportStep.REVIEW],
      [ImportStep.ASSIGN, true, ImportStep.REVIEW],
      [ImportStep.PREVIEW, true, ImportStep.ASSIGN],
    ])('Back from step %s (Assign shown: %s) goes to step %s', (from, assignActive, to) => {
      expect(reduce(at(from), { type: 'stepBack', assignActive }).step).toBe(to);
    });

    // A Google Sheets tab never shows Classify, so its Map columns goes back to the overview (#3462).
    // spec: requirement-373
    it('goes Back from a sheet tab’s Map columns to the overview on Source', () => {
      const state = reduce(at(ImportStep.MAP_COLUMNS), { type: 'set', patch: { sourceMode: 'sheet' } });
      expect(reduce(state, { type: 'stepBack', assignActive: false }).step).toBe(ImportStep.SOURCE);
    });

    it('clears the error and the Assign notice on Back', () => {
      const state = reduce(
        at(ImportStep.PREVIEW),
        { type: 'set', patch: { error: 'oops', assignNotice: 'regrouped' } },
        { type: 'stepBack', assignActive: true },
      );
      expect(state.error).toBeNull();
      expect(state.assignNotice).toBeNull();
    });

    it('returns the same state for a move to the step it is on', () => {
      const state = at(ImportStep.REVIEW);
      expect(reduce(state, { type: 'stepSet', step: ImportStep.REVIEW })).toBe(state);
    });
  });

  // A request's lifecycle (#1731).
  describe('requests', () => {
    it('leaves busy false and the error set after a failed request', () => {
      const started = reduce(start(), { type: 'set', patch: { error: 'earlier' } }, { type: 'requestStarted', clearError: true });
      expect(started.busy).toBe(true);
      expect(started.error).toBeNull();
      const failed = reduce(started, { type: 'requestFailed', message: 'Preview failed' }, { type: 'requestEnded' });
      expect(failed.busy).toBe(false);
      expect(failed.error).toBe('Preview failed');
    });

    it('keeps an earlier error when a request starts without clearing it', () => {
      const state = reduce(start(), { type: 'set', patch: { error: 'earlier' } }, { type: 'requestStarted', clearError: false });
      expect(state.busy).toBe(true);
      expect(state.error).toBe('earlier');
    });

    it('returns the same state when a request ends with nothing in flight', () => {
      const state = start();
      expect(reduce(state, { type: 'requestEnded' })).toBe(state);
    });
  });

  describe('tab previews', () => {
    it('records each preview and drops only the failed ones it is asked to', () => {
      const state = reduce(
        start(),
        { type: 'tabPreviewSet', key: 'a', preview: { status: 'error', message: 'x' } },
        { type: 'tabPreviewSet', key: 'b', preview: { status: 'error', message: 'y' } },
        { type: 'tabPreviewSet', key: 'c', preview: { status: 'loading' } },
        { type: 'failedTabPreviewsCleared', keys: ['a', 'c', 'missing'] },
      );
      expect(state.tabPreviews).toEqual({ b: { status: 'error', message: 'y' }, c: { status: 'loading' } });
    });
  });

  describe('assign and commit', () => {
    it('sends the lifter back to Assign with nothing planned when the server refuses the grouping', () => {
      const state = reduce(
        start(),
        { type: 'stepSet', step: ImportStep.PREVIEW },
        { type: 'set', patch: { assignNotice: 'old', commitErrors: importErrorList([]) } },
        { type: 'breakdownRefused' },
      );
      expect(state.step).toBe(ImportStep.ASSIGN);
      expect(state.plannedCommit).toBeNull();
      expect(state.commitErrors).toBeNull();
      expect(state.assignNotice).toBeNull();
    });

    it('tracks a lift progression save until it ends', () => {
      const saving = reduce(start(), { type: 'liftSaveStarted', name: 'Squat', progression: 'linear' as never });
      expect(saving.liftSaves.has('Squat')).toBe(true);
      const failed = reduce(saving, { type: 'liftSaveFailed', name: 'Squat' }, { type: 'liftSaveEnded', name: 'Squat' });
      expect(failed.liftSaves.size).toBe(0);
      expect(failed.failedLiftSaves.has('Squat')).toBe(true);
    });

    it('moves to Done on a commit and forgets tab previews taken before it', () => {
      const result = { batchId: 'b9', destination: 'lift-records', created: 1, updated: 0, skipped: 0 } as ImportCommitResponse;
      const state = reduce(
        start(),
        { type: 'set', patch: { tabPreviews: { k: { status: 'loading' } } } },
        { type: 'committed', result },
      );
      expect(state.step).toBe(ImportStep.DONE);
      expect(state.batchId).toBe('b9');
      expect(state.commitResult).toBe(result);
      expect(state.tabPreviews).toEqual({});
    });

    it('unchecks tabs a newly selected template cannot take', () => {
      const state = reduce(
        start(),
        { type: 'tabChoicesChanged', choices: { A: 'program-spec', B: 'lift-records' } },
        { type: 'programSelected', id: 'tpl', kinds: ['lift-records', 'training-maxes'] },
      );
      expect(state.programId).toBe('tpl');
      expect(state.tabChoices).toEqual({ B: 'lift-records' });
    });

    it('starts a new workbook run on a fetch', () => {
      const state = reduce(
        start(),
        { type: 'set', patch: { tabIndex: 3, tabQueue: [{ name: 'A', csv: 'x', kind: 'lift-records' }] } },
        { type: 'workbookFetched', tabs: [], choices: {} },
      );
      expect(state.workbookId).toBe(1);
      expect(state.tabIndex).toBe(0);
      expect(state.tabQueue).toEqual([]);
    });
  });
});
