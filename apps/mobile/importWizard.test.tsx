import type { AssignSession, AssignStretch, GoogleSheetTab, ImportAssignResponse, ImportPreviewResponse, ImportSuggestionsResponse } from '@lifting-logbook/types';
import { liftRecordLabel } from '@lifting-logbook/core';
import { MISMATCH_NOTICE } from '@lifting-logbook/view-models/importWizard';
import { UNDO_ALREADY_GONE, undoSummary } from '@lifting-logbook/view-models/importUndo';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Platform, type AlertButton } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import ImportScreen from './app/(authed)/import';
import RootLayout from './app/_layout';
import { writeCsvFile } from './lib/useImportWizard';
import { dateKeyboard } from './lib/dateKeyboard';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
/** How many times each card rendered, by its test id: Review's row cards are counted (#3293). */
const mockCardRenders = new Map<string, number>();
jest.mock('./components/Card', () => {
  const actual = jest.requireActual<typeof import('./components/Card')>('./components/Card');
  return {
    ...actual,
    Card: (props: Parameters<typeof actual.Card>[0]) => {
      if (props.testID) mockCardRenders.set(props.testID, (mockCardRenders.get(props.testID) ?? 0) + 1);
      return actual.Card(props);
    },
  };
});
/** What each file the wizard wrote holds, by its URI. */
const mockWrites = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: jest.fn().mockImplementation((dir: string, name: string) => {
    const uri = `${dir}/${name}`;
    return { uri, exists: false, create: jest.fn(), delete: jest.fn(), write: (content: string) => mockWrites.set(uri, content) };
  }),
}));

/**
 * React Native's `FormData` takes a `{ uri, name, type }` file, which the test environment's
 * doesn't: this one keeps what each request appended.
 */
class TestFormData {
  readonly entries: [string, unknown][] = [];
  append(name: string, value: unknown) {
    this.entries.push([name, value]);
  }
  set(name: string, value: unknown) {
    this.entries.push([name, value]);
  }
}
const realFormData = global.FormData;

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/import': ImportScreen,
};

const PROGRAM = '11111111-2222-3333-4444-555555555555';

const TM_PREVIEW: ImportPreviewResponse = {
  classification: { type: 'training-maxes', confidence: 0.95, bucket: 'high', reasons: ['Matched 3/3 expected columns'], alternatives: [] },
  destination: 'training-maxes',
  columnMappings: [
    { sourceHeader: 'Date Updated', destinationField: 'dateUpdated', confidence: 1, required: true },
    { sourceHeader: 'Lift', destinationField: 'lift', confidence: 1, required: true },
    { sourceHeader: 'Weight', destinationField: 'weight', confidence: 1, required: true },
  ],
  preview: {
    creates: 1,
    updates: 1,
    skips: 0,
    unresolved: 0,
    deltas: [
      { key: 'squat', label: 'squat', kind: 'create', after: '300' },
      { key: 'bench-press', label: 'bench-press', kind: 'update', before: '200', after: '210' },
    ],
  },
  errors: [],
  errorTotal: 0,
  errorCodes: [],
};

const UNDO = { batchId: 'batch-1', restored: 2, removed: 0, skipped: 0, flagged: [] };

/** A workbook: a training-max tab, one only guessed as maxes, and one that can't be imported (#3291). */
const SHEET_TABS: GoogleSheetTab[] = [
  { name: 'Maxes', rowCount: 3, classification: TM_PREVIEW.classification, suggestedKind: 'training-maxes', csv: 'Date Updated,Lift,Weight\n2026-01-01,squat,300\n', skipReason: null },
  {
    name: 'Old maxes',
    rowCount: 2,
    classification: { ...TM_PREVIEW.classification, type: null, confidence: 0.6, bucket: 'medium' },
    suggestedKind: 'training-maxes',
    csv: 'Date Updated,Lift,Weight\n2025-01-01,squat,280\n',
    skipReason: null,
  },
  { name: 'Notes', rowCount: 4, classification: { ...TM_PREVIEW.classification, type: null, confidence: 0.1, bucket: 'low' }, suggestedKind: null, csv: null, skipReason: 'unrecognized' },
];

/** A lift-history file whose two rows name a lift the app doesn't know, with the Assign step off. */
const LIFTS_PREVIEW: ImportPreviewResponse = {
  classification: { type: 'lift-records', confidence: 0.92, bucket: 'high', reasons: ['Matched required lift-record columns'], alternatives: [] },
  destination: 'lift-records',
  columnMappings: [
    { sourceHeader: 'Date', destinationField: 'date', confidence: 1, required: true },
    { sourceHeader: 'Lift', destinationField: 'lift', confidence: 1, required: true },
    { sourceHeader: 'Weight', destinationField: 'weight', confidence: 1, required: true },
    { sourceHeader: 'Reps', destinationField: 'reps', confidence: 1, required: true },
  ],
  preview: {
    creates: 0,
    updates: 0,
    skips: 0,
    unresolved: 2,
    deltas: [
      { key: '__ambiguous_1', label: 'Row 1: Drag Curls', kind: 'create', status: 'ambiguous', rowIndex: 1, originalLift: 'Drag Curls' },
      { key: '__ambiguous_2', label: 'Row 2: Drag Curls', kind: 'create', status: 'ambiguous', rowIndex: 2, originalLift: 'Drag Curls' },
    ],
  },
  errors: [],
  errorTotal: 0,
  errorCodes: [],
};

/** A strength-goal file naming a lift the app doesn't know (#1575). */
const UNKNOWN = 'Incl. Bench P.';
const GOALS_PREVIEW: ImportPreviewResponse = {
  ...TM_PREVIEW,
  classification: { ...TM_PREVIEW.classification, type: 'strength-goals' },
  destination: 'strength-goals',
  preview: {
    creates: 2,
    updates: 0,
    skips: 0,
    unresolved: 0,
    deltas: [
      { key: 'back-squat', label: 'Back Squat', kind: 'create', after: '350 lbs', rowIndex: 1 },
      { key: UNKNOWN, label: UNKNOWN, kind: 'create', after: '250 lbs', rowIndex: 2 },
    ],
    unknownLifts: [{ spelling: UNKNOWN, keys: [UNKNOWN] }],
  },
};

