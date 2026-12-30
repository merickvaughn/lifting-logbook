import type { ImportPreviewResponse } from '@lifting-logbook/types';
import { undoSummary } from '@lifting-logbook/view-models/importUndo';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Linking } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import ImportScreen from './app/(authed)/import';
import RootLayout from './app/_layout';
import { MORE_SECTIONS } from './lib/sections';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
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

const UNDO = { batchId: 'batch-1', restored: 2, skipped: 0, flagged: [] };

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
let programsAnswer: 'ok' | 'fail';
// Set to hold the commit in flight until the test resolves it.
let commitGate: Promise<void> | null;

beforeEach(() => {
  preview = TM_PREVIEW;
  programsAnswer = 'ok';
  commitGate = null;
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
    if (url.includes('mode=preview')) return json(preview);
    const destination = preview.destination ?? 'training-maxes';
    if (url.includes('mode=dry-run')) return json({ destination, created: 1, updated: 1, skipped: 0 });
    if (url.includes('mode=commit')) {
      if (commitGate) await commitGate;
      return json({ destination, created: 1, updated: 1, skipped: 0, batchId: 'batch-1' });
    }
    if (url.includes('/import/batch-1/undo')) return json(UNDO);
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

async function toReview() {
  await chooseFileAndAnalyze();
  fireEvent.press(screen.getByRole('button', { name: 'Next' })); // What we found → Map columns
  expect(await screen.findByText('Map columns')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Next' })); // Map columns → Review
  expect(await screen.findByText('Review')).toBeTruthy();
}

// spec: requirement-315
describe('Mobile import wizard (#3281)', () => {
  it('is in More, no longer marked as on the web', () => {
    expect(MORE_SECTIONS.find((s) => s.path === '/import')?.webOnly).toBeUndefined();
  });

  it('imports a training-max file from the phone: choose, analyze, map, review, preview, import', async () => {
    await openImport();
    // The active program is preselected.
    expect(screen.getByRole('button', { name: 'Program: My Split' })).toBeTruthy();
    await toReview();
    expect(screen.getByLabelText('Weight for squat (lbs)')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Weight for squat (lbs)'), '305');

    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Preview changes')).toBeTruthy();
    expect(screen.getByLabelText('Create: 1')).toBeTruthy();
    expect(screen.getByLabelText('Update: 1')).toBeTruthy();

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

  it('sends a file that needs macrocycles grouped to the web, at the Assign step', async () => {
    preview = { ...LIFTS_PREVIEW, preview: { creates: 0, updates: 0, skips: 0, unresolved: 0, deltas: [] }, assignEnabled: true };
    jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await openImport();
    await chooseFileAndAnalyze();
    // Said from the start, before the lifter maps columns and fixes rows (#3292 usability run).
    expect(screen.getByTestId('import-needs-web')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Map columns')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Review')).toBeTruthy();
    expect(screen.getByTestId('import-needs-web')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByTestId('import-assign-on-web')).toBeTruthy();
    expect(screen.queryByTestId('import-needs-web')).toBeNull();
    expect(imports().some((r) => r.includes('mode=assign'))).toBe(false);
    fireEvent.press(screen.getByRole('link', { name: 'Import on the web' }));
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(expect.stringMatching(/\/import$/)));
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
    expect(await screen.findByRole('button', { name: 'Program: My Split' })).toBeTruthy();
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
    await waitFor(() => expect(screen.queryByTestId('import-spelling-collision')).toBeNull());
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

  it('asks before Back leaves an import part-way through', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await openImport();
    await toReview();
    router.back();
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Leave this import?', expect.any(String), expect.any(Array)));
    expect(screen.getByText('Review')).toBeTruthy();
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