/** A form field the request with `mode` sent, parsed. */
function sentField(mode: string, name: string): unknown {
  const calls = jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).includes(`mode=${mode}`));
  const form = calls.at(-1)?.[1]?.body as unknown as TestFormData | undefined;
  const value = form?.entries.find(([n]) => n === name)?.[1];
  return typeof value === 'string' ? JSON.parse(value) : value;
}

// ── Assign step (#3290) ──────────────────────────────────────────────────────────────

const day = (date: string, lifts = ['Squat']): AssignSession => ({ date, workoutNum: null, lifts, sets: 3 });

function stretch(dates: string[], over: Partial<AssignStretch> = {}): AssignStretch {
  return {
    program: 'rpt',
    matched: true,
    liftsOutsideProgram: [],
    candidateProgram: null,
    fileMacrocycleNum: null,
    fileGroup: null,
    stored: { kind: 'new' },
    startDate: dates[0]!,
    endDate: dates[dates.length - 1]!,
    sessions: dates.map((d) => day(d)),
    completedWorkouts: dates.length,
    expectedWorkouts: 24,
    status: 'completed',
    fileStatus: null,
    reasons: { start: { kind: 'first-session' }, program: { kind: 'lifts', tiedWith: [], bySetOrder: false }, status: { kind: 'all-workouts-done' } },
    ...over,
  };
}

function assignRes(over: Partial<ImportAssignResponse> = {}): ImportAssignResponse {
  return {
    importDate: '2026-11-13',
    sessions: 4,
    stretches: [
      stretch(['2026-01-01', '2026-01-03']),
      stretch(['2026-02-01', '2026-02-03'], { reasons: { start: { kind: 'gap', days: 29 }, program: { kind: 'source' }, status: { kind: 'all-workouts-done' } } }),
    ],
    lone: [],
    nonCycle: [],
    unnumbered: [],
    conflicts: [],
    undatedRows: 1,
    exported: false,
    // Custom programs, so the names don't depend on the built-in catalog's wording.
    programs: [
      { id: 'rpt', name: 'RPT', workouts: 24, weeks: 8 },
      { id: 'gzcl', name: 'GZCL', workouts: 24, weeks: 8 },
    ],
    lifts: [{ name: 'Squat', metadataLift: 'Squat', programs: ['rpt'], progression: 'linear' }],
    split: { changes: 2, olderThanCurrent: 1 },
    suggestions: null,
    continue: null,
    ...over,
  };
}

/** A lift-history file the server asks to group into macrocycles. */
const ASSIGN_PREVIEW: ImportPreviewResponse = {
  ...LIFTS_PREVIEW,
  preview: { creates: 1, updates: 0, skips: 0, unresolved: 0, deltas: [{ key: 'squat-1', label: 'Squat 2026-01-01', kind: 'create', status: 'ok', rowIndex: 1 }] },
  assignEnabled: true,
};

const SUGGESTIONS: ImportSuggestionsResponse = {
  status: 'ready',
  provider: 'Test Model',
  notesSent: false,
  summarizedSessions: 0,
  suggestions: [{ kind: 'boundary', action: 'remove', date: '2026-02-01', reason: 'The break was a holiday.' }],
  dropped: { malformed: 0, 'unknown-lift': 0, 'out-of-range': 0 },
};

const SCOPE_COUNTS = {
  all: { sets: 40, macrocycles: 3, current: 1, shortened: 0 },
  imported: { sets: 12, macrocycles: 1, current: 0, shortened: 0 },
};

const realFetch = global.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** The import requests, by method and path, in order. */
const imports = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${String(url).replace(/^https?:\/\/[^/]+/, '')}`)
    .filter((r) => r.includes('/import'));
/** The file each import request sent. */
const sentFiles = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.map(([, init]) => (init as RequestInit | undefined)?.body)
    .filter((b): b is FormData => b instanceof TestFormData)
    .map((b) => (b as unknown as TestFormData).entries.find(([n]) => n === 'file')?.[1]);

let preview: ImportPreviewResponse;
let assignAnswer: ImportAssignResponse;
let scopeCounts: typeof SCOPE_COUNTS;
/** The dry run's answer when set, else a success. */
let dryRunAnswer: (() => Response) | null;
let programsAnswer: 'ok' | 'fail';
// Set to hold the commit in flight until the test resolves it.
let commitGate: Promise<void> | null;
// Set to hold each preview in flight until the test resolves it.
let previewGate: Promise<void> | null;
// What an undo answers: the import's undo, or that it's gone (#3460).
let undoAnswer: () => Response;

beforeEach(() => {
  preview = TM_PREVIEW;
  assignAnswer = assignRes();
  scopeCounts = SCOPE_COUNTS;
  dryRunAnswer = null;
  programsAnswer = 'ok';
  commitGate = null;
  previewGate = null;
  undoAnswer = () => json(UNDO);
  mockWrites.clear();
  jest.clearAllMocks();
  global.FormData = TestFormData as unknown as typeof FormData;
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cache/DocumentPicker/maxes.csv', name: 'maxes.csv', mimeType: 'text/csv', size: 40, lastModified: 0 }],
  } as DocumentPicker.DocumentPickerResult);
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: PROGRAM, unit: 'lbs' });
    if (url.endsWith('/programs/custom')) return programsAnswer === 'ok' ? json([{ id: PROGRAM, name: 'My Split' }]) : json({ message: 'down' }, 500);
    if (url.includes('/lifts/custom') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { name: string; classification: string };
      return json({ ...body, id: 'lift-new', movementProfile: 'other', isBodyweightComponent: false, isCustom: true, createdAt: '2026-12-29' }, 201);
    }
    if (url.includes('/lifts/custom')) return json([]);
    if (url.includes('/import/google-sheet')) return json({ tabs: SHEET_TABS });
    if (url.includes('mode=preview')) {
      if (previewGate) await previewGate;
      return json(preview);
    }
    if (url.includes('mode=assign')) return json(assignAnswer);
    if (url.includes('/import/suggestions')) return json(SUGGESTIONS);
    if (url.includes('/import/overwrite-counts')) return json(scopeCounts);
    if (url.includes('/lifts/') && init?.method === 'PATCH') return json({ lift: 'Squat', progression: 'linear' });
    const destination = preview.destination ?? 'training-maxes';
    if (url.includes('mode=dry-run')) {
      const answer = dryRunAnswer;
      dryRunAnswer = null;
      return answer ? answer() : json({ destination, created: 1, updated: 1, skipped: 0 });
    }
    if (url.includes('mode=commit')) {
      if (commitGate) await commitGate;
      return json({ destination, created: 1, updated: 1, skipped: 0, batchId: 'batch-1' });
    }
    if (url.includes('/import/batch-1/undo')) return undoAnswer();
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = realFetch;
  global.FormData = realFormData;
  jest.restoreAllMocks();
});

async function openImport() {
  renderRouter(ROUTES, { initialUrl: '/import' });
  return screen.findByTestId('import-wizard');
}

async function chooseFileAndAnalyze() {
  fireEvent.press(await screen.findByRole('button', { name: 'Choose a CSV file' }));
  expect(await screen.findByText('File: maxes.csv')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Analyze' }));
  expect(await screen.findByText('What we found')).toBeTruthy();
}

async function toAssign() {
  preview = ASSIGN_PREVIEW;
  await openImport();
  await toReview();
  fireEvent.press(screen.getByRole('button', { name: 'Next' })); // Review → Assign
  expect(await screen.findByText('Assign your history to macrocycles')).toBeTruthy();
}

/** The breakdown the last dry run sent. */
const sentBreakdown = () => sentField('dry-run', 'breakdown') as { stretches: Array<{ program: string; dates: string[] }> } | undefined;

async function toReview() {
  await chooseFileAndAnalyze();
  fireEvent.press(screen.getByRole('button', { name: 'Next' })); // What we found → Map columns
  expect(await screen.findByText('Map columns')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Next' })); // Map columns → Review
  expect(await screen.findByText('Review')).toBeTruthy();
}

// spec: requirement-338
describe('Mobile import wizard (#3281)', () => {
  // The usability tester's file against Squat 315, Bench Press 225 and Deadlift 405 (#3518).
  it('says at Review which maxes are stored unchanged, and names the file’s spelling at Preview (#3518)', async () => {
    preview = {
      ...TM_PREVIEW,
      preview: {
        creates: 0,
        updates: 2,
        skips: 1,
        unresolved: 0,
        deltas: [
          { key: 'Squat', label: 'Squat', kind: 'update', before: '315', after: '325', fileLift: 'Back Squat' },
          { key: 'Bench Press', label: 'Bench Press', kind: 'update', before: '225', after: '235' },
          { key: 'Deadlift', label: 'Deadlift', kind: 'skip', before: '405', after: '405' },
        ],
      },
    };
    await openImport();
    await toReview();
    expect(within(screen.getByTestId('import-unchanged-maxes')).getByText(
      '1 max in this file is already stored with the same weight, so it isn’t listed here and won’t be written: Deadlift 405 lbs.',
    )).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    const lines = await screen.findByTestId('import-preview-maxes');
    expect(within(lines).getByText(/Squat \(Back Squat in your file\): 325 lbs, replacing 315 lbs/)).toBeTruthy();
    expect(within(lines).getByText(/Bench Press: 235 lbs, replacing 225 lbs/)).toBeTruthy();
  });

  it('imports a training-max file from the phone: choose, analyze, map, review, preview, import', async () => {
    await openImport();
    // The active program is preselected, and called active, as History calls it (#3373).
    expect(screen.getByRole('button', { name: 'Program: My Split (active)' })).toBeTruthy();
    // No total until the file's kind is settled, then one that holds (#3373).
    expect(screen.getByTestId('import-progress')).toHaveTextContent('Step 1: Source');
    await chooseFileAndAnalyze();
    expect(screen.getByTestId('import-progress')).toHaveTextContent('Step 3: Classify');
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Map columns')).toBeTruthy();
    expect(screen.getByTestId('import-progress')).toHaveTextContent('Step 4 of 7: Map columns');
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Review')).toBeTruthy();
    expect(screen.getByTestId('import-progress')).toHaveTextContent('Step 5 of 7: Review');
    expect(screen.getByLabelText('Weight for squat (lbs)')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Weight for squat (lbs)'), '305');

    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Preview changes')).toBeTruthy();
    expect(screen.getByLabelText('Create: 1')).toBeTruthy();
    expect(screen.getByLabelText('Update: 1')).toBeTruthy();
    // Each max the import writes, with the edited weight and what it replaces (#3303).
    expect(screen.getByRole('header', { name: 'Training maxes in this import' })).toBeTruthy();
    expect(screen.getByText('squat: 305 lbs, a new max')).toBeTruthy();
    expect(screen.getByText('bench-press: 210 lbs, replacing 200 lbs')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByText('Import complete')).toBeTruthy();
    expect(screen.getByText('Training Maxes into My Split: 1 created, 1 updated, 0 skipped.')).toBeTruthy();

    expect(imports()).toEqual([
      `POST /v1/programs/${PROGRAM}/import?mode=preview`,
      expect.stringMatching(`^POST /v1/programs/${PROGRAM}/import\\?mode=dry-run&destination=training-maxes`),
      expect.stringMatching(`^POST /v1/programs/${PROGRAM}/import\\?mode=commit&destination=training-maxes`),
    ]);
    // The preview sent the picked file; the dry run and commit send a file rebuilt from Review's
    // edits, written to the app's cache (#3279).
    const [picked, dryRun, committed] = sentFiles();
    expect(picked).toEqual({ uri: 'file:///cache/DocumentPicker/maxes.csv', name: 'maxes.csv', type: 'text/csv' });
    expect(committed).toEqual(dryRun);
    expect(committed).toMatchObject({ uri: expect.stringMatching(/^file:\/\/\/cache\/import-/), type: 'text/csv' });
    expect(mockWrites.get((committed as { uri: string }).uri)).toContain('305');
  });

  async function undoFromDone() {
    const alert = jest.spyOn(Alert, 'alert');
    await openImport();
    await toReview();
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Import' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo this import' }));
    alert.mock.calls[0]?.[2]?.find((b) => b.text === 'Undo import')?.onPress?.();
  }

  it('names rows an undo removed and rows it restored (#3460)', async () => {
    undoAnswer = () => json({ ...UNDO, restored: 3, removed: 2 });
    await undoFromDone();
    expect(await screen.findByText('Undo complete: 2 removed, 1 restored.')).toBeTruthy();
  });

  it('says an import already gone had nothing left to undo, not HTTP 404, and stops offering Undo (#3460)', async () => {
    undoAnswer = () => json({ code: 'import-batch-not-found', message: 'Import batch batch-1 not found' }, 404);
    await undoFromDone();
    expect(await screen.findByText(UNDO_ALREADY_GONE)).toBeTruthy();
    expect(screen.queryByText(/HTTP 404/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo this import' })).toBeNull();
  });

  it('undoes the import from Done once the lifter confirms', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    await openImport();
    await toReview();
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Import' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo this import' }));

    expect(alert).toHaveBeenCalledWith('Undo this import?', expect.any(String), expect.any(Array), expect.any(Object));
    expect(imports().some((r) => r.includes('/undo'))).toBe(false);
    const buttons = alert.mock.calls[0]?.[2] ?? [];
    buttons.find((b) => b.text === 'Undo import')?.onPress?.();

    expect(await screen.findByText('Import undone')).toBeTruthy();
    expect(screen.getByText(undoSummary(UNDO))).toBeTruthy();
    expect(imports().at(-1)).toMatch(new RegExp(`^POST /v1/programs/${PROGRAM}/import/batch-1/undo\\?today=`));
  });

  // Review said "(20250303)" where Assign said "Mar 3, 2025" (#3373). The label is core's own.
  // spec: requirement-373
  it('gives a Review row its date in the app’s date format', async () => {
    const label = liftRecordLabel(
      { program: 'rpt', macrocycleNum: 1, workoutNum: 2, date: new Date('2025-03-03T00:00:00Z'), lift: 'squat', setNum: 1, weight: 300, reps: 5, notes: '' },
      new Map([['squat', 'Squat']]),
    );
    preview = {
      ...LIFTS_PREVIEW,
      preview: { creates: 1, updates: 0, skips: 0, unresolved: 0, deltas: [{ key: 'row-1', label, kind: 'create', after: '300 × 5' }] },
    };
    await openImport();
    await toReview();
    expect(screen.getByText('Squat · macrocycle 1 workout 2 set 1 (Mar 3, 2025)')).toBeTruthy();
  });

  it('imports a lift-history file: fixes a row’s lift by name, leaves a row out, and commits', async () => {
    preview = LIFTS_PREVIEW;
    await openImport();
    await toReview();
    expect(screen.getByText('2 rows need a lift before this file can be imported. Pick or create a lift for each one, or exclude it.')).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText('Lift name for row 1'), 'Squat');
    fireEvent.press(screen.getByRole('button', { name: 'Exclude Row 2: Drag Curls' }));
    expect(screen.getByText('1 row is left out of this import. Include puts a row back.')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Preview changes')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByText('Import complete')).toBeTruthy();

    expect(imports()).toEqual([
      `POST /v1/programs/${PROGRAM}/import?mode=preview`,
      expect.stringMatching(`^POST /v1/programs/${PROGRAM}/import\\?mode=dry-run&destination=lift-records`),
      expect.stringMatching(`^POST /v1/programs/${PROGRAM}/import\\?mode=commit&destination=lift-records`),
    ]);
    // An excluded row is sent by its position, so a row sharing its key is kept (#1123).
    expect(sentField('commit', 'excludeKeys')).toEqual(['__row_2']);
    expect(sentField('commit', 'liftOverrides')).toEqual({ 1: expect.stringMatching(/squat/i) });
  });

  it('redraws only the row typed into, out of 200 rows on Review (#3293)', async () => {
    const deltas = Array.from({ length: 200 }, (_, i) => ({
      key: `__ambiguous_${i + 1}`,
      label: `Row ${i + 1}: Drag Curls`,
      kind: 'create' as const,
      status: 'ambiguous' as const,
      rowIndex: i + 1,
      originalLift: 'Drag Curls',
    }));
    preview = { ...LIFTS_PREVIEW, preview: { creates: 0, updates: 0, skips: 0, unresolved: 200, deltas } };
    await openImport();
    await toReview();
    for (let shown = 50; shown < 200; shown += 50) {
      fireEvent.press(screen.getByRole('button', { name: `Show 50 more of ${200 - shown}` }));
    }
    expect(screen.getByLabelText('Lift name for row 200')).toBeTruthy();

    mockCardRenders.clear();
    fireEvent.changeText(screen.getByLabelText('Lift name for row 7'), 'Squat');

    expect(screen.getByLabelText('Lift name for row 7').props.value).toBe('Squat');
    expect(mockCardRenders.get('import-row-__ambiguous_7')).toBeGreaterThan(0);
    expect([...mockCardRenders.keys()].filter((id) => id.startsWith('import-row-') && id !== 'import-row-__ambiguous_7')).toEqual([]);
  });

  it('offers each lift once under a lift box, not once per alias (#3304)', async () => {
    preview = LIFTS_PREVIEW;
    await openImport();
    await toReview();

    fireEvent.changeText(screen.getByLabelText('Lift name for row 1'), 'CBL Cu');
    expect(screen.getByRole('button', { name: 'Use Cable Curl' })).toBeTruthy();
    for (const alias of ['Cable Curls', 'CBL Curls', 'cable-curl']) expect(screen.queryByRole('button', { name: `Use ${alias}` })).toBeNull();
    // Picking it sends the name the lifter picked.
    fireEvent.press(screen.getByRole('button', { name: 'Use Cable Curl' }));
    expect(screen.getByLabelText('Lift name for row 1').props.value).toBe('Cable Curl');
  });

  it('creates a lift for a row whose name it doesn’t know', async () => {
    preview = LIFTS_PREVIEW;
    await openImport();
    await toReview();

    fireEvent.changeText(screen.getByLabelText('Lift name for row 1'), 'Drag Curl');
    // Nothing in the catalog matches, so the hint offers only creating it.
    expect(screen.getByText('No lift is named “Drag Curl”. Create it as a new lift:')).toBeTruthy();
    fireEvent.press(within(screen.getByLabelText('Kind of lift for row 1')).getByRole('radio', { name: 'Accessory' }));
    fireEvent.press(screen.getByRole('button', { name: 'Create “Drag Curl” as a new lift' }));

    await waitFor(() => expect(jest.mocked(global.fetch).mock.calls.some(([u, i]) => String(u).endsWith('/lifts/custom') && i?.method === 'POST')).toBe(true));
    const create = jest.mocked(global.fetch).mock.calls.find(([u, i]) => String(u).endsWith('/lifts/custom') && i?.method === 'POST');
    expect(JSON.parse(String(create?.[1]?.body))).toEqual({ name: 'Drag Curl', classification: 'accessory' });
    // Both rows used the name, so both now have the new lift and Review can go on.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled());
  });

  it('maps a name the file uses that the app doesn’t know, and sends it with the import', async () => {
    preview = GOALS_PREVIEW;
    await openImport();
    await toReview();
    expect(screen.getByTestId('import-unknown-lifts')).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText(`Lift for ${UNKNOWN}`), 'Incline Bench Press');
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Preview changes')).toBeTruthy();

    expect(sentField('dry-run', 'liftNames')).toEqual({ [UNKNOWN]: 'Incline Bench Press' });
  });

  it('says where an import can be undone later, and opens each place (#3276)', async () => {
    const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
    await openImport();
    expect(screen.getByTestId('import-undo-note')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Open Macrocycles' }));
    expect(push).toHaveBeenCalledWith({ pathname: '/history', params: { tab: 'macrocycles' } });
    // Training maxes are undone on their own page, not in History (#3292 usability run).
    fireEvent.press(screen.getByRole('button', { name: 'Open Training Maxes' }));
    expect(push).toHaveBeenCalledWith('/settings/training-maxes');
  });

  it('shows the file’s problems at Review and holds Next', async () => {
    preview = {
      ...TM_PREVIEW,
      preview: null,
      errors: [{ row: 2, field: 'weight', code: 'weight-invalid', message: 'Weight must be a positive number' }],
      errorTotal: 1,
    };
    await openImport();
    await toReview();
    expect(screen.getByText('Row 2 · weight: Weight must be a positive number')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('says the program list may be incomplete when it couldn’t be read, and reads it again on Retry', async () => {
    programsAnswer = 'fail';
    await openImport();
    expect(await screen.findByTestId('import-programs-failed')).toBeTruthy();
    programsAnswer = 'ok';
    // A file chosen before Retry stays chosen.
    fireEvent.press(await screen.findByRole('button', { name: 'Choose a CSV file' }));
    expect(await screen.findByText('File: maxes.csv')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Program: My Split (active)' })).toBeTruthy();
    expect(screen.queryByTestId('import-programs-failed')).toBeNull();
    expect(screen.getByText('File: maxes.csv')).toBeTruthy();
  });

  it('warns when two spellings in a maxes file are one lift, and keeps one as a custom lift (#1135)', async () => {
    preview = {
      ...TM_PREVIEW,
      preview: {
        ...(TM_PREVIEW.preview as NonNullable<ImportPreviewResponse['preview']>),
        spellingCollisions: [
          {
            key: 'squat',
            label: 'Squat',
            rows: [
              { spelling: 'Squat', lift: 'squat', weight: 300, dateUpdated: '2026-12-29' },
              { spelling: 'Back Squat', lift: 'squat', weight: 290, dateUpdated: '2026-12-01' },
            ],
          },
        ],
      },
    };
    await openImport();
    await toReview();
    expect(screen.getByText('Squat and Back Squat are both Squat, so only the most recent max in this file is stored (Squat, 300 lbs). To keep another max, keep its row as a custom lift.')).toBeTruthy();

    fireEvent.press(within(screen.getByLabelText('Kind of lift for Back Squat')).getByRole('radio', { name: 'Accessory' }));
    fireEvent.press(screen.getByRole('button', { name: 'Keep Back Squat as a custom lift' }));
    await waitFor(() => expect(screen.queryByTestId('import-spelling-collision') === null).toBe(true));
    const create = jest.mocked(global.fetch).mock.calls.find(([u, i]) => String(u).endsWith('/lifts/custom') && i?.method === 'POST');
    expect(JSON.parse(String(create?.[1]?.body))).toEqual({ name: 'Back Squat (custom)', classification: 'accessory' });
  });

  it('shows an error at Review when the rebuilt file can’t be written', async () => {
    await openImport();
    await toReview();
    const { File } = jest.requireMock('expo-file-system') as { File: jest.Mock };
    File.mockImplementationOnce(() => ({
      uri: 'file:///cache/import-maxes.csv',
      exists: false,
      delete: jest.fn(),
      create: () => {
        throw new Error('No space left on device');
      },
      write: jest.fn(),
    }));
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/No space left on device/)).toBeTruthy();
    expect(screen.getByText('Review')).toBeTruthy();
    expect(imports().some((r) => r.includes('mode=dry-run'))).toBe(false);
  });

  // Android holds Back with a listener and iOS with usePreventRemove (#3459), so both are run.
  it.each(['ios', 'android'] as const)('asks before Back leaves an import part-way through, and leaves on Leave, on %s', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const answer = (text: string) => {
      const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
      act(() => buttons.find((b) => b.text === text)?.onPress?.());
    };
    await openImport();
    await toReview();
    act(() => router.back());
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Leave this import?', expect.any(String), expect.any(Array)));
    answer('Stay');
    expect(screen.getByText('Review')).toBeTruthy();
    act(() => router.back());
    answer('Leave');
    await waitFor(() => expect(screen.queryByTestId('import-wizard') === null).toBe(true));
  });

  it('asks before Back leaves a running maxes import, and says where to undo it', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    let release = () => {};
    commitGate = new Promise((resolve) => (release = resolve));
    await openImport();
    await toReview();
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Preview changes')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(imports().some((r) => r.includes('mode=commit'))).toBe(true));
    router.back();
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        'Leave while the import runs?',
        expect.stringContaining('Settings → Training Maxes can undo it later.'),
        expect.any(Array),
      ),
    );
    release();
    expect(await screen.findByText('Import complete')).toBeTruthy();
  });
});

// spec: requirement-338
describe('Mobile import wizard: the Assign step (#3290)', () => {
  it('loads the grouping through mode=assign and shows each macrocycle with its dates and workouts', async () => {
    await toAssign();
    expect(imports()).toContainEqual(expect.stringMatching(`^POST /v1/programs/${PROGRAM}/import\\?mode=assign&destination=lift-records`));
    expect(screen.getByTestId('assign-summary')).toHaveTextContent('4 workouts in 2 macrocycles.', { exact: false });
    expect(screen.getByTestId('assign-undated')).toHaveTextContent('1 row has no date', { exact: false });
    expect(screen.getByTestId('assign-split')).toHaveTextContent('2 one-rep-max rows would change a training max. 1 is older', { exact: false });
    const rows = screen.getAllByTestId('assign-settled');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('RPT · Jan 1, 2026 to Jan 3, 2026 · 2 workouts', { exact: false });
    expect(screen.getByText('New macrocycle: a 29-day break')).toBeTruthy();
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('Nothing left to decide. Continue to Preview.', { exact: false });
    // The web links are gone (#3281's stopgap).
    expect(screen.queryByTestId('import-needs-web')).toBeNull();
    expect(screen.queryByTestId('import-assign-on-web')).toBeNull();
  });

  it('sends the lifter’s program change and confirmed lift with the dry run, and commits it', async () => {
    await toAssign();
    fireEvent.press(screen.getAllByTestId('assign-settled')[0]!);
    const card = screen.getByTestId('assign-card');
    fireEvent.press(within(card).getByRole('button', { name: 'Program: RPT' }));
    fireEvent.press(await screen.findByRole('radio', { name: 'GZCL' }));

    // Squat isn't in GZCL, so its progression waits on the lifter, and Next with it.
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('1 decision left before Preview.', { exact: false });
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: /^Squat progression: Linear/ }));
    fireEvent.press(await screen.findByRole('radio', { name: /^Double:/ }));
    await waitFor(() => expect(jest.mocked(global.fetch).mock.calls.some(([url, init]) => String(url).includes('/lifts/Squat/metadata') && init?.method === 'PATCH')).toBe(true));
    expect(await screen.findByRole('button', { name: 'Confirm the progression for Squat in GZCL from Jan 1, 2026' })).toBeDisabled();
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('Nothing left to decide.', { exact: false });

    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Preview changes')).toBeTruthy();
    expect(sentBreakdown()?.stretches.map((st) => [st.program, st.dates])).toEqual([
      ['gzcl', ['2026-01-01', '2026-01-03']],
      ['rpt', ['2026-02-01', '2026-02-03']],
    ]);
    fireEvent.press(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByText('Import complete')).toBeTruthy();
    expect(sentField('commit', 'breakdown')).toEqual(sentField('dry-run', 'breakdown'));
  });

  it('joins and splits macrocycles, and the dry run sends the new breakdown', async () => {
    await toAssign();
    fireEvent.press(screen.getByRole('button', { name: 'Join RPT from Feb 1, 2026 with the macrocycle before it' }));
    expect(screen.getByTestId('assign-summary')).toHaveTextContent('in 1 macrocycle.', { exact: false });
    fireEvent.press(screen.getByRole('button', { name: 'Split at largest gap: RPT from Jan 1, 2026' }));
    expect(screen.getByTestId('assign-summary')).toHaveTextContent('in 2 macrocycles.', { exact: false });
    fireEvent.press(screen.getByRole('button', { name: 'Join RPT from Feb 1, 2026 with the macrocycle before it' }));
    // A macrocycle the lifter made needs its status chosen, and holds Next until it has one.
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('1 decision left before Preview.');
    fireEvent.press(within(screen.getByTestId('assign-card')).getByRole('button', { name: 'Status: Choose a status' }));
    fireEvent.press(await screen.findByRole('radio', { name: 'Completed' }));
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Preview changes')).toBeTruthy();
    expect(sentBreakdown()?.stretches.map((st) => st.dates)).toEqual([['2026-01-01', '2026-01-03', '2026-02-01', '2026-02-03']]);
  });

  it.each([
    ['breakdown-mismatch', MISMATCH_NOTICE],
    ['continue-refused', 'Your training changed since these macrocycles were grouped'],
  ])('groups again with the web’s notice when the dry run refuses the breakdown (%s)', async (code, notice) => {
    await toAssign();
    assignAnswer = assignRes({ stretches: [stretch(['2026-01-01', '2026-02-03'], { status: 'abandoned' })] });
    dryRunAnswer = () => json({ code, message: 'refused' }, 400);
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByTestId('assign-notice')).toHaveTextContent(notice, { exact: false });
    expect(screen.getByTestId('assign-summary')).toHaveTextContent('in 1 macrocycle.', { exact: false });
    expect(imports().filter((r) => r.includes('mode=assign'))).toHaveLength(2);
  });

  it('offers to group again when a refused grouping’s reload fails', async () => {
    await toAssign();
    // The dry run refuses the breakdown, then the reload fails.
    jest.mocked(global.fetch).mockImplementationOnce(async () => json({ code: 'breakdown-mismatch', message: 'refused' }, 400));
    jest.mocked(global.fetch).mockImplementationOnce(async () => json({ message: 'Grouping is unavailable' }, 500));
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByTestId('assign-error')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: 'Group my workouts again' }));
    expect(await screen.findByTestId('assign-summary')).toHaveTextContent('in 2 macrocycles.', { exact: false });
    expect(screen.getByTestId('assign-notice')).toHaveTextContent(MISMATCH_NOTICE, { exact: false });
  });

  it('replaces stored history only once confirmed, and shows changed counts with the web’s notice', async () => {
    await toAssign();
    fireEvent.press(screen.getByRole('radio', { name: 'Replace stored history with this import' }));
    expect(await screen.findByTestId('overwrite-counts')).toHaveTextContent('Removes 40 sets and 3 macrocycles, one of them your current macrocycle.', { exact: false });
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.press(screen.getByRole('checkbox', { name: 'Replace this stored history' }));
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();

    // A set was logged since: the dry run refuses, and the scopes read again hold it.
    scopeCounts = { ...SCOPE_COUNTS, all: { ...SCOPE_COUNTS.all, sets: 41 } };
    dryRunAnswer = () => json({ code: 'overwrite-counts-changed', message: 'changed', counts: { sets: 41, macrocycles: 3, current: 1, shortened: 0 } }, 409);
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByTestId('assign-notice')).toHaveTextContent('Your stored history changed since you confirmed what to replace', { exact: false });
    expect(screen.getByTestId('overwrite-counts')).toHaveTextContent('Removes 41 sets', { exact: false });
    expect(screen.getByRole('checkbox', { name: 'Replace this stored history' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('empties the range days when replacing is turned off and on again, as the draft does', async () => {
    await toAssign();
    fireEvent.press(screen.getByRole('radio', { name: 'Replace stored history with this import' }));
    fireEvent.press(await screen.findByRole('radio', { name: /^A date range/ }));
    // The phone shows a keypad with a dash for the days, as Data export's date fields do.
    expect(screen.getByLabelText('From (YYYY-MM-DD)').props.keyboardType).toBe(dateKeyboard());
    expect(screen.getByLabelText('To (YYYY-MM-DD)').props.keyboardType).toBe(dateKeyboard());
    fireEvent.changeText(screen.getByLabelText('From (YYYY-MM-DD)'), '2026-01-01');
    fireEvent.changeText(screen.getByLabelText('To (YYYY-MM-DD)'), '2026-01-31');

    fireEvent.press(screen.getByRole('radio', { name: 'Add this import to my stored history' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Replace stored history with this import' }));
    fireEvent.press(await screen.findByRole('radio', { name: /^A date range/ }));
    expect(screen.getByLabelText('From (YYYY-MM-DD)').props.value).toBe('');
    expect(screen.getByLabelText('To (YYYY-MM-DD)').props.value).toBe('');
    expect(screen.getByTestId('overwrite-counts')).toHaveTextContent('Enter the first and last day to replace.', { exact: false });
  });

  it('reads a comma-decimal training max, and starts a fresh entry empty', async () => {
    assignAnswer = assignRes({ continue: { stretch: 1, live: null, maxes: [{ lift: 'Squat', name: 'Squat', current: 200, computed: null }] } });
    await toAssign();
    fireEvent.press(screen.getByRole('checkbox', { name: /^Continue .* as my current macrocycle$/ }));
    fireEvent.press(screen.getByRole('radio', { name: 'Enter a value' }));
    expect(screen.getByText('Enter a training max above 0.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('New training max for Squat'), '102,5');
    expect(screen.queryByText('Enter a training max above 0.')).toBeNull();

    fireEvent.press(screen.getByRole('radio', { name: /^Keep current/ }));
    fireEvent.press(screen.getByRole('radio', { name: 'Enter a value' }));
    expect(screen.getByLabelText('New training max for Squat').props.value).toBe('');
  });

  it('asks before sending anything for suggestions, and applies an accepted one', async () => {
    assignAnswer = assignRes({ suggestions: { provider: 'Test Model' } });
    await toAssign();
    expect(screen.getByText(/Use suggestions from Test Model\?/)).toBeTruthy();
    expect(imports().some((r) => r.includes('/suggestions'))).toBe(false);

    fireEvent.press(screen.getByRole('button', { name: 'Yes, use suggestions' }));
    expect(await screen.findByText('Suggestions only. Nothing changes unless you accept it.')).toBeTruthy();
    expect(imports().filter((r) => r.includes('/suggestions'))).toHaveLength(1);
    fireEvent.press(screen.getByRole('button', { name: 'Accept: Join RPT from Feb 1, 2026 with the macrocycle before it' }));
    expect(screen.getByTestId('assign-summary')).toHaveTextContent('in 1 macrocycle.', { exact: false });
    expect(screen.getByText('Accepted.')).toBeTruthy();
  });

  it('sends nothing when the lifter declines suggestions', async () => {
    assignAnswer = assignRes({ suggestions: { provider: 'Test Model' } });
    await toAssign();
    fireEvent.press(screen.getByRole('button', { name: 'Not this time' }));
    expect(screen.getByText('No suggestions for this import. Nothing was sent.')).toBeTruthy();
    expect(imports().some((r) => r.includes('/suggestions'))).toBe(false);
  });
});

// ── Google Sheets (#3291) ────────────────────────────────────────────────────────────

const SHEET_URL = 'https://docs.google.com/spreadsheets/d/abc/edit';

async function fetchSheet() {
  await openImport();
  fireEvent.press(screen.getByRole('radio', { name: 'Google Sheets' }));
  fireEvent.changeText(screen.getByLabelText('Google Sheets link'), ` ${SHEET_URL} `);
  fireEvent.press(screen.getByRole('button', { name: 'Fetch workbook' }));
  expect(await screen.findByText('Choose tabs to import')).toBeTruthy();
}

/** Map columns → Review → Preview → Import, for the tab the wizard is on. */
async function importCurrentTab() {
  expect(await screen.findByText('Map columns')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Review')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Import' }));
  expect(await screen.findByText('Import complete')).toBeTruthy();
}

const PREVIEWED = '1 new · 1 updated · 0 skipped';

// spec: requirement-338
describe('Mobile import wizard: a Google Sheet (#3291)', () => {
  it('no longer sends a Google Sheet to the web', async () => {
    await openImport();
    expect(screen.queryByText('Import a Google Sheet on the web')).toBeNull();
  });

  it('asks for a sheet, not a CSV, once Google Sheets is chosen (#3415 usability)', async () => {
    await openImport();
    expect(screen.getByText('Choose a file and program')).toBeTruthy();
    fireEvent.press(screen.getByRole('radio', { name: 'Google Sheets' }));
    expect(screen.getByText('Choose a sheet and program')).toBeTruthy();
    expect(screen.queryByText(/Pick any CSV/)).toBeNull();
    fireEvent.press(screen.getByRole('radio', { name: 'Upload a CSV' }));
    expect(screen.getByText(/Pick any CSV/)).toBeTruthy();
  });

  it('fetches the workbook through the shared handlers and lists each tab with its kind', async () => {
    await fetchSheet();
    const fetches = jest.mocked(global.fetch).mock.calls.filter(([u]) => String(u).includes('/import/google-sheet'));
    expect(fetches).toHaveLength(1);
    expect(String(fetches[0]?.[0])).toMatch(new RegExp(`/v1/programs/${PROGRAM}/import/google-sheet$`));
    expect(fetches[0]?.[1]?.method).toBe('POST');
    expect(JSON.parse(String(fetches[0]?.[1]?.body))).toEqual({ url: SHEET_URL });

    // The tab detected as maxes starts checked; the one only guessed as maxes is offered, unchecked,
    // saying why (#3462).
    expect(screen.getByRole('checkbox', { name: '1. Maxes' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '2. Old maxes' })).not.toBeChecked();
    expect(screen.getByText('Starts unchecked: we couldn’t tell for sure what this tab holds.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import Maxes as: Training Maxes (detected, 95%)' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Import Old maxes as: Training Maxes (best guess, 60%)' })).toBeDisabled();
    expect(screen.getByText('• Notes — unrecognized')).toBeTruthy();
    expect(await screen.findByText(PREVIEWED)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import 1 tab' })).toBeEnabled();

    // Checking a tab previews it too, one request at a time, under its tab's name.
    fireEvent.press(screen.getByRole('checkbox', { name: '2. Old maxes' }));
    await waitFor(() => expect(screen.getAllByText(PREVIEWED)).toHaveLength(2));
    expect(sentFiles().map((f) => (f as { name: string }).name)).toEqual(['Maxes.csv', 'Old maxes.csv']);
    expect(screen.getByRole('button', { name: 'Import 2 tabs' })).toBeEnabled();
  });

  it('holds Import while a tab is still previewing (#3415 review)', async () => {
    let release = () => {};
    previewGate = new Promise((resolve) => {
      release = resolve;
    });
    await fetchSheet();
    expect(await screen.findByText('Previewing…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import 1 tab' })).toBeDisabled();
    release();
    expect(await screen.findByText(PREVIEWED)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import 1 tab' })).toBeEnabled();
  });

  it('writes each file to a path of its own, so a rebuilt file never replaces the tab it came from (#3415 review)', () => {
    const tab = writeCsvFile('Lift,Weight\nsquat,300\n', 'Maxes.csv');
    const rebuilt = writeCsvFile('lift,weight\nsquat,305\n', 'Maxes.csv');
    expect(rebuilt.uri).not.toBe(tab.uri);
    expect([tab.name, rebuilt.name]).toEqual(['Maxes.csv', 'Maxes.csv']);
    expect(mockWrites.get(tab.uri)).toBe('Lift,Weight\nsquat,300\n');
  });

  it('imports two tabs one at a time to Done, then undoes the first once asked', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    await fetchSheet();
    fireEvent.press(screen.getByRole('checkbox', { name: '2. Old maxes' }));
    await waitFor(() => expect(screen.getAllByText(PREVIEWED)).toHaveLength(2));
    fireEvent.press(screen.getByRole('button', { name: 'Import 2 tabs' }));

    // Classify is skipped: the kind was chosen in the overview, so the count has no gap (#3462).
    expect(await screen.findByTestId('import-tab-progress')).toHaveTextContent('Tab 1 of 2: Maxes');
    expect(await screen.findByText('Map columns')).toBeTruthy();
    expect(screen.getByTestId('import-progress')).toHaveTextContent('Step 3 of 6: Map columns');
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Review')).toBeTruthy();
    expect(screen.getByTestId('import-progress')).toHaveTextContent('Step 4 of 6: Review');
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Import' }));
    expect(await screen.findByText('Import complete')).toBeTruthy();
    expect(screen.getByTestId('import-progress')).toHaveTextContent('Step 6 of 6: Done');
    fireEvent.press(screen.getByRole('button', { name: 'Next tab: Old maxes' }));

    expect(await screen.findByTestId('import-tab-progress')).toHaveTextContent('Tab 2 of 2: Old maxes');
    await importCurrentTab();
    expect(screen.getByRole('button', { name: 'Import another file' })).toBeTruthy();
    expect(screen.getByTestId('import-completed-tabs')).toHaveTextContent('Maxes — Training Maxes: 1 created, 1 updated, 0 skipped.', { exact: false });

    // The first tab reuses its overview preview; a commit empties the overview's previews, so the
    // second tab is previewed again as it starts, as on the web.
    expect(imports().filter((r) => r.includes('mode=preview'))).toHaveLength(3);
    expect(imports().filter((r) => r.includes('mode=commit'))).toHaveLength(2);

    fireEvent.press(screen.getByRole('button', { name: 'Undo Maxes' }));
    expect(alert).toHaveBeenCalledWith('Undo Maxes?', expect.any(String), expect.any(Array), expect.any(Object));
    expect(imports().some((r) => r.includes('/undo'))).toBe(false);
    alert.mock.calls[0]?.[2]?.find((b) => b.text === 'Undo import')?.onPress?.();
    expect(await screen.findByText(/Undone \(2 restored\)/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo Maxes' })).toBeNull();
  });
});
