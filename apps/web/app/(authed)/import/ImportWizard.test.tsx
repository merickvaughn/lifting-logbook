import { importErrorList, liftRecordLabel } from '@lifting-logbook/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import type {
  AssignLift,
  AssignSession,
  AssignStretch,
  ColumnMapping,
  CustomLiftResponse,
  CustomProgramSummaryResponse,
  ImportAssignResponse,
  ImportDelta,
  ImportPreviewResponse,
  ImportSuggestionsResponse,
  LiftMetadataResponse,
  LiftProgressionType,
} from '@lifting-logbook/types';
import {
  LIFT_CATALOG,
  buildTrainingMaxPreview,
  classifyAndCount,
  fuzzyColumnMapper,
  importFieldsForKind,
  latestTrainingMaxFirst,
  liftIdFor,
  parseTrainingMaxes,
  trainingMaxRowKind,
  type TrainingMax,
} from '@lifting-logbook/core';
import { parseCsvText } from '@lifting-logbook/core/csv';
import { ApiClientError } from '@lifting-logbook/api-client';
import { ImportWizard } from './ImportWizard';
import { RANGE_COUNT_DELAY_MS } from '@lifting-logbook/view-models/import';
import { UNDO_ALREADY_GONE } from '@lifting-logbook/view-models/importUndo';
import {
  assignImport,
  commitImport,
  createCustomLift,
  dismissMissingTrainingMax,
  dryRunImport,
  fetchCustomLifts,
  fetchOverwriteCounts,
  fetchOverwriteRangeCounts,
  fetchMissingTrainingMaxes,
  patchLiftMetadata,
  previewImport,
  suggestImport,
  undoImport,
  updateTrainingMaxes,
} from '@/lib/client-api';
import { IMPORT_LIST_LIMIT } from '@lifting-logbook/types/values';
import { localToday } from '@/lib/calendarDay';
import { PROGRAMS as CATALOG } from '@lifting-logbook/view-models';

// The skipped-rows list's items: the wizard's progress steps are list items too (#1955).
function skippedRows(): HTMLElement[] {
  return screen.getAllByRole('listitem').filter((item) => !item.closest('nav'));
}

// File.text() is not implemented in jsdom; use FileReader instead.
function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

jest.mock('@/lib/client-api', () => ({
  previewImport: jest.fn(),
  assignImport: jest.fn(),
  suggestImport: jest.fn(),
  commitImport: jest.fn(),
  dryRunImport: jest.fn(),
  createCustomLift: jest.fn(),
  fetchCustomLifts: jest.fn(),
  fetchOverwriteCounts: jest.fn(),
  fetchOverwriteRangeCounts: jest.fn(),
  undoImport: jest.fn(),
  fetchMissingTrainingMaxes: jest.fn(),
  updateTrainingMaxes: jest.fn(),
  dismissMissingTrainingMax: jest.fn(),
  undismissMissingTrainingMax: jest.fn(),
  patchLiftMetadata: jest.fn(),
}));

const mockPreview = previewImport as jest.MockedFunction<typeof previewImport>;
const mockCommit = commitImport as jest.MockedFunction<typeof commitImport>;
const mockDryRun = dryRunImport as jest.MockedFunction<typeof dryRunImport>;
const mockAssign = assignImport as jest.MockedFunction<typeof assignImport>;
const mockSuggest = suggestImport as jest.MockedFunction<typeof suggestImport>;
const mockCreateCustomLift = createCustomLift as jest.MockedFunction<typeof createCustomLift>;
const mockFetchCustomLifts = fetchCustomLifts as jest.MockedFunction<typeof fetchCustomLifts>;
const mockOverwriteCounts = fetchOverwriteCounts as jest.MockedFunction<typeof fetchOverwriteCounts>;
const mockRangeCounts = fetchOverwriteRangeCounts as jest.MockedFunction<typeof fetchOverwriteRangeCounts>;
const mockUndo = undoImport as jest.MockedFunction<typeof undoImport>;
const mockFetchMissing = fetchMissingTrainingMaxes as jest.MockedFunction<typeof fetchMissingTrainingMaxes>;
const mockUpdateMaxes = updateTrainingMaxes as jest.MockedFunction<typeof updateTrainingMaxes>;
const mockDismiss = dismissMissingTrainingMax as jest.MockedFunction<typeof dismissMissingTrainingMax>;
const mockPatchLiftMetadata = patchLiftMetadata as jest.MockedFunction<typeof patchLiftMetadata>;

const PROGRAMS: CustomProgramSummaryResponse[] = [
  { id: 'prog-1', name: 'My Program', description: null, baseTemplate: null, createdAt: '2026-01-01' },
];

const LIFT_RECORDS_PREVIEW: ImportPreviewResponse = {
  classification: {
    type: 'lift-records',
    confidence: 0.92,
    bucket: 'high',
    reasons: ['Matched required lift-record columns'],
    alternatives: [],
  },
  destination: 'lift-records',
  columnMappings: [
    { sourceHeader: 'Program', destinationField: 'program', confidence: 1, required: true },
    { sourceHeader: 'Cycle #', destinationField: 'macrocycleNum', confidence: 1, required: true },
    { sourceHeader: 'Workout #', destinationField: 'workoutNum', confidence: 1, required: true },
    { sourceHeader: 'Date', destinationField: 'date', confidence: 1, required: true },
    { sourceHeader: 'Lift', destinationField: 'lift', confidence: 1, required: true },
    { sourceHeader: 'Set #', destinationField: 'setNum', confidence: 1, required: true },
    { sourceHeader: 'Weight', destinationField: 'weight', confidence: 1, required: true },
    { sourceHeader: 'Reps', destinationField: 'reps', confidence: 1, required: true },
  ],
  preview: {
    creates: 0,
    updates: 0,
    skips: 1,
    unresolved: 0,
    deltas: [{ key: '1:1:20260101:bench-press:1', label: 'bench-press', kind: 'skip' }],
  },
  ...importErrorList([]),
};

const TM_PREVIEW: ImportPreviewResponse = {
  classification: {
    type: 'training-maxes',
    confidence: 0.95,
    bucket: 'high',
    reasons: ['Matched 4/4 expected columns'],
    alternatives: [{ type: 'lift-records', confidence: 0.4, closeCall: false }],
  },
  destination: 'training-maxes',
  columnMappings: [
    { sourceHeader: 'Date Updated', destinationField: 'dateUpdated', confidence: 1.0, required: true },
    { sourceHeader: 'Lift', destinationField: 'lift', confidence: 1.0, required: true },
    { sourceHeader: 'Weight', destinationField: 'weight', confidence: 1.0, required: true },
  ],
  preview: {
    creates: 2,
    updates: 1,
    skips: 0,
    unresolved: 0,
    deltas: [
      { key: 'squat', label: 'squat', kind: 'create', after: '300' },
      { key: 'pin press', label: 'pin press', kind: 'update', before: '200', after: '210' },
    ],
  },
  ...importErrorList([]),
};

// Navigate from SOURCE to REVIEW: upload file → analyze → Classify Next → Map Next.
async function navigateToReview(user: ReturnType<typeof userEvent.setup>, file: File) {
  await user.upload(screen.getByLabelText('CSV file'), file);
  await user.click(screen.getByRole('button', { name: 'Analyze' }));
  await waitFor(() => expect(screen.getByText('Training Maxes')).toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
  await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
}

/**
 * Review → Preview, waiting for Preview. Next awaits the dry run before it sets the step, and
 * user-event's click can return before React has rendered that step: on a loaded machine React's
 * scheduler runs out of its 5 ms slice and finishes the render in a later task (#2618).
 */
async function nextToPreview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('heading', { name: 'Preview changes' });
}

// Same walkthrough for a lift-records preview, whose CLASSIFY step shows
// "Lift History" rather than "Training Maxes".
async function navigateToLiftRecordsReview(user: ReturnType<typeof userEvent.setup>, file: File) {
  await user.upload(screen.getByLabelText('CSV file'), file);
  await user.click(screen.getByRole('button', { name: 'Analyze' }));
  await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
  await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
}

// Full lift-records walkthrough through a successful commit (Review → Preview
// → Commit import → "Import complete"). Extracted so this exact sequence
// isn't hand-copied into every DONE-step test — it already had before this
// (#911 review, tenth pass).
async function commitLiftRecordsImport(user: ReturnType<typeof userEvent.setup>, file: File) {
  await navigateToLiftRecordsReview(user, file);
  await nextToPreview(user); // Review → Preview
  await user.click(screen.getByRole('button', { name: 'Commit import' }));
  await waitFor(() => expect(screen.getByText('Import complete')).toBeInTheDocument());
}

const CUSTOM_LIFT: CustomLiftResponse = {
  id: 'custom-cbl-curls',
  name: 'Drag Curls',
  classification: 'accessory',
  movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
  isBodyweightComponent: false,
  isCustom: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const AMBIGUOUS_LIFT_COLUMN_MAPPINGS = [
  { sourceHeader: 'Program', destinationField: 'program', confidence: 1, required: true },
  { sourceHeader: 'Cycle #', destinationField: 'macrocycleNum', confidence: 1, required: true },
  { sourceHeader: 'Workout #', destinationField: 'workoutNum', confidence: 1, required: true },
  { sourceHeader: 'Date', destinationField: 'date', confidence: 1, required: true },
  { sourceHeader: 'Lift', destinationField: 'lift', confidence: 1, required: true },
  { sourceHeader: 'Set #', destinationField: 'setNum', confidence: 1, required: true },
  { sourceHeader: 'Weight', destinationField: 'weight', confidence: 1, required: true },
  { sourceHeader: 'Reps', destinationField: 'reps', confidence: 1, required: true },
];

// Two ambiguous rows sharing the same unrecognized raw text — the exact shape
// of issue #911's motivating scenario (one CSV export, one recurring
// unrecognized name, many set rows).
const AMBIGUOUS_LIFT_PREVIEW: ImportPreviewResponse = {
  classification: {
    type: 'lift-records',
    confidence: 0.92,
    bucket: 'high',
    reasons: ['Matched required lift-record columns'],
    alternatives: [],
  },
  destination: 'lift-records',
  columnMappings: AMBIGUOUS_LIFT_COLUMN_MAPPINGS,
  preview: {
    creates: 0,
    updates: 0,
    skips: 0,
    unresolved: 2,
    deltas: [
      {
        key: '__ambiguous_1',
        label: 'Row 1: Drag Curls',
        kind: 'create',
        status: 'ambiguous',
        rowIndex: 1,
        originalLift: 'Drag Curls',
      },
      {
        key: '__ambiguous_2',
        label: 'Row 2: Drag Curls',
        kind: 'create',
        status: 'ambiguous',
        rowIndex: 2,
        originalLift: 'Drag Curls',
      },
    ],
  },
  ...importErrorList([]),
};

const AMBIGUOUS_LIFT_CSV = new File(
  [
    'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n' +
      '5-3-1,1,1,2026-01-01,Drag Curls,1,90,10\n' +
      '5-3-1,1,1,2026-01-01,Drag Curls,2,90,8',
  ],
  'lifts.csv',
  { type: 'text/csv' },
);

// Two ambiguous rows with DIFFERENT unrecognized raw text — unlike
// AMBIGUOUS_LIFT_PREVIEW above, these do NOT share an originalLift, so they
// never batch-resolve together via applyResolvedLiftToMatchingRows and each
// gets its own fully independent handleCreateLift call. That independence is
// exactly what issue #921's race needs: two concurrent creates that can
// resolve in either order, rather than one create plus a batch-resolve.
const TWO_DIFFERENT_AMBIGUOUS_LIFT_PREVIEW: ImportPreviewResponse = {
  classification: {
    type: 'lift-records',
    confidence: 0.92,
    bucket: 'high',
    reasons: ['Matched required lift-record columns'],
    alternatives: [],
  },
  destination: 'lift-records',
  columnMappings: AMBIGUOUS_LIFT_COLUMN_MAPPINGS,
  preview: {
    creates: 0,
    updates: 0,
    skips: 0,
    unresolved: 2,
    deltas: [
      {
        key: '__ambiguous_1',
        label: 'Row 1: Zorbing Machine Press',
        kind: 'create',
        status: 'ambiguous',
        rowIndex: 1,
        originalLift: 'Zorbing Machine Press',
      },
      {
        key: '__ambiguous_2',
        label: 'Row 2: Underwater Kettle Flys',
        kind: 'create',
        status: 'ambiguous',
        rowIndex: 2,
        originalLift: 'Underwater Kettle Flys',
      },
    ],
  },
  ...importErrorList([]),
};

const TWO_DIFFERENT_AMBIGUOUS_LIFT_CSV = new File(
  [
    'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n' +
      '5-3-1,1,1,2026-01-01,Zorbing Machine Press,1,90,10\n' +
      '5-3-1,1,1,2026-01-01,Underwater Kettle Flys,2,60,12',
  ],
  'lifts.csv',
  { type: 'text/csv' },
);

// A custom lift present in the INITIAL server-fetched customLifts prop (not
// created during this wizard session) — used to prove the 409 self-heal merge
// doesn't resurrect a lift that was genuinely deleted server-side in the
// interim (#921 review: sessionCreatedLiftIds scopes the merge to lifts this
// session actually created).
const PRE_EXISTING_CUSTOM_LIFT: CustomLiftResponse = {
  id: 'custom-gribble-fly',
  name: 'Reverse Gribble Fly',
  classification: 'accessory',
  movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
  isBodyweightComponent: false,
  isCustom: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const DELETE_RESURRECTION_PREVIEW: ImportPreviewResponse = {
  classification: {
    type: 'lift-records',
    confidence: 0.92,
    bucket: 'high',
    reasons: ['Matched required lift-record columns'],
    alternatives: [],
  },
  destination: 'lift-records',
  columnMappings: AMBIGUOUS_LIFT_COLUMN_MAPPINGS,
  preview: {
    creates: 0,
    updates: 0,
    skips: 0,
    unresolved: 1,
    deltas: [
      {
        key: '__ambiguous_1',
        label: 'Row 1: Sideways Anvil Curl',
        kind: 'create',
        status: 'ambiguous',
        rowIndex: 1,
        originalLift: 'Sideways Anvil Curl',
      },
    ],
  },
  ...importErrorList([]),
};

const DELETE_RESURRECTION_CSV = new File(
  [
    'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n' +
      '5-3-1,1,1,2026-01-01,Sideways Anvil Curl,1,90,10',
  ],
  'lifts.csv',
  { type: 'text/csv' },
);

// Two blank Lift CELLS (not a missing Lift column, which would leave every
// row's originalLift undefined) — both parse to originalLift: '' (#911
// review, third pass regression fixture). Row 3 has real text so at least one
// row can exercise the batch-resolve path for comparison.
const BLANK_LIFT_CELL_PREVIEW: ImportPreviewResponse = {
  classification: {
    type: 'lift-records',
    confidence: 0.92,
    bucket: 'high',
    reasons: ['Matched required lift-record columns'],
    alternatives: [],
  },
  destination: 'lift-records',
  columnMappings: AMBIGUOUS_LIFT_COLUMN_MAPPINGS,
  preview: {
    creates: 0,
    updates: 0,
    skips: 0,
    unresolved: 2,
    deltas: [
      { key: '__ambiguous_1', label: 'Row 1', kind: 'create', status: 'ambiguous', rowIndex: 1, originalLift: '' },
      { key: '__ambiguous_2', label: 'Row 2', kind: 'create', status: 'ambiguous', rowIndex: 2, originalLift: '' },
    ],
  },
  ...importErrorList([]),
};

const BLANK_LIFT_CELL_CSV = new File(
  [
    'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n' +
      '5-3-1,1,1,2026-01-01,,1,90,10\n' +
      '5-3-1,1,1,2026-01-01,,2,90,8',
  ],
  'lifts.csv',
  { type: 'text/csv' },
);

// A custom lift whose name is a lowercase case-variant of a canonical alias
// ("squat" vs. "Squat") — a distinct, genuinely reachable entry per
// buildEffectiveSlotMap's exact-case-only collision rule (#911 review, third
// pass regression fixture).
const CASE_VARIANT_CUSTOM_LIFT: CustomLiftResponse = {
  id: 'custom-lowercase-squat',
  name: 'squat',
  classification: 'compound',
  movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
  isBodyweightComponent: false,
  isCustom: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const CASE_VARIANT_PREVIEW: ImportPreviewResponse = {
  classification: {
    type: 'lift-records',
    confidence: 0.92,
    bucket: 'high',
    reasons: ['Matched required lift-record columns'],
    alternatives: [],
  },
  destination: 'lift-records',
  columnMappings: AMBIGUOUS_LIFT_COLUMN_MAPPINGS,
  preview: {
    creates: 0,
    updates: 0,
    skips: 0,
    unresolved: 1,
    deltas: [
      {
        key: '__ambiguous_1',
        label: 'Row 1: Some Unknown Lift',
        kind: 'create',
        status: 'ambiguous',
        rowIndex: 1,
        originalLift: 'Some Unknown Lift',
      },
    ],
  },
  ...importErrorList([]),
};

const CASE_VARIANT_CSV = new File(
  [
    'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n' +
      '5-3-1,1,1,2026-01-01,Some Unknown Lift,1,90,10',
  ],
  'lifts.csv',
  { type: 'text/csv' },
);

// #920: two previews that both place their one ambiguous row at rowIndex 1 —
// liftOverrides/createDrafts are keyed by rowIndex alone (see analyze()'s own
// comment on why every rowIndex-keyed map must be cleared on replacement), so
// a stale write from a request started against GEN1 would land in the exact
// state slot GEN2's own row 1 reads from if previewGeneration didn't block
// it. Distinct originalLift text (rather than reusing one fixture for both
// generations) rules out a lift name accidentally matching across previews
// as an alternate explanation for a passing assertion.
const RACE_GEN1_PREVIEW: ImportPreviewResponse = {
  classification: {
    type: 'lift-records',
    confidence: 0.92,
    bucket: 'high',
    reasons: ['Matched required lift-record columns'],
    alternatives: [],
  },
  destination: 'lift-records',
  columnMappings: AMBIGUOUS_LIFT_COLUMN_MAPPINGS,
  preview: {
    creates: 0,
    updates: 0,
    skips: 0,
    unresolved: 1,
    deltas: [
      {
        key: '__ambiguous_1',
        label: 'Row 1: Legacy Row One Name',
        kind: 'create',
        status: 'ambiguous',
        rowIndex: 1,
        originalLift: 'Legacy Row One Name',
      },
    ],
  },
  ...importErrorList([]),
};

const RACE_GEN2_PREVIEW: ImportPreviewResponse = {
  ...RACE_GEN1_PREVIEW,
  preview: {
    creates: 0,
    updates: 0,
    skips: 0,
    unresolved: 1,
    deltas: [
      {
        key: '__ambiguous_1',
        label: 'Row 1: Fresh Row One Name',
        kind: 'create',
        status: 'ambiguous',
        rowIndex: 1,
        originalLift: 'Fresh Row One Name',
      },
    ],
  },
};

const RACE_GEN1_CSV = new File(
  [
    'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n' +
      '5-3-1,1,1,2026-01-01,Legacy Row One Name,1,90,10',
  ],
  'legacy.csv',
  { type: 'text/csv' },
);

const RACE_GEN2_CSV = new File(
  [
    'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n' +
      '5-3-1,1,1,2026-01-01,Fresh Row One Name,1,95,8',
  ],
  'fresh.csv',
  { type: 'text/csv' },
);

// Resolves/rejects from outside the mocked call itself — lets a test hold a
// mocked client-api call open across an intervening UI action (here:
// replacing the preview mid-request via Back → re-analyze), then settle it
// afterward to observe what the resolution actually did. A plain function
// declaration (not an arrow) so the <T> is unambiguous in this .tsx file.
function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function datalistOptionValues(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('#lift-catalog option')).map(
    (o) => (o as HTMLOptionElement).value,
  );
}

// Navigates to REVIEW with RACE_GEN1_PREVIEW, picks "Accessory", and clicks
// Create for its one ambiguous row — leaving the create in flight against
// whatever mock implementation the calling test configured beforehand.
async function startStaleCreate(user: ReturnType<typeof userEvent.setup>) {
  await navigateToLiftRecordsReview(user, RACE_GEN1_CSV);
  await user.click(screen.getByRole('button', { name: 'Accessory' }));
  const createButton = screen.getByRole('button', {
    name: 'Create "Legacy Row One Name" as a new lift',
  });
  await user.click(createButton);
  await waitFor(() => expect(createButton).toBeDisabled());
}

// Bumps previewGeneration past the in-flight create's captured
// startGeneration by replacing the preview entirely: Back to Source (REVIEW
// → MAP_COLUMNS → CLASSIFY → SOURCE — global `busy` never gates this, since
// handleCreateLift tracks its own per-row busy state instead, not the
// wizard's own), then re-upload and re-analyze with RACE_GEN2_CSV, landing
// back on REVIEW with GEN2's own (distinctly-named, still-unresolved) row 1
// showing.
async function replacePreviewMidRequest(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Back' })); // Review → Map columns
  await user.click(screen.getByRole('button', { name: 'Back' })); // Map columns → Classify
  await user.click(screen.getByRole('button', { name: 'Back' })); // Classify → Source
  await user.upload(screen.getByLabelText('CSV file'), RACE_GEN2_CSV);
  await user.click(screen.getByRole('button', { name: 'Analyze' }));
  await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
  await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
  expect(
    screen.getByText('No match — create "Fresh Row One Name" as a new lift'),
  ).toBeInTheDocument();
}

// After the stale request settles, GEN2's own row 1 must still show its own
// unresolved original text and "create new" prompt — none of the discarded
// request's outcome (a resolved override, a clobbered draft, an error
// message) may have been written into the rowIndex-1 slot GEN2 now owns.
function expectGen2RowUndisturbed() {
  expect(screen.getByLabelText('Lift name for row 1')).toHaveValue('Fresh Row One Name');
  expect(
    screen.getByText('No match — create "Fresh Row One Name" as a new lift'),
  ).toBeInTheDocument();
}

describe('ImportWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDryRun.mockResolvedValue({
      ok: true,
      data: { destination: 'lift-records', created: 0, updated: 0, skipped: 0 },
    });
    mockFetchMissing.mockResolvedValue([]);
  });

  // The usability tester's file against Squat 315, Bench Press 225 and Deadlift 405 (#3518).
  it('says at Review which maxes are stored unchanged, and names the file’s spelling at Preview (#3518)', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue({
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
    });
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await navigateToReview(user, new File(['Date Updated,Lift,Weight\n1/1/2026,Back Squat,325'], 'tm.csv', { type: 'text/csv' }));

    expect(screen.getByTestId('import-unchanged-maxes')).toHaveTextContent(
      '1 max in this file is already stored with the same weight, so it isn’t listed here and won’t be written: Deadlift 405 lbs.',
    );

    await nextToPreview(user);
    expect(
      within(screen.getByRole('list', { name: 'Training maxes in this import' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Squat (Back Squat in your file): 325 lbs, replacing 315 lbs',
      'Bench Press: 235 lbs, replacing 225 lbs',
      'Deadlift: 405 lbs, the same as stored, so skipped',
    ]);
  });

  it('walks Source → Classify → Review → Preview → Done for a confident classification', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: { destination: 'training-maxes', created: 2, updated: 1, skipped: 0, batchId: 'batch-1' },
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);

    // REVIEW step shows the editable TM list. The step names are also in the progress list (#1955),
    // so read the current step from there.
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Review');
    expect(screen.getByLabelText('Weight for squat')).toBeInTheDocument();
    expect(screen.getByLabelText('Weight for pin press')).toBeInTheDocument();

    await nextToPreview(user); // Review → Preview

    // PREVIEW step shows count pills.
    expect(screen.getByText('Preview changes')).toBeInTheDocument();
    // And each max the import writes, with what it replaces (#3303).
    expect(
      within(screen.getByRole('list', { name: 'Training maxes in this import' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['squat: 300 lbs, a new max', 'pin press: 210 lbs, replacing 200 lbs']);
    expect(screen.getByRole('button', { name: 'Commit import' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Commit import' }));

    await waitFor(() => expect(screen.getByText('Import complete')).toBeInTheDocument());
    // Commit receives a rebuilt File for training-maxes.
    expect(mockCommit).toHaveBeenCalledWith(
      'prog-1',
      expect.any(File),
      'training-maxes',
      undefined,
    );
  });

  // The header said "Step 7 of 7 · Done" after the import was undone, while the page said
  // "Import undone" (#2209). The last step keeps its place and is named for what happened.
  it('names the last step Undone once the import is undone', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: { destination: 'training-maxes', created: 2, updated: 1, skipped: 0, batchId: 'batch-2209' },
    });
    mockUndo.mockResolvedValue({ batchId: 'batch-2209', restored: 3, removed: 0, skipped: 0, flagged: [] });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await navigateToReview(user, new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', { type: 'text/csv' }));
    await nextToPreview(user); // Review → Preview
    await user.click(screen.getByRole('button', { name: 'Commit import' }));
    await screen.findByText('Import complete');
    expect(screen.getByText('Step 7 of 7 · Done')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo this import' }));
    await screen.findByText('Import undone');

    expect(screen.getByText('Step 7 of 7 · Undone')).toBeInTheDocument();
    expect(screen.queryByText('Step 7 of 7 · Done')).not.toBeInTheDocument();
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Undone');
  });

  describe('undo wording (#3460)', () => {
    async function commitAndUndo(user: ReturnType<typeof userEvent.setup>) {
      mockPreview.mockResolvedValue(TM_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 2, updated: 1, skipped: 0, batchId: 'batch-3460' },
      });
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', { type: 'text/csv' }));
      await nextToPreview(user);
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await screen.findByText('Import complete');
      await user.click(screen.getByRole('button', { name: 'Undo this import' }));
    }

    it('names created rows removed and changed rows restored', async () => {
      const user = userEvent.setup();
      mockUndo.mockResolvedValue({ batchId: 'batch-3460', restored: 3, removed: 2, skipped: 0, flagged: [] });
      await commitAndUndo(user);
      expect(await screen.findByText('Undo complete: 2 removed, 1 restored.')).toBeInTheDocument();
    });

    it('says in plain words that an import already gone had nothing to undo, and stops offering Undo', async () => {
      const user = userEvent.setup();
      mockUndo.mockRejectedValue(new ApiClientError('Undo import failed (HTTP 404)', 404, 'import-batch-not-found'));
      await commitAndUndo(user);
      expect(await screen.findByText(UNDO_ALREADY_GONE)).toBeInTheDocument();
      expect(screen.queryByText(/HTTP 404/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Undo this import' })).not.toBeInTheDocument();
    });
  });

  // A file with no column information reached Map columns showing only "No column information
  // available for this file.", which read as a dead end (#2210). It says what Next does instead.
  it('says a training-max file with nothing to map goes on to Review', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue({ ...TM_PREVIEW, columnMappings: null });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(
      screen.getByLabelText('CSV file'),
      new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', { type: 'text/csv' }),
    );
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await user.click(await screen.findByRole('button', { name: 'Next' })); // Classify → Map columns
    await screen.findByRole('heading', { name: 'Map columns' });

    expect(screen.getByText("This file's columns need no mapping. Choose Next to review its rows.")).toBeInTheDocument();
    expect(screen.queryByText(/No column information/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' })); // Map columns → Review
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument();
  });

  describe('rows spelling one lift differently (#1135)', () => {
    const COLLISION_PREVIEW: ImportPreviewResponse = {
      ...TM_PREVIEW,
      preview: {
        creates: 2,
        updates: 0,
        skips: 0,
        unresolved: 0,
        // `Squat` stores as back-squat, and the slot map leaves `Back Squat` as written.
        deltas: [
          { key: 'back-squat', label: 'Back Squat', kind: 'create', after: '300' },
          { key: 'Back Squat', label: 'Back Squat', kind: 'create', after: '320' },
        ],
        spellingCollisions: [
          {
            key: 'back-squat',
            label: 'Back Squat',
            rows: [
              { spelling: 'Back Squat', lift: 'Back Squat', weight: 320, dateUpdated: '2026-01-01' },
              { spelling: 'Squat', lift: 'back-squat', weight: 300, dateUpdated: '2025-01-01' },
            ],
          },
        ],
      },
    };
    // Both spellings store under overhead-press, so only the newer row is on the list.
    const SHARED_LIFT_PREVIEW: ImportPreviewResponse = {
      ...TM_PREVIEW,
      preview: {
        creates: 1,
        updates: 0,
        skips: 1,
        unresolved: 0,
        deltas: [
          { key: 'overhead-press', label: 'overhead-press', kind: 'create', after: '115' },
          { key: 'overhead-press~2', label: 'overhead-press', kind: 'skip', after: '75' },
        ],
        spellingCollisions: [
          {
            key: 'overhead-press',
            label: 'Overhead Press',
            rows: [
              { spelling: 'OH Press', lift: 'overhead-press', weight: 115, dateUpdated: '2026-01-01' },
              { spelling: 'OH Press-HV', lift: 'overhead-press', weight: 75, dateUpdated: '2024-01-01' },
            ],
          },
        ],
      },
    };
    const KEPT_LIFT = { id: 'custom-1', name: 'Squat (custom)', classification: 'compound' };

    async function committedCsv(user: ReturnType<typeof userEvent.setup>): Promise<string> {
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalled());
      const committed = mockCommit.mock.calls[0]?.[1] as File;
      return readFileText(committed);
    }

    // `rowIndex` is the row's position in the notice, most recent first.
    async function keepAsCustom(user: ReturnType<typeof userEvent.setup>, spelling: string, rowIndex: number) {
      const notice = screen.getByRole('status');
      const compound = within(notice).getAllByRole('button', { name: 'Compound' })[rowIndex];
      if (!compound) throw new Error(`No classification buttons for row ${rowIndex}`);
      await user.click(compound);
      await user.click(within(notice).getByRole('button', { name: `Keep ${spelling} as a custom lift` }));
    }

    beforeEach(() => {
      mockPreview.mockResolvedValue(COLLISION_PREVIEW);
      mockCreateCustomLift.mockResolvedValue({ ok: true, data: KEPT_LIFT } as never);
      mockDryRun.mockResolvedValue({ ok: true, data: { destination: 'training-maxes', created: 2, updated: 0, skipped: 0 } } as never);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 2, updated: 0, skipped: 0, batchId: 'batch-1' },
      });
    });

    it('warns in Review, naming both spellings', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      expect(screen.getByRole('status')).toHaveTextContent(
        'Back Squat and Squat are both Back Squat. Their maxes are stored separately',
      );
      expect(screen.getByRole('status')).toHaveTextContent('not always the most recent');
    });

    it('says only the most recent is stored when the rows share a stored lift', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(SHARED_LIFT_PREVIEW);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      expect(screen.getByRole('status')).toHaveTextContent(
        'OH Press and OH Press-HV are both Overhead Press, so only the most recent max in this file is stored (OH Press, 115 lbs).',
      );
    });

    it('says which rows share a stored lift when only some do', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        ...TM_PREVIEW,
        preview: {
          creates: 2,
          updates: 0,
          skips: 1,
          unresolved: 0,
          deltas: [
            { key: 'bench-press', label: 'Bench Press', kind: 'create', after: '210' },
            { key: 'Flat Bench Press', label: 'Flat Bench Press', kind: 'create', after: '220' },
          ],
          spellingCollisions: [
            {
              key: 'bench-press',
              label: 'Bench Press',
              rows: [
                { spelling: 'Flat Bench Press', lift: 'Flat Bench Press', weight: 220, dateUpdated: '2026-01-01' },
                { spelling: 'Bench P.', lift: 'bench-press', weight: 210, dateUpdated: '2025-01-01' },
                { spelling: 'Bench Press', lift: 'bench-press', weight: 200, dateUpdated: '2024-01-01' },
              ],
            },
          ],
        },
      });
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      const notice = screen.getByRole('status');
      expect(notice).toHaveTextContent('Their maxes are stored separately');
      expect(notice).toHaveTextContent(
        'Of Bench P. and Bench Press, only the most recent max in this file is stored (Bench P., 210 lbs).',
      );
      // The list names the stored lifts as the file did.
      expect(screen.getByLabelText('Weight for Bench P.')).toHaveValue(210);
    });

    it('names rows stored separately as the file did, since the API names both after the lift', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      expect(screen.getByLabelText('Weight for Squat')).toHaveValue(300);
      expect(screen.getByLabelText('Weight for Back Squat')).toHaveValue(320);
    });

    it('shows the conflict message when the list can\'t be re-read after a 409', async () => {
      const user = userEvent.setup();
      mockCreateCustomLift.mockResolvedValue({ ok: false, conflictMessage: 'that name is reserved' } as never);
      mockFetchCustomLifts.mockRejectedValue(new Error('offline'));
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'Squat', 1);
      expect(await screen.findByText('that name is reserved')).toBeInTheDocument();
    });

    it('does not reuse a custom lift the file already has a row for', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        ...COLLISION_PREVIEW,
        preview: {
          creates: 2,
          updates: 0,
          skips: 1,
          unresolved: 0,
          deltas: [
            { key: 'back-squat', label: 'Back Squat', kind: 'create', after: '300' },
            { key: 'Back Squat', label: 'Back Squat', kind: 'create', after: '320' },
            { key: 'custom-1', label: 'Squat (custom)', kind: 'skip', after: '150' },
          ],
          spellingCollisions: COLLISION_PREVIEW.preview?.spellingCollisions,
        },
      });
      mockCreateCustomLift.mockResolvedValue({ ok: false, conflictMessage: 'taken' } as never);
      mockFetchCustomLifts.mockResolvedValue([KEPT_LIFT] as never);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'Squat', 1);
      expect(await screen.findByText('Squat (custom) already has a max in this import. Try another name.')).toBeInTheDocument();
    });

    it('blocks Next, Back and other rows while a Keep is pending, so the commit includes the kept row', async () => {
      const user = userEvent.setup();
      let finish: (value: unknown) => void = () => undefined;
      mockCreateCustomLift.mockReturnValue(new Promise((resolve) => { finish = resolve; }) as never);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'Squat', 1);

      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Keep Back Squat as a custom lift' })).toBeDisabled();

      await act(async () => finish({ ok: true, data: KEPT_LIFT }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled());
      const csv = await committedCsv(user);
      expect(csv).toContain('"custom-1",300');
    });

    it('keeps an edit made to the row\'s weight in Review', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      const weight = screen.getByLabelText('Weight for Squat');
      await user.clear(weight);
      await user.type(weight, '305');
      await keepAsCustom(user, 'Squat', 1);
      await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());

      const csv = await committedCsv(user);
      expect(csv).toContain('"custom-1",305');
    });

    it('reuses a custom lift of that name left by an earlier import', async () => {
      const user = userEvent.setup();
      mockCreateCustomLift.mockResolvedValue({ ok: false, conflictMessage: 'taken' } as never);
      mockFetchCustomLifts.mockResolvedValue([KEPT_LIFT] as never);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'Squat', 1);
      await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());

      const csv = await committedCsv(user);
      expect(csv).toContain('"custom-1",300');
    });

    it('does not put one custom lift on the list twice', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        ...COLLISION_PREVIEW,
        preview: {
          creates: 3,
          updates: 0,
          skips: 0,
          unresolved: 0,
          deltas: [
            { key: 'back-squat', label: 'Back Squat', kind: 'create', after: '300' },
            { key: 'Back Squat', label: 'Back Squat', kind: 'create', after: '320' },
            { key: 'BS', label: 'BS', kind: 'create', after: '280' },
          ],
          spellingCollisions: [
            {
              key: 'back-squat',
              label: 'Back Squat',
              rows: [
                { spelling: 'Back Squat', lift: 'Back Squat', weight: 320, dateUpdated: '2026-01-01' },
                { spelling: 'Squat', lift: 'back-squat', weight: 300, dateUpdated: '2025-01-01' },
                { spelling: 'BS', lift: 'BS', weight: 280, dateUpdated: '2024-01-01' },
              ],
            },
          ],
        },
      });
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'Squat', 1);
      await screen.findByLabelText('Weight for Squat (custom)');

      mockCreateCustomLift.mockResolvedValue({ ok: false, conflictMessage: 'taken' } as never);
      mockFetchCustomLifts.mockResolvedValue([KEPT_LIFT] as never);
      const name = screen.getByRole('textbox', { name: 'Custom lift name for BS' });
      await user.clear(name);
      await user.type(name, 'Squat (custom)');
      await keepAsCustom(user, 'BS', 1);
      expect(await screen.findByText('Squat (custom) already has a max in this import. Try another name.')).toBeInTheDocument();
    });

    it('stores both maxes when a row is kept as a custom lift, and writes neither twice', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'Squat', 1);

      expect(mockCreateCustomLift).toHaveBeenCalledWith({ name: 'Squat (custom)', classification: 'compound' });
      // Resolved, so the warning has gone and the kept row is on the list.
      await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
      expect(screen.getByLabelText('Weight for Squat (custom)')).toHaveValue(300);

      const csv = await committedCsv(user);
      expect(csv).toContain('"Back Squat",320');
      expect(csv).toContain('"custom-1",300');
      expect(csv).not.toContain('"back-squat"');
    });

    it('stores both maxes when the row kept is the older of two sharing a stored lift', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(SHARED_LIFT_PREVIEW);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'OH Press-HV', 1);
      await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());

      const csv = await committedCsv(user);
      expect(csv).toContain('"overhead-press",115');
      expect(csv).toContain('"custom-1",75');
    });

    it('lets the older row take over a shared stored lift when the newer is kept', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(SHARED_LIFT_PREVIEW);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'OH Press', 0);
      await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());

      const csv = await committedCsv(user);
      expect(csv).toContain('"overhead-press",75');
      expect(csv).toContain('"custom-1",115');
      expect(csv).not.toContain('"overhead-press",115');
    });

    it('shows the server\'s reason, and keeps the warning, when the name can\'t be used', async () => {
      const user = userEvent.setup();
      mockCreateCustomLift.mockResolvedValue({ ok: false, conflictMessage: "'Squat (custom)' is reserved" } as never);
      mockFetchCustomLifts.mockResolvedValue([]);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'Squat', 1);
      expect(await screen.findByText("'Squat (custom)' is reserved")).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeInTheDocument();
    });

    // A kept row moves to its new lift on the list, which a column remap clears (#1614).
    it('says a column remap cleared a row kept as a custom lift', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, new File(['Date Updated,Lift,Weight'], 'tm.csv', { type: 'text/csv' }));
      await keepAsCustom(user, 'Squat', 1);
      await screen.findByLabelText('Weight for Squat (custom)');

      await user.click(screen.getByRole('button', { name: 'Back' })); // Review → Map
      await user.selectOptions(screen.getByLabelText('Map column Lift'), 'weight');
      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'lift');
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));

      expect(await screen.findByText(/were cleared/)).toBeInTheDocument();
    });
  });

  describe('strength-goal rows spelling one lift differently (#1169)', () => {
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
          { key: 'Back Squat', label: 'Back Squat', kind: 'create', after: '400 lbs', rowIndex: 2 },
          { key: 'bench-press', label: 'Bench Press', kind: 'create', after: '250 lbs', rowIndex: 3 },
        ],
        goalSpellingCollisions: [
          {
            key: 'back-squat',
            label: 'Back Squat',
            rows: [
              { spelling: 'Squat', lift: 'back-squat', value: '350 lbs', rowIndexes: [1] },
              { spelling: 'Back Squat', lift: 'Back Squat', value: '400 lbs', rowIndexes: [2] },
            ],
          },
        ],
      },
    };
    // What the server previews once Squat is kept: its row moves, and nothing collides.
    const KEPT_PREVIEW: ImportPreviewResponse = {
      ...GOALS_PREVIEW,
      preview: {
        creates: 2,
        updates: 0,
        skips: 0,
        unresolved: 0,
        deltas: [
          { key: 'custom-1', label: 'Squat (custom)', kind: 'create', after: '350 lbs', rowIndex: 1 },
          { key: 'Back Squat', label: 'Back Squat', kind: 'create', after: '400 lbs', rowIndex: 2 },
          { key: 'bench-press', label: 'Bench Press', kind: 'create', after: '250 lbs', rowIndex: 3 },
        ],
      },
    };
    const KEPT_LIFT = { id: 'custom-1', name: 'Squat (custom)', classification: 'compound' };
    const FILE = new File(['Lift,Current TM,Intermediate'], 'goals.csv', { type: 'text/csv' });

    async function toReview(user: ReturnType<typeof userEvent.setup>) {
      await user.upload(screen.getByLabelText('CSV file'), FILE);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await user.click(await screen.findByRole('button', { name: 'Next' })); // Classify → Map
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await screen.findByRole('status');
    }

    async function keep(user: ReturnType<typeof userEvent.setup>, spelling: string, position: number) {
      const notice = screen.getByRole('status');
      const compound = within(notice).getAllByRole('button', { name: 'Compound' })[position];
      if (!compound) throw new Error(`No classification buttons at ${position}`);
      await user.click(compound);
      await user.click(within(notice).getByRole('button', { name: `Keep ${spelling} as a custom lift` }));
    }

    beforeEach(() => {
      mockPreview.mockReset();
      mockPreview.mockResolvedValueOnce(GOALS_PREVIEW).mockResolvedValue(KEPT_PREVIEW);
      mockCreateCustomLift.mockResolvedValue({ ok: true, data: KEPT_LIFT } as never);
      mockDryRun.mockResolvedValue({ ok: true, data: { destination: 'strength-goals', created: 3, updated: 0, skipped: 0 } });
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'strength-goals', created: 3, updated: 0, skipped: 0, batchId: 'batch-1' },
      });
    });

    it('warns, naming both spellings, and lists each row as the file spelled it', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);

      const notice = screen.getByRole('status');
      expect(notice).toHaveTextContent('Squat and Back Squat are both Back Squat.');
      expect(notice).toHaveTextContent('Their goals are stored separately');
      expect(notice).toHaveTextContent('Keep Squat (350 lbs) as a custom lift');
      expect(screen.getByRole('button', { name: 'Exclude Squat' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Exclude Back Squat' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Exclude Bench Press' })).toBeInTheDocument();
    });

    it('says which goal is stored when two spellings share a stored lift', async () => {
      const user = userEvent.setup();
      mockPreview.mockReset();
      mockPreview.mockResolvedValue({
        ...GOALS_PREVIEW,
        preview: {
          creates: 1,
          updates: 0,
          skips: 1,
          unresolved: 0,
          deltas: [
            { key: 'overhead-press', label: 'Overhead Press', kind: 'create', after: '150 lbs', rowIndex: 1 },
            { key: 'overhead-press#2', label: 'Overhead Press', kind: 'skip', after: '100 lbs', rowIndex: 2 },
          ],
          goalSpellingCollisions: [
            {
              key: 'overhead-press',
              label: 'Overhead Press',
              rows: [
                { spelling: 'OH Press', lift: 'overhead-press', value: '150 lbs', rowIndexes: [1] },
                { spelling: 'OH Press-HV', lift: 'overhead-press', value: '100 lbs', rowIndexes: [2] },
              ],
            },
          ],
        },
      });
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      expect(screen.getByRole('status')).toHaveTextContent(
        'OH Press and OH Press-HV are both Overhead Press, so only the first goal in this file is stored (OH Press, 150 lbs). To keep another goal, keep its row as a custom lift.',
      );
    });

    it('keeps a row by previewing and committing the original file with an override', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await keep(user, 'Squat', 0);

      expect(mockCreateCustomLift).toHaveBeenCalledWith({ name: 'Squat (custom)', classification: 'compound' });
      await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
      expect(mockPreview).toHaveBeenLastCalledWith(
        'prog-1',
        mockPreview.mock.calls[0]?.[1],
        'strength-goals',
        expect.objectContaining({ liftOverrides: { 1: 'custom-1' } }),
      );
      expect(screen.getByRole('button', { name: 'Exclude Squat (custom)' })).toBeInTheDocument();

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalled());
      const [, committed, destination, opts] = mockCommit.mock.calls[0]!;
      expect(committed).toBe(mockPreview.mock.calls[0]?.[1]);
      expect(destination).toBe('strength-goals');
      expect(opts?.liftOverrides).toEqual({ 1: 'custom-1' });
      expect(mockDryRun.mock.calls[0]?.[3]?.liftOverrides).toEqual({ 1: 'custom-1' });
    });

    it('sends no override when nothing is kept', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalled());
      expect(mockCommit.mock.calls[0]?.[3]?.liftOverrides).toBeUndefined();
    });

    it('stops warning once a colliding row is excluded', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await user.click(screen.getByRole('button', { name: 'Exclude Back Squat' }));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    it('keeps an exclusion on its row when the new preview changes the row keys', async () => {
      const user = userEvent.setup();
      mockPreview.mockReset();
      const threeSpellings: ImportPreviewResponse = {
        ...GOALS_PREVIEW,
        preview: {
          creates: 2,
          updates: 0,
          skips: 1,
          unresolved: 0,
          deltas: [
            { key: 'overhead-press', label: 'Overhead Press', kind: 'create', after: '150 lbs', rowIndex: 1 },
            { key: 'overhead-press#2', label: 'Overhead Press', kind: 'skip', after: '100 lbs', rowIndex: 2 },
            { key: 'Overhead Press', label: 'Overhead Press', kind: 'create', after: '120 lbs', rowIndex: 3 },
          ],
          goalSpellingCollisions: [
            {
              key: 'overhead-press',
              label: 'Overhead Press',
              rows: [
                { spelling: 'OH Press', lift: 'overhead-press', value: '150 lbs', rowIndexes: [1] },
                { spelling: 'OH Press-HV', lift: 'overhead-press', value: '100 lbs', rowIndexes: [2] },
                { spelling: 'Overhead Press', lift: 'Overhead Press', value: '120 lbs', rowIndexes: [3] },
              ],
            },
          ],
        },
      };
      mockPreview.mockResolvedValueOnce(threeSpellings).mockResolvedValue({
        ...threeSpellings,
        preview: {
          creates: 3,
          updates: 0,
          skips: 0,
          unresolved: 0,
          // OH Press-HV, excluded as overhead-press#2, now has the bare key.
          deltas: [
            { key: 'custom-1', label: 'OH Press (custom)', kind: 'create', after: '150 lbs', rowIndex: 1 },
            { key: 'overhead-press', label: 'Overhead Press', kind: 'create', after: '100 lbs', rowIndex: 2 },
            { key: 'Overhead Press', label: 'Overhead Press', kind: 'create', after: '120 lbs', rowIndex: 3 },
          ],
        },
      });
      mockCreateCustomLift.mockResolvedValue({
        ok: true,
        data: { id: 'custom-1', name: 'OH Press (custom)', classification: 'compound' },
      } as never);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await user.click(screen.getByRole('button', { name: 'Exclude OH Press-HV' }));
      await keep(user, 'OH Press', 0);
      await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));

      await screen.findByRole('button', { name: 'Re-include Overhead Press' });
      await nextToPreview(user); // Review → Preview
      await waitFor(() => expect(mockDryRun).toHaveBeenCalled());
      expect(mockDryRun.mock.calls[0]?.[3]?.excludeKeys).toEqual(['__row_2']);
    });

    it('shows an error and sends no override when the new preview fails', async () => {
      const user = userEvent.setup();
      mockPreview.mockReset();
      mockPreview.mockResolvedValueOnce(GOALS_PREVIEW).mockRejectedValue(new Error('offline'));
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await keep(user, 'Squat', 0);

      expect(await screen.findByText('Could not update the preview. Try again.')).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeInTheDocument();
      await nextToPreview(user); // Review → Preview
      await waitFor(() => expect(mockDryRun).toHaveBeenCalled());
      expect(mockDryRun.mock.calls[0]?.[3]?.liftOverrides).toBeUndefined();
    });

    it('retries a failed preview by reusing the lift the first Keep left behind', async () => {
      const user = userEvent.setup();
      mockPreview.mockReset();
      mockPreview
        .mockResolvedValueOnce(GOALS_PREVIEW)
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(KEPT_PREVIEW);
      mockCreateCustomLift
        .mockResolvedValueOnce({ ok: true, data: KEPT_LIFT } as never)
        .mockResolvedValueOnce({ ok: false, conflictMessage: 'exists' } as never);
      mockFetchCustomLifts.mockResolvedValue([KEPT_LIFT] as never);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await keep(user, 'Squat', 0);
      await screen.findByText('Could not update the preview. Try again.');

      await user.click(within(screen.getByRole('status')).getByRole('button', { name: 'Keep Squat as a custom lift' }));
      await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
      await nextToPreview(user); // Review → Preview
      await waitFor(() => expect(mockDryRun).toHaveBeenCalled());
      expect(mockDryRun.mock.calls[0]?.[3]?.liftOverrides).toEqual({ 1: 'custom-1' });
    });

    it('shows an error when the new preview comes back with no rows', async () => {
      const user = userEvent.setup();
      mockPreview.mockReset();
      mockPreview
        .mockResolvedValueOnce(GOALS_PREVIEW)
        .mockResolvedValue({ ...GOALS_PREVIEW, preview: null, ...importErrorList([{ row: 1, code: 'unrecognized-lift', message: 'gone' }]) });
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await keep(user, 'Squat', 0);
      expect(await screen.findByText('Could not update the preview. Try again.')).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeInTheDocument();
    });

    it('refuses a new lift name that another row already spells, since it would merge them', async () => {
      const user = userEvent.setup();
      mockPreview.mockReset();
      mockPreview.mockResolvedValueOnce(GOALS_PREVIEW).mockResolvedValue({
        ...KEPT_PREVIEW,
        preview: {
          ...KEPT_PREVIEW.preview!,
          deltas: [
            ...KEPT_PREVIEW.preview!.deltas,
            { key: 'custom-1#1', label: 'Squat (custom)', kind: 'skip', after: '300 lbs', rowIndex: 4 },
          ],
        },
      });
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await keep(user, 'Squat', 0);
      expect(
        await screen.findByText('Squat (custom) already has a goal in this import. Try another name.'),
      ).toBeInTheDocument();
      await nextToPreview(user); // Review → Preview
      await waitFor(() => expect(mockDryRun).toHaveBeenCalled());
      expect(mockDryRun.mock.calls[0]?.[3]?.liftOverrides).toBeUndefined();
    });

    it('names the row actually stored once a spelling\'s first row is excluded', async () => {
      const user = userEvent.setup();
      mockPreview.mockReset();
      mockPreview.mockResolvedValue({
        ...GOALS_PREVIEW,
        preview: {
          creates: 1,
          updates: 0,
          skips: 2,
          unresolved: 0,
          deltas: [
            { key: 'overhead-press', label: 'Overhead Press', kind: 'create', after: '150 lbs', rowIndex: 1 },
            { key: 'overhead-press#1', label: 'Overhead Press', kind: 'skip', after: '100 lbs', rowIndex: 2 },
            { key: 'overhead-press#2', label: 'Overhead Press', kind: 'skip', after: '160 lbs', rowIndex: 3 },
          ],
          goalSpellingCollisions: [
            {
              key: 'overhead-press',
              label: 'Overhead Press',
              rows: [
                { spelling: 'OH Press', lift: 'overhead-press', value: '150 lbs', rowIndexes: [1, 3] },
                { spelling: 'OH Press-HV', lift: 'overhead-press', value: '100 lbs', rowIndexes: [2] },
              ],
            },
          ],
        },
      });
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await user.click(screen.getAllByRole('button', { name: 'Exclude OH Press' })[0]!);

      const notice = screen.getByRole('status');
      expect(notice).toHaveTextContent('OH Press-HV and OH Press are both Overhead Press');
      expect(notice).toHaveTextContent('only the first goal in this file is stored (OH Press-HV, 100 lbs)');
      expect(notice).toHaveTextContent('Keep OH Press (160 lbs) as a custom lift');
    });

    it('leaves an excluded kept row out of the overrides', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await keep(user, 'Squat', 0);
      await user.click(await screen.findByRole('button', { name: 'Exclude Squat (custom)' }));
      await nextToPreview(user); // Review → Preview
      await waitFor(() => expect(mockDryRun).toHaveBeenCalled());
      expect(mockDryRun.mock.calls[0]?.[3]?.liftOverrides).toBeUndefined();
      expect(mockDryRun.mock.calls[0]?.[3]?.excludeKeys).toEqual(['__row_1']);
    });

    // #1179: the goals page lists a goal with no training max, so a kept goal no longer waits on one.
    it('no longer says a kept goal needs a training max to show on the goals page', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      const notice = screen.getByRole('status');
      expect(notice).toHaveTextContent('the goals page may show progress toward only one of them.');
      expect(notice).not.toHaveTextContent('training max');
    });

    it('does not reuse a custom lift the file already has a goal for', async () => {
      const user = userEvent.setup();
      mockPreview.mockReset();
      mockPreview.mockResolvedValue({
        ...GOALS_PREVIEW,
        preview: {
          ...GOALS_PREVIEW.preview!,
          deltas: [
            ...GOALS_PREVIEW.preview!.deltas,
            { key: 'custom-1', label: 'Squat (custom)', kind: 'create', after: '300 lbs', rowIndex: 4 },
          ],
        },
      });
      mockCreateCustomLift.mockResolvedValue({ ok: false, conflictMessage: 'exists' } as never);
      mockFetchCustomLifts.mockResolvedValue([KEPT_LIFT] as never);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);
      await keep(user, 'Squat', 0);
      expect(
        await screen.findByText('Squat (custom) already has a goal in this import. Try another name.'),
      ).toBeInTheDocument();
      expect(mockPreview).toHaveBeenCalledTimes(1);
    });
  });

  // #911 review, tenth pass: the REVIEW-step error block had no coverage at
  // all — round 9 converted its bare `.slice(0, 20)` to the shared constant
  // and added an "N more" note, matching the two already-tested sites, but
  // itself went untested.
  it('REVIEW step shows a capped error list with a "more errors" indicator', async () => {
    const overflowCount = 5;
    const totalErrors = IMPORT_LIST_LIMIT + overflowCount;
    const user = userEvent.setup();
    mockPreview.mockResolvedValue({
      ...TM_PREVIEW,
      ...importErrorList(Array.from({ length: totalErrors }, (_, i) => ({
        row: i + 1,
        field: 'weight',
        code: 'weight-invalid',
        message: `Row ${i + 1} failed`,
      }))),
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);

    expect(
      screen.getByText(`This file has ${totalErrors} problem(s):`),
    ).toBeInTheDocument();
    expect(screen.getByText(/Row 1\b/)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(`Row ${totalErrors}\\b`))).not.toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`…and ${overflowCount} more error\\(s\\) not shown\\.`)),
    ).toBeInTheDocument();
  });

  // #911 review, eighth pass: the commitErrors render path had no coverage at
  // all before this test — for any destination, not just training-maxes.
  // Asserts both the truncation itself and the "N more" indicator required
  // alongside it (without it, a user who fixes only the visible rows and
  // re-submits is rejected again with no warning more errors existed).
  it('shows a capped error list with a "more errors" indicator when commit fails', async () => {
    // Derived from IMPORT_LIST_LIMIT, not hardcoded — see the identical
    // rationale in LiftRecordsImportForm.test.tsx's sibling test (#911 review,
    // ninth pass).
    const overflowCount = 5;
    const totalErrors = IMPORT_LIST_LIMIT + overflowCount;
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: false,
      ...importErrorList(Array.from({ length: totalErrors }, (_, i) => ({
        row: i + 1,
        code: 'weight-invalid',
        message: `Row ${i + 1} failed`,
      }))),
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);
    await nextToPreview(user); // Review → Preview
    await user.click(screen.getByRole('button', { name: 'Commit import' }));

    await waitFor(() => expect(screen.getByText('Commit failed:')).toBeInTheDocument());
    expect(screen.getByText(/Row 1 failed/)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(`Row ${totalErrors} failed`))).not.toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`…and ${overflowCount} more error\\(s\\) not shown\\.`)),
    ).toBeInTheDocument();
  });

  it('training-maxes: edited weight in REVIEW is reflected in the commit payload', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: { destination: 'training-maxes', created: 2, updated: 1, skipped: 0, batchId: 'batch-1' },
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);

    // Edit the squat weight from '300' to '325' in REVIEW.
    const weightInput = screen.getByLabelText('Weight for squat');
    await user.clear(weightInput);
    await user.type(weightInput, '325');

    await nextToPreview(user); // Review → Preview
    await user.click(screen.getByRole('button', { name: 'Commit import' }));
    await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

    const [, commitFile] = mockCommit.mock.calls[0] as [string, File, string];
    const text = await readFileText(commitFile);
    expect(text).toContain('squat');
    expect(text).toContain('325');
    expect(text).not.toContain(',300');
  });

  it('training-maxes: a decimal weight in REVIEW is not rounded in the commit payload', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: { destination: 'training-maxes', created: 2, updated: 1, skipped: 0, batchId: 'batch-1' },
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);

    // Edit the squat weight to a value with 2.5/1.25-increment decimal precision.
    const weightInput = screen.getByLabelText('Weight for squat');
    await user.clear(weightInput);
    await user.type(weightInput, '316.25');

    await nextToPreview(user); // Review → Preview
    await user.click(screen.getByRole('button', { name: 'Commit import' }));
    await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

    const [, commitFile] = mockCommit.mock.calls[0] as [string, File, string];
    const text = await readFileText(commitFile);
    expect(text).toContain('316.25');
    expect(text).not.toContain(',316\n');
  });

  it('training-maxes: removed row in REVIEW is excluded from the commit payload', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: { destination: 'training-maxes', created: 1, updated: 0, skipped: 0, batchId: 'batch-1' },
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);

    // Remove the pin press row in REVIEW.
    await user.click(screen.getByRole('button', { name: 'Remove pin press' }));
    // pin press row should no longer be visible; squat should remain.
    expect(screen.queryByLabelText('Weight for pin press')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Weight for squat')).toBeInTheDocument();

    await nextToPreview(user); // Review → Preview
    await user.click(screen.getByRole('button', { name: 'Commit import' }));
    await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

    const [, commitFile] = mockCommit.mock.calls[0] as [string, File, string];
    const text = await readFileText(commitFile);
    expect(text).toContain('squat');
    expect(text).not.toContain('pin press');
  });

  // #1512: a max the file spells its own way could only be kept under that spelling or removed.
  describe('training-maxes: mapping a lift the app does not know', () => {
    const UNKNOWN_MAX: ImportDelta = {
      key: 'Incl. Bench P.',
      label: 'Incl. Bench P.',
      kind: 'create',
      after: '132.5',
      date: '2026-01-05',
    };
    const previewOf = (deltas: ImportDelta[]): ImportPreviewResponse => ({
      ...TM_PREVIEW,
      preview: { creates: deltas.length, updates: 0, skips: 0, unresolved: 0, deltas },
    });
    const MAPPING_PREVIEW = previewOf([
      UNKNOWN_MAX,
      { key: 'Incline Bench Press', label: 'Incline Bench Press', kind: 'create', after: '140', date: '2026-01-05' },
    ]);
    const MAPPING_FILE = () =>
      new File(['Date Updated,Lift,Weight\n1/5/2026,Incl. Bench P.,132.5'], 'tm.csv', { type: 'text/csv' });

    it('commits the row under the catalog lift it was mapped to', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([UNKNOWN_MAX]));
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 1, updated: 0, skipped: 0, batchId: 'batch-map' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      await user.clear(screen.getByLabelText('Lift for Incl. Bench P.'));
      await user.paste('Incline Bench Press');
      expect(screen.queryByText('No lift matches')).not.toBeInTheDocument();

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      const [, commitFile] = mockCommit.mock.calls[0] as [string, File, string];
      const [header, ...rows] = (await readFileText(commitFile)).split('\n');
      expect(header).toBe('Date Updated,Lift,Weight');
      // The name the file would have used had it spelled the lift the catalog's way, which
      // the server's import slot map stores as incline-bench-press's lift.
      expect(rows).toEqual(['2026-01-05,"Incline Bench Press",132.5']);
      const sentLift = rows[0]?.split(',')[1]?.replace(/"/g, '') ?? '';
      expect(liftIdFor(sentLift)).toBe('incline-bench-press');
    });

    it('offers no mapping for a lift the app knows', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(MAPPING_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      expect(screen.getByLabelText('Lift for Incl. Bench P.')).toBeInTheDocument();
      expect(screen.queryByLabelText('Lift for Incline Bench Press')).not.toBeInTheDocument();
    });

    it('holds Next while the mapping names no lift, and keeps the file name once it is cleared', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(MAPPING_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 2, updated: 0, skipped: 0, batchId: 'batch-map' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      const input = screen.getByLabelText('Lift for Incl. Bench P.');
      await user.clear(input);
      await user.paste('Incline Bench Prss');
      expect(screen.getByText('No lift matches')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

      await user.clear(input);
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      const [, commitFile] = mockCommit.mock.calls[0] as [string, File, string];
      expect(await readFileText(commitFile)).toContain('"Incl. Bench P.",132.5');
    });

    it('describes why a mapping is held on the input itself', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(MAPPING_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      const input = screen.getByLabelText('Lift for Incl. Bench P.');
      await user.clear(input);
      await user.paste('Incline Bench Prss');
      expect(input).toHaveAccessibleDescription('No lift matches');
    });

    // A file listing both spellings would commit two rows for one lift, and the server keeps one.
    it('holds a mapping onto a lift another row sets until one of them is removed', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(MAPPING_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 1, updated: 0, skipped: 0, batchId: 'batch-map' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      const input = screen.getByLabelText('Lift for Incl. Bench P.');
      await user.clear(input);
      await user.paste('incline-bench-press');
      expect(input).toHaveAccessibleDescription(/Incline Bench Press is also in this file/);
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: 'Remove Incline Bench Press' }));
      expect(input).not.toHaveAccessibleDescription(/also in this file/);
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      const [, commitFile] = mockCommit.mock.calls[0] as [string, File, string];
      const [, ...rows] = (await readFileText(commitFile)).split('\n');
      expect(rows).toEqual(['2026-01-05,"incline-bench-press",132.5']);
    });

    it('does not hold a mapped row whose weight is cleared, since it is not sent', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(MAPPING_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      const input = screen.getByLabelText('Lift for Incl. Bench P.');
      await user.clear(input);
      await user.paste('Incline Bench Press');
      await user.clear(screen.getByLabelText('Weight for Incl. Bench P.'));
      expect(input).not.toHaveAccessibleDescription(/also in this file/);
      expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    });

    it('holds a mapping onto a lift the file leaves unchanged', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        previewOf([
          UNKNOWN_MAX,
          { key: 'Incline Bench Press', label: 'Incline Bench Press', kind: 'skip', before: '140', after: '140' },
        ]),
      );

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      const input = screen.getByLabelText('Lift for Incl. Bench P.');
      await user.clear(input);
      await user.paste('Incline Bench Press');
      expect(input).toHaveAccessibleDescription(/Incline Bench Press is also in this file/);
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    });

    // #1573: the catalog lift a sheet's abbreviation most likely means is filled in for the
    // lifter to check, and commits as that lift with nothing typed.
    it('pre-fills a suggested catalog lift and commits the row under it', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([UNKNOWN_MAX]));
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 1, updated: 0, skipped: 0, batchId: 'batch-suggest' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      expect(screen.getByLabelText('Lift for Incl. Bench P.')).toHaveValue('Incline Bench Press');
      expect(screen.getByLabelText('Lift for Incl. Bench P.')).toHaveAccessibleDescription('Suggested');

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, commitFile] = mockCommit.mock.calls[0] as [string, File, string];
      const [, ...rows] = (await readFileText(commitFile)).split('\n');
      expect(rows).toEqual(['2026-01-05,"Incline Bench Press",132.5']);
    });

    // A column remap previews the file again and clears Review. Review fills in the list and the
    // suggested lift itself, so only the lifter's own edits are reported as cleared (#1614).
    describe('a column remap after Review', () => {
      const remap = async (user: ReturnType<typeof userEvent.setup>, lift: string, weight: string) => {
        const calls = mockPreview.mock.calls.length;
        await user.click(screen.getByRole('button', { name: 'Back' })); // Review → Map
        await user.selectOptions(screen.getByLabelText('Map column Lift'), lift);
        await user.selectOptions(screen.getByLabelText('Map column Weight'), weight);
        await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
        await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(calls + 1));
        await waitFor(() => expect(screen.getByLabelText('Lift for Incl. Bench P.')).toHaveValue('Incline Bench Press'));
      };

      it('says nothing was cleared when the lifter changed nothing', async () => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue(previewOf([UNKNOWN_MAX]));

        render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
        await navigateToReview(user, MAPPING_FILE());
        await screen.findByLabelText('Lift for Incl. Bench P.');
        await remap(user, 'weight', 'lift');

        expect(screen.queryByText(/were cleared/)).not.toBeInTheDocument();
      });

      it.each([
        [
          'a weight',
          async (user: ReturnType<typeof userEvent.setup>) => {
            const weight = screen.getByLabelText('Weight for Incl. Bench P.');
            await user.clear(weight);
            await user.type(weight, '135');
          },
        ],
        [
          'a lift',
          async (user: ReturnType<typeof userEvent.setup>) => {
            const box = screen.getByLabelText('Lift for Incl. Bench P.');
            await user.clear(box);
            await user.click(box);
            await user.paste('Bench Press');
          },
        ],
      ])('says the edits were cleared after the lifter changed %s', async (_case, edit) => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue(previewOf([UNKNOWN_MAX]));

        render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
        await navigateToReview(user, MAPPING_FILE());
        await screen.findByLabelText('Lift for Incl. Bench P.');
        await edit(user);
        await remap(user, 'weight', 'lift');

        expect(screen.getByText(/were cleared/)).toBeInTheDocument();
      });
    });

    // A max keeps one row per lift, so a suggestion onto a lift the file already has would hold
    // Next on a file that commits as it stands (#1582 review). Two names sharing one is the same.
    it.each([
      ['another row already sets', MAPPING_PREVIEW],
      [
        'another unknown name shares',
        previewOf([
          UNKNOWN_MAX,
          { key: 'Incl Bench', label: 'Incl Bench', kind: 'create', after: '140', date: '2026-01-05' },
        ]),
      ],
    ])('leaves the box empty when the suggestion is a lift %s', async (_case, preview) => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(preview);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      expect(screen.getByLabelText('Lift for Incl. Bench P.')).toHaveValue('');
      expect(screen.queryByText('Suggested')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    });

    it('keeps the file name when the lifter clears the suggestion', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([UNKNOWN_MAX]));
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 1, updated: 0, skipped: 0, batchId: 'batch-suggest' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());
      await user.clear(screen.getByLabelText('Lift for Incl. Bench P.'));
      expect(screen.queryByText('Suggested')).not.toBeInTheDocument();

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, commitFile] = mockCommit.mock.calls[0] as [string, File, string];
      expect(await readFileText(commitFile)).toContain('"Incl. Bench P.",132.5');
    });

    it('keeps a cleared suggestion cleared when the lifter returns to Review', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([UNKNOWN_MAX]));

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());
      await user.clear(screen.getByLabelText('Lift for Incl. Bench P.'));
      await user.click(screen.getByRole('button', { name: 'Back' })); // Review → Map
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review

      expect(screen.getByLabelText('Lift for Incl. Bench P.')).toHaveValue('');
    });

    // #1574: the commit saves the spelling as an alias, so the next import maps it by itself.
    it('remembers the mapped spelling for future imports unless the lifter unticks it', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([UNKNOWN_MAX]));
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 1, updated: 0, skipped: 0, batchId: 'batch-remember' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());

      const spelling = UNKNOWN_MAX.key;
      const remember = screen.getByRole('checkbox', { name: `Remember "${spelling}" for future imports` });
      expect(remember).toBeChecked();
      expect(screen.getByLabelText(`Lift for ${spelling}`)).toHaveValue('Incline Bench Press');
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      expect(mockCommit.mock.calls[0]?.[3]?.rememberLifts).toEqual({ [spelling]: 'Incline Bench Press' });
    });

    it('sends no alias when the lifter unticks Remember', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([UNKNOWN_MAX]));
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 1, updated: 0, skipped: 0, batchId: 'batch-remember' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());
      await user.click(screen.getByRole('checkbox', { name: `Remember "${UNKNOWN_MAX.key}" for future imports` }));

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      expect(mockCommit.mock.calls[0]?.[3]?.rememberLifts).toBeUndefined();
    });

    it('offers no Remember for a spelling left unmapped', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([UNKNOWN_MAX]));

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToReview(user, MAPPING_FILE());
      await user.clear(screen.getByLabelText(`Lift for ${UNKNOWN_MAX.key}`));

      expect(screen.queryByRole('checkbox', { name: /Remember/ })).not.toBeInTheDocument();
    });
  });

  // #1573: an ambiguous lift-history row is filled in with the catalog lift its text most likely
  // means, so a sheet abbreviation commits as that lift unless the lifter changes it.
  describe('lift records: suggesting a catalog lift for an unknown name', () => {
    const ambiguousRow = (rowIndex: number, originalLift: string): ImportDelta => ({
      key: `__ambiguous_${rowIndex}`,
      label: `Row ${rowIndex}: ${originalLift}`,
      kind: 'create',
      status: 'ambiguous',
      rowIndex,
      originalLift,
    });
    const previewOf = (deltas: ImportDelta[]): ImportPreviewResponse => ({
      ...AMBIGUOUS_LIFT_PREVIEW,
      preview: { creates: 0, updates: 0, skips: 0, unresolved: deltas.length, deltas },
    });

    it('pre-fills each row and sends the suggestion as its override', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([ambiguousRow(1, 'DB Row'), ambiguousRow(2, 'DB Row')]));
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 2, updated: 0, skipped: 0, batchId: 'batch-suggest' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      expect(screen.getByLabelText('Lift name for row 1')).toHaveValue('Dumbbell Row');
      expect(screen.getByLabelText('Lift name for row 2')).toHaveValue('Dumbbell Row');
      expect(screen.getByLabelText('Lift name for row 1')).toHaveAccessibleDescription('Suggested for "DB Row"');
      expect(screen.getAllByText('Suggested for "DB Row"')).toHaveLength(2);

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      expect(mockCommit.mock.calls[0]?.[3]?.liftOverrides).toEqual({ 1: 'Dumbbell Row', 2: 'Dumbbell Row' });
    });

    it('does not apply a suggestion the lifter clears', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([ambiguousRow(1, 'DB Row')]));

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await user.clear(screen.getByLabelText('Lift name for row 1'));

      expect(screen.queryByText('Suggested for "DB Row"')).not.toBeInTheDocument();
      expect(screen.getByText(/1 row needs a lift/)).toBeInTheDocument();
    });

    // A column remap previews the file again and clears Review. The notice is for the lifter's own
    // choices, not the suggestions Review filled in itself (#1614).
    describe('a column remap after Review', () => {
      const remap = async (user: ReturnType<typeof userEvent.setup>, weight: string, reps: string) => {
        const calls = mockPreview.mock.calls.length;
        await user.click(screen.getByRole('button', { name: 'Back' })); // Review → Map
        await user.selectOptions(screen.getByLabelText('Map column Weight'), weight);
        await user.selectOptions(screen.getByLabelText('Map column Reps'), reps);
        await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
        await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(calls + 1));
        await waitFor(() => expect(screen.getByLabelText('Lift name for row 1')).toHaveValue('Dumbbell Row'));
      };

      it('says nothing was cleared when the lifter left the suggestions alone', async () => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue(previewOf([ambiguousRow(1, 'DB Row'), ambiguousRow(2, 'DB Row')]));

        render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
        await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
        await remap(user, 'reps', 'weight');

        expect(screen.queryByText(/were cleared/)).not.toBeInTheDocument();
      });

      it.each([
        [
          'picked a lift',
          async (user: ReturnType<typeof userEvent.setup>) => {
            const box = screen.getByLabelText('Lift name for row 1');
            await user.clear(box);
            await user.click(box);
            await user.paste('Barbell Row');
          },
        ],
        [
          'excluded a row',
          async (user: ReturnType<typeof userEvent.setup>) => {
            await user.click(screen.getByRole('button', { name: 'Exclude Row 2: DB Row' }));
          },
        ],
      ])('says the edits were cleared when the lifter %s', async (_case, edit) => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue(previewOf([ambiguousRow(1, 'DB Row'), ambiguousRow(2, 'DB Row')]));

        render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
        await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
        await edit(user);
        await remap(user, 'reps', 'weight');

        expect(screen.getByText(/were cleared/)).toBeInTheDocument();
      });
    });

    it('leaves a name with no close catalog lift blank', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([ambiguousRow(1, 'Sauna')]));

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      expect(screen.getByLabelText('Lift name for row 1')).toHaveValue('Sauna');
      expect(screen.queryByText(/^Suggested/)).not.toBeInTheDocument();
      expect(screen.queryByRole('checkbox', { name: /Remember/ })).not.toBeInTheDocument();
    });

    // #1574: one Remember per spelling, however many rows use it.
    it('remembers a mapped spelling once, and not after the lifter unticks it', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([ambiguousRow(1, 'DB Row'), ambiguousRow(2, 'DB Row')]));
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 2, updated: 0, skipped: 0, batchId: 'batch-remember' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const remember = screen.getAllByRole('checkbox', { name: 'Remember "DB Row" for future imports' });
      expect(remember).toHaveLength(1);
      expect(remember[0]).toBeChecked();

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      expect(mockCommit.mock.calls[0]?.[3]?.rememberLifts).toEqual({ 'DB Row': 'Dumbbell Row' });
      // Only the commit carries it: the dry run's options also key the Assign draft (#1590 review).
      expect(mockDryRun.mock.calls[0]?.[3]).not.toHaveProperty('rememberLifts');
    });

    it('sends no alias for an unticked spelling', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(previewOf([ambiguousRow(1, 'DB Row')]));
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0, batchId: 'batch-remember' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getByRole('checkbox', { name: 'Remember "DB Row" for future imports' }));

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      expect(mockCommit.mock.calls[0]?.[3]?.rememberLifts).toBeUndefined();
    });
  });

  it('training-maxes: Back from PREVIEW preserves REVIEW weight edits', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: { destination: 'training-maxes', created: 2, updated: 1, skipped: 0, batchId: 'batch-1' },
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);

    // Edit squat weight in REVIEW.
    const weightInput = screen.getByLabelText('Weight for squat');
    await user.clear(weightInput);
    await user.type(weightInput, '350');

    await nextToPreview(user); // Review → Preview
    // Navigate back to REVIEW — edits must survive.
    await user.click(screen.getByRole('button', { name: 'Back' }));

    // The weight should still be '350', not reset to the original '300'.
    expect(screen.getByLabelText('Weight for squat')).toHaveValue(350);
  });

  // #911 review, tenth pass: a failed commit's error list previously survived a
  // Back → fix the named rows → Next round trip unchanged, contradicting the
  // very errors it named. Distinct from the round-8/9 truncation tests (which
  // only ever commit once) — this specifically exercises the two-attempt path.
  it('training-maxes: a stale "Commit failed" list does not survive Back → Next', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValueOnce({
      ok: false,
      ...importErrorList([{ row: 1, code: 'unexpected-error', message: 'First attempt failed' }]),
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);
    await nextToPreview(user); // Review → Preview
    await user.click(screen.getByRole('button', { name: 'Commit import' }));

    await waitFor(() => expect(screen.getByText('Commit failed:')).toBeInTheDocument());
    expect(screen.getByText(/First attempt failed/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back' })); // Preview → Review
    await nextToPreview(user); // Review → Preview

    // Positive anchor first — without it, the two negatives below would also
    // pass if the second "Next" silently failed to leave REVIEW at all
    // (#911 review, eleventh pass).
    expect(screen.getByText('Preview changes')).toBeInTheDocument();
    expect(screen.queryByText('Commit failed:')).not.toBeInTheDocument();
    expect(screen.queryByText(/First attempt failed/)).not.toBeInTheDocument();
  });

  it('training-maxes: Next is disabled in REVIEW when all rows are removed', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);

    // Remove both rows.
    await user.click(screen.getByRole('button', { name: 'Remove squat' }));
    await user.click(screen.getByRole('button', { name: 'Remove pin press' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    });
  });

  it('shows a manual destination picker when classification is low-confidence', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue({
      classification: { type: null, confidence: 0.4, bucket: 'low', reasons: [], alternatives: [] },
      destination: null,
      columnMappings: null,
      preview: null,
      ...importErrorList([]),
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    const file = new File(['Foo,Bar\n1,2'], 'mystery.csv', { type: 'text/csv' });
    await user.upload(screen.getByLabelText('CSV file'), file);
    await user.click(screen.getByRole('button', { name: 'Analyze' }));

    await waitFor(() =>
      expect(screen.getByText(/couldn.t confidently tell/i)).toBeInTheDocument(),
    );
    // All four destinations are offered as manual picks.
    expect(screen.getByRole('button', { name: /Lift History/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Program/ })).toBeInTheDocument();
  });

  it('lift-records: DONE step lists per-row skip detail from skippedDetail (#891)', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(LIFT_RECORDS_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: {
        destination: 'lift-records',
        created: 0,
        updated: 0,
        skipped: 1,
        skippedDetail: [
          {
            row: 1,
            naturalKey: '1:1:20260101:c29d9b22-e933-4b91-8bfe-4411ac1a04e8:1',
            label: 'Zottman Curl · macrocycle 1 workout 1 set 1 (Jan 1, 2026)',
          },
        ],
        batchId: 'batch-lr-1',
      },
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(
      ['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n5-3-1,1,1,2026-01-01,Bench P.,1,180,5'],
      'lifts.csv',
      { type: 'text/csv' },
    );
    await commitLiftRecordsImport(user, file);

    expect(screen.getByText('0 created, 0 updated, 1 skipped.', { exact: false })).toBeInTheDocument();

    // Skipped-rows detail is behind a <details> disclosure — open it, then read the row.
    await user.click(screen.getByText('Skipped rows'));
    const skippedRow = screen.getByText(/^Row 1:/);
    expect(skippedRow).toHaveTextContent(
      'Row 1: Zottman Curl · macrocycle 1 workout 1 set 1 (Jan 1, 2026)',
    );
    // #1964: why they were skipped, and where the records are.
    expect(screen.getByText('The skipped rows are already in your logbook, so they were left as they are.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See them in History' })).toHaveAttribute('href', '/history?program=prog-1');
    // #1158: the natural key holds a custom lift's id, which a person never sees.
    expect(skippedRow).not.toHaveTextContent('c29d9b22');
  });

  // #911 review, ninth pass: skippedDetail had the identical unbounded-render
  // risk as the error lists (up to MAX_IMPORT_ROWS entries), fixed alongside
  // them but previously covered only by the single-item test above — this
  // adds coverage for the cap itself.
  it('lift-records: DONE step caps the skippedDetail list and shows a "more" indicator', async () => {
    const overflowCount = 5;
    const totalSkipped = IMPORT_LIST_LIMIT + overflowCount;
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(LIFT_RECORDS_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: {
        destination: 'lift-records',
        created: 0,
        updated: 0,
        skipped: totalSkipped,
        // As the server sends it since #928: the first rows, and how many there were.
        skippedDetail: Array.from({ length: IMPORT_LIST_LIMIT }, (_, i) => ({
          row: i + 1,
          naturalKey: `1:1:20260101:bench-press:${i + 1}`,
          label: `bench-press · set ${i + 1}`,
        })),
        skippedDetailTotal: totalSkipped,
        batchId: 'batch-lr-2',
      },
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);

    const file = new File(
      ['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n5-3-1,1,1,2026-01-01,Bench P.,1,180,5'],
      'lifts.csv',
      { type: 'text/csv' },
    );
    await commitLiftRecordsImport(user, file);
    await user.click(screen.getByText('Skipped rows'));

    expect(skippedRows()).toHaveLength(IMPORT_LIST_LIMIT);
    expect(screen.queryByText(new RegExp(`Row ${totalSkipped}:`))).not.toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`…and ${overflowCount} more skipped row\\(s\\) not shown\\.`)),
    ).toBeInTheDocument();
  });

  // #911 review, tenth pass: mirrors the error list's own "no indicator when
  // not capped" guard — without this, a `>` accidentally flipped to `>=`
  // would render "…and 0 more skipped row(s) not shown." with the rest of
  // the suite still green.
  it('lift-records: DONE step does not show a "more skipped rows" indicator when not capped', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(LIFT_RECORDS_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: {
        destination: 'lift-records',
        created: 0,
        updated: 0,
        skipped: 2,
        skippedDetail: [
          { row: 1, naturalKey: '1:1:20260101:bench-press:1', label: 'bench-press · set 1' },
          { row: 2, naturalKey: '1:1:20260101:bench-press:2', label: 'bench-press · set 2' },
        ],
        batchId: 'batch-lr-3',
      },
    });

    const file = new File(
      ['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n5-3-1,1,1,2026-01-01,Bench P.,1,180,5'],
      'lifts.csv',
      { type: 'text/csv' },
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await commitLiftRecordsImport(user, file);
    await user.click(screen.getByText('Skipped rows'));

    expect(skippedRows()).toHaveLength(2);
    expect(screen.queryByText(/more skipped row\(s\) not shown/)).not.toBeInTheDocument();
  });

  // #1273: the import result offers a max for the lifts it brought in that have none.
  describe('lifts without a training max (#1273)', () => {
    const DAY = `${new Date().getFullYear()}-11-03`;
    // `lift` as sets store it (an id, or a custom lift's UUID); `name` is shown (#1290).
    const RDL = {
      lift: 'romanian-deadlift',
      name: 'Romanian Deadlift',
      liftId: 'romanian-deadlift',
      lastLoggedDate: DAY,
      setCount: 3,
      estimate: { weight: 205, unit: 'lbs' as const, from: { date: DAY, weight: 200, reps: 8 } },
      dismissed: false,
    };
    const CURL_ID = '0b6f3c1e-7d2a-4c55-9a8e-1f2d3c4b5a69';
    const CURL = { ...RDL, lift: CURL_ID, name: 'Cable Curl', liftId: CURL_ID, estimate: null, dismissed: true };
    // The block's own element, so a test can tell "no block" from a heading-less empty box.
    const block = () => document.querySelector('.block');
    const RDL_CSV = new File(
      ['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n5-3-1,1,1,2026-01-01,Romanian Deadlift,1,200,8'],
      'lifts.csv',
      { type: 'text/csv' },
    );
    const HEADING = { name: 'Lifts without a training max' };

    async function commitWithLifts(lifts: string[] | undefined) {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(LIFT_RECORDS_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 3, updated: 0, skipped: 0, batchId: 'batch-mm', lifts },
      });
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} unit="kg" />);
      await commitLiftRecordsImport(user, RDL_CSV);
      return user;
    }

    it('lists each imported lift with no max, with its estimate, leaving out dismissed ones', async () => {
      mockFetchMissing.mockResolvedValue([RDL, CURL]);
      await commitWithLifts(['romanian-deadlift', CURL_ID, 'bench-press']);

      // An h2: the result step's only heading above it is the page's h1.
      expect(await screen.findByRole('heading', { ...HEADING, level: 2 })).toBeInTheDocument();
      expect(mockFetchMissing).toHaveBeenCalledWith('prog-1', ['romanian-deadlift', CURL_ID, 'bench-press']);
      const input = screen.getByRole('spinbutton', { name: 'Romanian Deadlift training max' });
      expect(input).toHaveValue(205);
      expect(input).toHaveAccessibleDescription('Estimated from 200 lbs × 8 on 3 Nov');
      // The preferred unit reaches the row as a conversion hint.
      expect(input.parentElement).toHaveTextContent('≈ 92.99 kg');
      expect(screen.queryByText('Cable Curl')).not.toBeInTheDocument();
    });

    it('shows no block when every imported lift has a max', async () => {
      await commitWithLifts(['bench-press']);

      await waitFor(() => expect(mockFetchMissing).toHaveBeenCalled());
      expect(screen.queryByRole('heading', HEADING)).not.toBeInTheDocument();
      expect(block()).toBeNull();
    });

    it.each([[[]], [undefined]])('shows no block, and asks nothing, when the commit lists lifts %p', async (lifts) => {
      await commitWithLifts(lifts);

      expect(mockFetchMissing).not.toHaveBeenCalled();
      expect(block()).toBeNull();
    });

    it('omits the block and logs when the read fails', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const failure = new Error('network down');
      mockFetchMissing.mockRejectedValue(failure);
      await commitWithLifts(['romanian-deadlift']);

      await waitFor(() =>
        expect(errorSpy).toHaveBeenCalledWith('[client-mutation] fetchMissingTrainingMaxes failed', failure, {
          program: 'prog-1',
          source: 'import',
        }),
      );
      expect(screen.queryByRole('heading', HEADING)).not.toBeInTheDocument();
      expect(block()).toBeNull();
      expect(screen.getByText('Import complete')).toBeInTheDocument();
    });

    it('removes a row once answered and says so', async () => {
      mockFetchMissing.mockResolvedValue([RDL, { ...RDL, lift: 'hammer-curl', name: 'Hammer Curl', liftId: 'hammer-curl' }]);
      mockUpdateMaxes.mockResolvedValue([]);
      mockDismiss.mockResolvedValue(undefined);
      const user = await commitWithLifts(['romanian-deadlift', 'hammer-curl']);
      await screen.findByRole('heading', HEADING);

      const [first, second] = screen.getAllByRole('button', { name: 'Set up' });
      if (!first || !second) throw new Error('expected a Set up button per lift');
      await user.click(first);
      expect(await screen.findByRole('status')).toHaveTextContent('Training max set up for Romanian Deadlift.');
      await waitFor(() => expect(screen.getByRole('status')).toHaveFocus());
      expect(mockUpdateMaxes).toHaveBeenCalledWith('prog-1', {
        maxes: [{ lift: 'romanian-deadlift', weight: 205, unit: 'lbs' }],
      });

      await user.click(screen.getByRole('button', { name: "Don't ask again" }));
      expect(await screen.findByRole('status')).toHaveTextContent("Hammer Curl won't be asked about again.");
      expect(mockDismiss).toHaveBeenCalledWith('prog-1', 'hammer-curl');
      expect(screen.queryByRole('heading', HEADING)).not.toBeInTheDocument();
      expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    });

    it('drops the block once the import is undone', async () => {
      mockFetchMissing.mockResolvedValue([RDL]);
      mockUndo.mockResolvedValue({ batchId: 'batch-mm', restored: 3, removed: 0, skipped: 0, flagged: [] });
      const user = await commitWithLifts(['romanian-deadlift']);
      await screen.findByRole('heading', HEADING);

      await user.click(screen.getByRole('button', { name: 'Undo this import' }));
      await waitFor(() => expect(screen.queryByRole('heading', HEADING)).not.toBeInTheDocument());
      expect(screen.getByText(/Undo complete: 3 restored/)).toBeInTheDocument();
    });
  });

  // #1114: a row the commit would reject is neither a create nor committable.
  describe('Select all shown rows on Review (#2309)', () => {
    const preview: ImportPreviewResponse = {
      ...AMBIGUOUS_LIFT_PREVIEW,
      preview: {
        creates: 2,
        updates: 0,
        skips: 1,
        unresolved: 0,
        deltas: [
          { key: 'k1', label: 'Bench Press set 1', kind: 'create' },
          { key: 'k2', label: 'Squat set 1', kind: 'create' },
          { key: 'k3', label: 'Deadlift set 1', kind: 'skip' },
        ],
      },
    };
    const header = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select all shown rows' });
    const row = (label: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Select ${label}` });
    const status = () => screen.getByTestId('review-selection-status');

    async function toReview() {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(preview);
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      return user;
    }

    it('ticks every shown row, says how many, and a second click clears them', async () => {
      const user = await toReview();
      expect(header().checked).toBe(false);
      await user.click(header());
      for (const label of ['Bench Press set 1', 'Squat set 1', 'Deadlift set 1']) expect(row(label)).toBeChecked();
      expect(header().checked).toBe(true);
      expect(status()).toHaveTextContent('3 selected');
      expect(screen.getByRole('button', { name: 'Exclude selected' }).parentElement).toHaveTextContent('3 selected');

      await user.click(header());
      expect(row('Squat set 1')).not.toBeChecked();
      expect(status()).toHaveTextContent('Selection cleared');
    });

    it('is mixed with some rows ticked, and a click then ticks them all', async () => {
      const user = await toReview();
      await user.click(row('Squat set 1'));
      expect(header().indeterminate).toBe(true);
      await user.click(header());
      expect(header().indeterminate).toBe(false);
      expect(row('Bench Press set 1')).toBeChecked();
    });

    it('says a repeated count again: the message is replaced, not left as it was', async () => {
      const user = await toReview();
      await user.click(header());
      const first = within(status()).getByText('3 selected');
      await user.click(row('Squat set 1'));
      await user.click(header());
      expect(within(status()).getByText('3 selected')).not.toBe(first);
    });

    it('ticks only the rows the filter shows', async () => {
      const user = await toReview();
      await user.click(screen.getByRole('button', { name: 'Skips' }));
      await user.click(header());
      expect(status()).toHaveTextContent('1 selected');
      await user.click(screen.getByRole('button', { name: 'All' }));
      expect(row('Deadlift set 1')).toBeChecked();
      expect(row('Bench Press set 1')).not.toBeChecked();
    });

    it('unticks rows a filter hides, so Exclude selected leaves them in', async () => {
      const user = await toReview();
      await user.click(row('Squat set 1'));
      await user.click(row('Deadlift set 1'));
      await user.click(screen.getByRole('button', { name: 'Skips' }));
      expect(row('Deadlift set 1')).toBeChecked();
      await user.click(screen.getByRole('button', { name: 'Exclude selected' }));
      expect(screen.getByTestId('review-excluded-note')).toHaveTextContent('1 row is left out');
      await user.click(screen.getByRole('button', { name: 'All' }));
      expect(row('Squat set 1')).not.toBeChecked();
      expect(screen.getByRole('button', { name: 'Exclude Squat set 1' })).toBeInTheDocument();
    });
  });

  describe('unresolved rows (#1114)', () => {
    function tileValue(label: string) {
      return screen.getByText(label).previousSibling?.textContent;
    }

    function withDeltas(deltas: ImportDelta[]): ImportPreviewResponse {
      return {
        ...AMBIGUOUS_LIFT_PREVIEW,
        preview: { creates: 0, updates: 0, skips: 0, unresolved: 0, deltas },
      };
    }

    it('counts unresolved rows apart from creates and sends no commit', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await nextToPreview(user); // Review → Preview

      expect(tileValue('Create')).toBe('0');
      expect(tileValue('Unresolved')).toBe('2');
      const commit = screen.getByRole('button', { name: 'Commit import' });
      expect(commit).toBeDisabled();
      await user.click(commit);
      expect(mockCommit).not.toHaveBeenCalled();
    });

    it('says on Review how many rows need a lift, and filters to them', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        withDeltas([
          { key: 'k1', label: 'Bench Press set 1', kind: 'skip' },
          {
            key: '__ambiguous_2',
            label: 'Mystery Lift set 1',
            kind: 'create',
            status: 'ambiguous',
            rowIndex: 2,
            originalLift: 'Mystery Lift',
          },
        ]),
      );

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      expect(screen.getByText(/1 row needs a lift/)).toBeInTheDocument();
      expect(screen.getByText('Bench Press set 1')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show rows that need a lift' }));
      expect(screen.queryByText('Bench Press set 1')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Lift name for row 2')).toBeInTheDocument();
    });

    it('keeps a typed name that matches no lift unresolved', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.clear(screen.getByLabelText('Lift name for row 1'));
      await user.type(screen.getByLabelText('Lift name for row 1'), 'Still Not A Lift');
      await nextToPreview(user); // Review → Preview

      expect(tileValue('Unresolved')).toBe('2');
      expect(screen.getByRole('button', { name: 'Commit import' })).toBeDisabled();
    });

    it('counts a row remapped to a known lift as a create, leaving only the rest unresolved', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockDryRun.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0 },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.clear(screen.getByLabelText('Lift name for row 1'));
      await user.type(screen.getByLabelText('Lift name for row 1'), 'Squat');
      await nextToPreview(user); // Review → Preview

      expect(tileValue('Create')).toBe('1');
      expect(tileValue('Unresolved')).toBe('1');
      expect(screen.getByRole('button', { name: 'Commit import' })).toBeDisabled();
      // The dry run counts the remapped row and leaves the unresolved one out, since
      // it would fail validation.
      expect(mockDryRun.mock.calls[0]?.[3]).toMatchObject({
        liftOverrides: { 1: expect.any(String) },
        excludeKeys: ['__row_2'],
      });
    });

    it('commits once every unresolved row is excluded', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 0, updated: 0, skipped: 0, batchId: 'batch-none' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.click(screen.getByRole('button', { name: 'Exclude Row 1: Drag Curls' }));
      await user.click(screen.getByRole('button', { name: 'Exclude Row 2: Drag Curls' }));
      expect(screen.queryByText(/needs? a lift/)).not.toBeInTheDocument();
      await nextToPreview(user); // Review → Preview

      expect(tileValue('Create')).toBe('0');
      expect(screen.queryByText('Unresolved')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, , , opts] = mockCommit.mock.calls[0] as [string, File, string, { excludeKeys?: string[] }];
      expect(opts.excludeKeys).toEqual(['__row_1', '__row_2']);
      // #1964: Done says the excluded rows were left out.
      await waitFor(() => expect(screen.getByText(/The 2 rows you excluded were left out\./)).toBeInTheDocument());
    });

    // The server's slot-map lookup is exact-case, so an untouched 'squat' only
    // commits if the wizard sends the name it already treats as known.
    it('sends the known name for an untouched row that differs from it only by case', async () => {
      const user = userEvent.setup();
      mockDryRun.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0 },
      });
      mockPreview.mockResolvedValue(
        withDeltas([
          {
            key: '__ambiguous_1',
            label: 'squat set 1',
            kind: 'create',
            status: 'ambiguous',
            rowIndex: 1,
            originalLift: 'squat',
          },
        ]),
      );
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0, batchId: 'batch-case' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await nextToPreview(user); // Review → Preview

      expect(tileValue('Create')).toBe('1');
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, , , opts] = mockCommit.mock.calls[0] as [
        string,
        File,
        string,
        { liftOverrides?: Record<number, string> },
      ];
      expect(opts.liftOverrides).toEqual({ 1: 'Squat' });
    });

    it('blocks on an incomplete row until it is excluded', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        withDeltas([
          { key: '__incomplete_1', label: 'Row 1 (incomplete)', kind: 'create', status: 'incomplete', rowIndex: 1 },
        ]),
      );
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 0, updated: 0, skipped: 0, batchId: 'batch-inc' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      expect(screen.getByText(/1 row can't be imported as it stands/)).toBeInTheDocument();
      await nextToPreview(user); // Review → Preview
      expect(tileValue('Unresolved')).toBe('1');
      expect(screen.getByRole('button', { name: 'Commit import' })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(screen.getByRole('button', { name: 'Exclude Row 1 (incomplete)' }));
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
    });

    // #1402: an incomplete row has no value to show, so its cell was blank and the only hint was
    // the word "incomplete" — the same for a 1969 date as for a missing weight.
    it("shows an incomplete row's reason in place of its missing value", async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        withDeltas([
          {
            key: '__incomplete_1',
            label: 'Row 1 (incomplete)',
            kind: 'create',
            status: 'incomplete',
            rowIndex: 1,
            message: 'Date 1969-12-31 must be after 1970-01-01 and no later than 2026-11-22',
          },
        ]),
      );

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      expect(
        screen.getByText('Date 1969-12-31 must be after 1970-01-01 and no later than 2026-11-22'),
      ).toBeInTheDocument();
    });

    // #1514: a skipped complex says why in place of "unchanged", and a row that has a value and a
    // note, such as a program row naming a complex the account lacks, shows both.
    it("shows a skipped row's reason, and a note under a row's value", async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        withDeltas([
          { key: 'bear', label: 'Bear', kind: 'skip', before: 'Squat × 1', after: 'Squat × 2', message: 'You already have a complex named "Bear"' },
          { key: 'flow', label: 'Flow', kind: 'skip', before: 'Squat × 1', after: 'Squat × 1' },
          { key: 'row', label: 'Week 1 · complex:Gone (#2)', kind: 'create', after: '3×1', message: 'This account has no complex named "Gone"' },
        ]),
      );

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      expect(screen.getByText('You already have a complex named "Bear"')).toBeInTheDocument();
      expect(screen.getByText('unchanged')).toBeInTheDocument();
      expect(screen.getByText('This account has no complex named "Gone"').parentElement).toHaveTextContent('3×1');
    });

    it('excludes a complex by its whole name, even one ending in "#2"', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        classification: { type: 'complexes', confidence: 0.92, bucket: 'high', reasons: [], alternatives: [] },
        destination: 'complexes',
        columnMappings: ['Complex', 'Component', 'Lift', 'Reps'].map((h) => ({
          sourceHeader: h,
          destinationField: h.toLowerCase(),
          confidence: 1,
          required: true,
        })),
        preview: {
          creates: 2,
          updates: 0,
          skips: 0,
          unresolved: 0,
          deltas: [
            { key: 'complex #2', label: 'Complex #2', kind: 'create', after: 'Squat × 1, Deadlift × 1' },
            { key: 'bear', label: 'Bear', kind: 'create', after: 'Squat × 2, Deadlift × 2' },
          ],
        },
        ...importErrorList([]),
      });
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'complexes', created: 1, updated: 0, skipped: 1, batchId: 'batch-complexes' },
      });
      const file = new File(['Complex,Component,Lift,Reps\nComplex #2,1,Squat,1\n'], 'complexes.csv', { type: 'text/csv' });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), file);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getAllByText('Complexes').length).toBeGreaterThan(0));
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await user.click(screen.getByRole('button', { name: 'Exclude Complex #2' }));
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));

      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, , , opts] = mockCommit.mock.calls[0] as [string, File, string, { excludeKeys?: string[] }];
      expect(opts.excludeKeys).toEqual(['complex #2']);
    });

    it('excludes a custom lift by its whole name (#1531)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        classification: { type: 'custom-lifts', confidence: 1, bucket: 'high', reasons: [], alternatives: [] },
        destination: 'custom-lifts',
        columnMappings: ['Custom Lift', 'Classification'].map((h) => ({
          sourceHeader: h,
          destinationField: h === 'Custom Lift' ? 'name' : 'classification',
          confidence: 1,
          required: true,
        })),
        preview: {
          creates: 2,
          updates: 0,
          skips: 0,
          unresolved: 0,
          deltas: [
            { key: 'Press #2', label: 'Press #2', kind: 'create', after: 'accessory' },
            { key: 'Sled Push', label: 'Sled Push', kind: 'create', after: 'compound · push' },
          ],
        },
        ...importErrorList([]),
      });
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'custom-lifts', created: 1, updated: 0, skipped: 1, batchId: 'batch-custom-lifts' },
      });
      const file = new File(['Custom Lift,Classification\nPress #2,accessory\n'], 'custom-lifts.csv', { type: 'text/csv' });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), file);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getAllByText('Custom Lifts').length).toBeGreaterThan(0));
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await user.click(screen.getByRole('button', { name: 'Exclude Press #2' }));
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));

      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, , , opts] = mockCommit.mock.calls[0] as [string, File, string, { excludeKeys?: string[] }];
      expect(opts.excludeKeys).toEqual(['Press #2']);
      // #1964: no page lists custom lifts, so Done says where they appear instead of linking.
      expect(await screen.findByText(/Custom lifts have no page of their own/)).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /See them/ })).not.toBeInTheDocument();
    });

    it('takes an equipment file to Settings, leaving out an excluded item (#2287)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        classification: { type: 'equipment', confidence: 1, bucket: 'high', reasons: [], alternatives: [] },
        destination: 'equipment',
        columnMappings: ['Equipment', 'Have'].map((h) => ({
          sourceHeader: h,
          destinationField: h === 'Equipment' ? 'item' : 'have',
          confidence: 1,
          required: true,
        })),
        preview: {
          creates: 2,
          updates: 0,
          skips: 0,
          unresolved: 0,
          deltas: [
            { key: 'Dumbbells', label: 'Dumbbells', kind: 'create', after: 'Have it' },
            { key: 'Kettlebells', label: 'Kettlebells', kind: 'create', after: 'Don’t have it' },
          ],
        },
        ...importErrorList([]),
      });
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'equipment', created: 1, updated: 0, skipped: 1, batchId: 'batch-equipment' },
      });
      const file = new File(['Equipment,Have\nDumbbells,Yes\nKettlebells,No\n'], 'equipment.csv', { type: 'text/csv' });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), file);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await user.click(await screen.findByRole('button', { name: 'Next' })); // Classify → Map
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await user.click(screen.getByRole('button', { name: 'Exclude Kettlebells' }));
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));

      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, , destination, opts] = mockCommit.mock.calls[0] as [string, File, string, { excludeKeys?: string[] }];
      expect(destination).toBe('equipment');
      expect(opts.excludeKeys).toEqual(['Kettlebells']);
      expect(await screen.findByRole('link', { name: 'See it in Settings → Equipment' })).toHaveAttribute(
        'href',
        '/settings/equipment',
      );
    });

    it('excludes a saved group by its whole name (#1742)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        classification: { type: 'groups', confidence: 1, bucket: 'high', reasons: [], alternatives: [] },
        destination: 'groups',
        columnMappings: [
          ['Saved Group', 'group'],
          ['Position', 'position'],
          ['Lift', 'lift'],
        ].map(([sourceHeader, destinationField]) => ({ sourceHeader, destinationField, confidence: 1, required: true })),
        preview: {
          creates: 2,
          updates: 0,
          skips: 0,
          unresolved: 0,
          deltas: [
            { key: 'Arms #2', label: 'Arms #2', kind: 'create', after: 'Dip, Face Pull' },
            { key: 'Push Pull', label: 'Push Pull', kind: 'create', after: 'Bench Press, Barbell Row' },
          ],
        },
        ...importErrorList([]),
      });
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'groups', created: 1, updated: 0, skipped: 1, batchId: 'batch-groups' },
      });
      const file = new File(['Saved Group,Position,Lift\nArms #2,1,Dip\n'], 'groups.csv', { type: 'text/csv' });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), file);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getAllByText('Supersets and circuits').length).toBeGreaterThan(0));
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await user.click(screen.getByRole('button', { name: 'Exclude Arms #2' }));
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));

      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, , , opts] = mockCommit.mock.calls[0] as [string, File, string, { excludeKeys?: string[] }];
      expect(opts.excludeKeys).toEqual(['Arms #2']);
    });

    it('excludes a day group by its whole key, a lift named "#2" and all (#1845)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        classification: { type: 'day-groups', confidence: 1, bucket: 'high', reasons: [], alternatives: [] },
        destination: 'day-groups',
        columnMappings: [
          ['Day Offset', 'offset'],
          ['Lift 1', 'lift1'],
          ['Lift 2', 'lift2'],
        ].map(([sourceHeader, destinationField]) => ({ sourceHeader, destinationField, confidence: 1, required: true })),
        preview: {
          creates: 2,
          updates: 0,
          skips: 0,
          unresolved: 0,
          deltas: [
            { key: 'Day offset 0: Dip, Press #2', label: 'Day 1: Dip, Press #2', kind: 'create', after: 'Dip, Press #2' },
            { key: 'Day offset 2: Squat, Leg Curl', label: 'Day 2: Squat, Leg Curl', kind: 'create', after: 'Squat, Leg Curl' },
          ],
        },
        ...importErrorList([]),
      });
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'day-groups', created: 1, updated: 0, skipped: 1, batchId: 'batch-day-groups' },
      });
      const file = new File(['Day Offset,Lift 1,Lift 2\n0,Dip,Press #2\n'], 'day-groups.csv', { type: 'text/csv' });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), file);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getAllByText('Day supersets and circuits').length).toBeGreaterThan(0));
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await user.click(screen.getByRole('button', { name: 'Exclude Day 1: Dip, Press #2' }));
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));

      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, , , opts] = mockCommit.mock.calls[0] as [string, File, string, { excludeKeys?: string[] }];
      expect(opts.excludeKeys).toEqual(['Day offset 0: Dip, Press #2']);
      // #1964: day groups belong to the program, shown on the active program's macrocycle.
      expect(await screen.findByRole('link', { name: /See them in a workout on that day/ })).toHaveAttribute('href', '/macrocycle');
      expect(screen.getByText(/That page shows your active program/)).toBeInTheDocument();
    });

    it("shows a remapped row's lift name, not its id, and counts it as a create", async () => {
      const user = userEvent.setup();
      mockDryRun.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 2, updated: 0, skipped: 0 },
      });
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCreateCustomLift.mockResolvedValue({ ok: true, data: CUSTOM_LIFT });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      await user.click(
        screen.getAllByRole('button', { name: 'Create "Drag Curls" as a new lift' })[0]!,
      );
      await waitFor(() => expect(screen.queryByText(/No match — create/i)).not.toBeInTheDocument());

      expect(screen.getByLabelText('Lift name for row 1')).toHaveValue('Drag Curls');
      expect(screen.getByLabelText('Lift name for row 2')).toHaveValue('Drag Curls');

      await nextToPreview(user); // Review → Preview
      expect(tileValue('Create')).toBe('2');
      expect(screen.queryByText('Unresolved')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Commit import' })).toBeEnabled();
    });

    // Creating a lift fills the rows' lift boxes, which a column remap clears (#1614).
    it('says a column remap cleared the lift created for the rows', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCreateCustomLift.mockResolvedValue({ ok: true, data: CUSTOM_LIFT });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      await user.click(screen.getAllByRole('button', { name: 'Create "Drag Curls" as a new lift' })[0]!);
      await waitFor(() => expect(screen.queryByText(/No match — create/i)).not.toBeInTheDocument());

      await user.click(screen.getByRole('button', { name: 'Back' })); // Review → Map
      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'reps');
      await user.selectOptions(screen.getByLabelText('Map column Reps'), 'weight');
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));

      expect(await screen.findByText(/were cleared/)).toBeInTheDocument();
    });

    it('shows the new name when a row is retyped to a different lift and created', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCreateCustomLift.mockResolvedValue({
        ok: true,
        data: { ...CUSTOM_LIFT, id: 'custom-zottman-curl', name: 'Zottman Curl' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const input = screen.getByLabelText('Lift name for row 1');
      await user.clear(input);
      await user.type(input, 'Zottman Curl');
      await user.click(within(input.closest('tr')!).getByRole('button', { name: 'Accessory' }));
      await user.click(screen.getByRole('button', { name: 'Create "Zottman Curl" as a new lift' }));

      await waitFor(() => expect(screen.getByLabelText('Lift name for row 1')).toHaveValue('Zottman Curl'));
      await waitFor(() => expect(screen.queryByRole('button', { name: /Create "Zottman Curl"/ })).not.toBeInTheDocument());
    });

    it('keeps a row unresolved when its text fits two lifts once case is ignored', async () => {
      const user = userEvent.setup();
      const lift = (id: string, name: string): CustomLiftResponse => ({ ...CUSTOM_LIFT, id, name });
      mockPreview.mockResolvedValue(
        withDeltas([
          {
            key: '__ambiguous_1',
            label: 'HIP THRUST set 1',
            kind: 'create',
            status: 'ambiguous',
            rowIndex: 1,
            originalLift: 'HIP THRUST',
          },
        ]),
      );

      render(
        <ImportWizard
          programs={PROGRAMS}
          customLifts={[lift('custom-a', 'Hip Thrust'), lift('custom-b', 'hip thrust')]}
        />,
      );
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      expect(screen.getByText(/1 row needs a lift/)).toBeInTheDocument();

      // The exact name of either lift settles it.
      await user.clear(screen.getByLabelText('Lift name for row 1'));
      await user.type(screen.getByLabelText('Lift name for row 1'), 'hip thrust');
      expect(screen.queryByText(/needs? a lift/)).not.toBeInTheDocument();
    });

    it('keeps a row unresolved when its text fits a catalog lift and a custom lift once case is ignored', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        withDeltas([
          {
            key: '__ambiguous_1',
            label: 'INCLINE BENCH PRESS set 1',
            kind: 'create',
            status: 'ambiguous',
            rowIndex: 1,
            originalLift: 'INCLINE BENCH PRESS',
          },
        ]),
      );

      render(
        <ImportWizard
          programs={PROGRAMS}
          customLifts={[{ ...CUSTOM_LIFT, id: 'custom-incline', name: 'incline bench press' }]}
        />,
      );
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      expect(screen.getByText(/1 row needs a lift/)).toBeInTheDocument();
    });

    it('lists only the rows still needing a lift, and keeps one listed while it is being retyped', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(TWO_DIFFERENT_AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.clear(screen.getByLabelText('Lift name for row 1'));
      await user.type(screen.getByLabelText('Lift name for row 1'), 'Squat');
      await user.click(screen.getByRole('button', { name: 'Show rows that need a lift' }));

      expect(screen.queryByLabelText('Lift name for row 1')).not.toBeInTheDocument();
      const row2 = screen.getByLabelText('Lift name for row 2');
      await user.clear(row2);
      await user.type(row2, 'Squat');
      expect(screen.getByLabelText('Lift name for row 2')).toHaveValue('Squat');
      expect(screen.queryByText(/needs? a lift before/)).not.toBeInTheDocument();
    });

    // #1114 review: the first preview predates Map Columns, so without this every row
    // would read as needing a lift even though the commit applies the column remap.
    it('previews again with a column remapped on Map Columns, so the gate matches the commit', async () => {
      const user = userEvent.setup();
      const blank: ImportDelta = {
        key: '__ambiguous_1',
        label: 'Row 1',
        kind: 'create',
        status: 'ambiguous',
        rowIndex: 1,
        originalLift: '',
      };
      mockPreview
        .mockResolvedValueOnce(withDeltas([blank]))
        .mockResolvedValueOnce({
          ...AMBIGUOUS_LIFT_PREVIEW,
          columnMappings: [],
          preview: {
            creates: 1,
            updates: 0,
            skips: 0,
            unresolved: 0,
            deltas: [{ key: '1:1:20260101:back-squat:1', label: 'back-squat set 1', kind: 'create', after: '90 × 10' }],
          },
        });
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0, batchId: 'batch-map' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map

      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'reps');
      await user.selectOptions(screen.getByLabelText('Map column Reps'), 'weight');
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review

      await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));
      expect(mockPreview.mock.calls[1]?.[3]).toEqual({ overrides: { Weight: 'reps', Reps: 'weight' }, today: localToday() });
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Review' })).toBeInTheDocument());
      expect(screen.queryByText(/needs? a lift/)).not.toBeInTheDocument();

      // Going back without changing anything keeps the preview and the user's work.
      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByLabelText('Map column Weight')).toHaveValue('reps');
      await user.click(screen.getByRole('button', { name: 'Next' }));
      expect(mockPreview).toHaveBeenCalledTimes(2);

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
    });

    it('blocks Next and marks the row when a required column is re-pointed at another field (#1449)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();

      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'notes');

      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
      expect(screen.getByText(/Some required fields are not yet mapped/)).toBeInTheDocument();
      expect(screen.getByLabelText('Map column Weight').closest('tr')?.className).toMatch(/unmappedRequired/);
    });

    // The parser reads Complex, Round and Holds Max? in any file, so a column the mapper didn't
    // recognize can be pointed at one of them (#1591).
    it('offers the optional complex columns, and sends a column pointed at one as an override (#1591)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        ...AMBIGUOUS_LIFT_PREVIEW,
        columnMappings: [
          ...AMBIGUOUS_LIFT_COLUMN_MAPPINGS,
          { sourceHeader: 'Circuit', destinationField: '', confidence: 0, required: false, transformationNote: 'No matching field found' },
        ],
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map

      const circuit = screen.getByLabelText('Map column Circuit');
      const options = within(circuit).getAllByRole('option').map((o) => o.textContent);
      expect(options).toEqual(expect.arrayContaining(['Complex', 'Round', 'Holds Max?']));

      await user.selectOptions(circuit, 'complex');
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review

      await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));
      expect(mockPreview.mock.calls[1]?.[3]).toEqual({ overrides: { Circuit: 'complex' }, today: localToday() });
    });

    // Map columns showed a near match like `Wt` → Weight as mapped, but only the lifter's own
    // choices were sent, and the API renames a column only by an override, so the weights were
    // never read (#1603).
    describe('the mapping shown is the mapping sent (#1603)', () => {
      const RESOLVED_PREVIEW: ImportPreviewResponse = {
        ...AMBIGUOUS_LIFT_PREVIEW,
        preview: {
          creates: 1,
          updates: 0,
          skips: 0,
          unresolved: 0,
          deltas: [{ key: '1:1:20260101:back-squat:1', label: 'back-squat set 1', kind: 'create', after: '90 × 10' }],
        },
      };
      const withColumns = (columnMappings: ColumnMapping[]): ImportPreviewResponse => ({
        ...RESOLVED_PREVIEW,
        columnMappings,
      });
      const WT_MAPPINGS: ColumnMapping[] = [
        ...AMBIGUOUS_LIFT_COLUMN_MAPPINGS.filter((m) => m.sourceHeader !== 'Weight'),
        { sourceHeader: 'Wt', destinationField: 'weight', confidence: 0.43, required: true },
        { sourceHeader: 'Notes', destinationField: 'notes', confidence: 1, required: false },
      ];

      async function toMapColumns(user: ReturnType<typeof userEvent.setup>) {
        render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
        await user.upload(screen.getByLabelText('CSV file'), AMBIGUOUS_LIFT_CSV);
        await user.click(screen.getByRole('button', { name: 'Analyze' }));
        await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
        await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      }

      async function commit(user: ReturnType<typeof userEvent.setup>) {
        mockCommit.mockResolvedValue({
          ok: true,
          data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0, batchId: 'batch-1603' },
        });
        await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
        await screen.findByRole('heading', { name: 'Review' });
        await nextToPreview(user); // Review → Preview
        await user.click(screen.getByRole('button', { name: 'Commit import' }));
        await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
        return mockCommit.mock.calls[0]?.[3]?.overrides;
      }

      it('sends a near-match suggestion left as it was, and previews the file with it before Review', async () => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue(withColumns(WT_MAPPINGS));
        await toMapColumns(user);
        expect(screen.getByLabelText('Map column Wt')).toHaveValue('weight');

        expect(await commit(user)).toEqual({ Wt: 'weight' });
        expect(mockPreview).toHaveBeenCalledTimes(2);
        expect(mockPreview.mock.calls[1]?.[3]).toEqual({ overrides: { Wt: 'weight' }, today: localToday() });
      });

      it('sends no overrides, and previews only once, for a file whose headers are the fields', async () => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue(withColumns(AMBIGUOUS_LIFT_COLUMN_MAPPINGS));
        await toMapColumns(user);

        expect(await commit(user)).toBeUndefined();
        expect(mockPreview).toHaveBeenCalledTimes(1);
      });

      it('stops reading a suggested column the lifter unmapped', async () => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue(withColumns(WT_MAPPINGS));
        await toMapColumns(user);
        await user.selectOptions(screen.getByLabelText('Map column Notes'), '');

        expect(await commit(user)).toEqual({ Wt: 'weight', Notes: '' });
      });

      it('unmaps the suggested column when the lifter gives its field to another, and lets it take the field back', async () => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue(withColumns(WT_MAPPINGS));
        await toMapColumns(user);

        await user.selectOptions(screen.getByLabelText('Map column Notes'), 'weight');
        expect(screen.getByLabelText('Map column Wt')).toHaveValue('');
        expect(screen.getByText('Weight is read from Notes')).toBeInTheDocument();

        await user.selectOptions(screen.getByLabelText('Map column Wt'), 'weight');
        expect(screen.getByLabelText('Map column Wt')).toHaveValue('weight');
        expect(screen.getByLabelText('Map column Notes')).toHaveValue('');

        expect(await commit(user)).toEqual({ Wt: 'weight', Notes: '' });
      });

      it('offers no lift-record field the commit cannot apply', async () => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue(withColumns(WT_MAPPINGS));
        await toMapColumns(user);

        const offered = within(screen.getByLabelText('Map column Wt'))
          .getAllByRole('option')
          .map((o) => (o as HTMLOptionElement).value)
          .filter((v) => v !== '');
        expect(offered).toEqual(importFieldsForKind('lift-records').map((f) => f.key));
        expect(offered).not.toContain('amrap');
      });
    });

    it('says so when a column change clears Review edits, and keeps them when the mapping is unchanged', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'reps');
      await user.selectOptions(screen.getByLabelText('Map column Reps'), 'weight');
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));
      await screen.findByRole('heading', { name: 'Review' });
      expect(screen.queryByText(/were cleared/)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Exclude Row 1: Drag Curls' }));

      // Undoing and redoing a remap reorders it but changes nothing, so the exclusion stays.
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'weight');
      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'reps');
      await user.click(screen.getByRole('button', { name: 'Next' }));
      await screen.findByRole('heading', { name: 'Review' });
      expect(mockPreview).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('button', { name: 'Re-include Row 1: Drag Curls' })).toBeInTheDocument();

      // A real change reloads the rows and says the exclusion is gone.
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'weight');
      await user.selectOptions(screen.getByLabelText('Map column Reps'), 'reps');
      await user.click(screen.getByRole('button', { name: 'Next' }));
      await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(screen.getByText(/were cleared/)).toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Exclude Row 1: Drag Curls' })).toBeInTheDocument();
    });

    it('disables the column selects while the new preview runs', async () => {
      const user = userEvent.setup();
      let release: (value: ImportPreviewResponse) => void = () => {};
      mockPreview
        .mockResolvedValueOnce(AMBIGUOUS_LIFT_PREVIEW)
        .mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'reps');
      await user.selectOptions(screen.getByLabelText('Map column Reps'), 'weight');
      await user.click(screen.getByRole('button', { name: 'Next' }));

      expect(screen.getByLabelText('Map column Reps')).toBeDisabled();
      release(AMBIGUOUS_LIFT_PREVIEW);
      await screen.findByRole('heading', { name: 'Review' });
    });

    it('does not send column overrides with the rebuilt training-max file, which already applied them', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(TM_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 2, updated: 0, skipped: 0, batchId: 'batch-swap' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(
        screen.getByLabelText('CSV file'),
        new File(['Date Updated,Lift,Weight\n1/1/2026,300,Squat'], 'tm.csv', { type: 'text/csv' }),
      );
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getByText('Training Maxes')).toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      await user.selectOptions(screen.getByLabelText('Map column Lift'), 'weight');
      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'lift');
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));
      expect(mockPreview.mock.calls[1]?.[3]).toEqual({ overrides: { Lift: 'weight', Weight: 'lift' }, today: localToday() });
      await screen.findByRole('heading', { name: 'Review' });

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      expect(mockCommit.mock.calls[0]?.[3]).toBeUndefined();
    });

    it('stays on Map Columns and says so when the new preview fails', async () => {
      const user = userEvent.setup();
      mockPreview
        .mockResolvedValueOnce(AMBIGUOUS_LIFT_PREVIEW)
        .mockRejectedValueOnce(new Error('Import preview failed (HTTP 500)'));
      jest.spyOn(console, 'error').mockImplementation(() => {});

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await user.upload(screen.getByLabelText('CSV file'), AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getByRole('button', { name: 'Analyze' }));
      await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
      await user.selectOptions(screen.getByLabelText('Map column Weight'), 'reps');
      await user.selectOptions(screen.getByLabelText('Map column Reps'), 'weight');
      await user.click(screen.getByRole('button', { name: 'Next' }));

      await waitFor(() => expect(screen.getByText('Import preview failed (HTTP 500)')).toBeInTheDocument());
      // Announced, not only shown (#2226).
      expect(screen.getByText('Import preview failed (HTTP 500)')).toHaveAttribute('role', 'alert');
      expect(screen.getByRole('heading', { name: 'Map columns' })).toBeInTheDocument();
    });

    it('lists a custom lift by name in the Training Maxes review, and still commits its id', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        ...TM_PREVIEW,
        preview: {
          creates: 1,
          updates: 0,
          skips: 0,
          unresolved: 0,
          deltas: [{ key: 'custom-cbl-curls', label: 'Drag Curls', kind: 'create', after: '90' }],
        },
      });
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'training-maxes', created: 1, updated: 0, skipped: 0, batchId: 'batch-tm' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[CUSTOM_LIFT]} />);
      await navigateToReview(
        user,
        new File(['Date Updated,Lift,Weight\n1/1/2026,Drag Curls,90'], 'tm.csv', { type: 'text/csv' }),
      );

      const list = screen.getByRole('list', { name: 'Training maxes to import' });
      expect(within(list).getByText('Drag Curls')).toBeInTheDocument();
      expect(within(list).queryByText('custom-cbl-curls')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Weight for Drag Curls')).toHaveValue(90);

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
      const [, commitFile] = mockCommit.mock.calls[0] as [string, File, string];
      expect(await readFileText(commitFile)).toContain('custom-cbl-curls');
    });
  });

  describe('Preview tiles report the dry run of the commit (#1123)', () => {
    const CSV = new File(['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n'], 'lr.csv', {
      type: 'text/csv',
    });

    function liftPreview(deltas: ImportDelta[]): ImportPreviewResponse {
      return {
        ...LIFT_RECORDS_PREVIEW,
        preview: { creates: 9, updates: 9, skips: 9, unresolved: 0, deltas },
      };
    }

    function tiles(container: HTMLElement = screen.getByTestId('import-counts')) {
      return Object.fromEntries(
        ['Create', 'Update', 'Skip'].map((label) => [
          label,
          within(container).getByText(label).previousSibling?.textContent,
        ]),
      );
    }

    it('shows the counts the server gave for the choices, not the counts for the file', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        liftPreview([{ key: 'k1', label: 'Bench set 1', kind: 'create', rowIndex: 1 }]),
      );
      mockDryRun.mockResolvedValue({
        ok: true,
        data: {
          destination: 'lift-records',
          created: 3,
          updated: 0,
          skipped: 2,
          split: { destination: 'training-maxes', created: 1, updated: 4, skipped: 5 },
        },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, CSV);
      await nextToPreview(user); // Review → Preview

      expect(tiles()).toEqual({ Create: '3', Update: '0', Skip: '2' });
      expect(tiles(screen.getByTestId('import-split-counts'))).toEqual({
        Create: '1',
        Update: '4',
        Skip: '5',
      });
    });

    // The note reads the dry run of the lifter's choices, like the tiles, so the upload preview's
    // count (2 here) never shows: Review's excludes and edits can change it (#1223).
    it.each([
      [
        'many, from a plain dry run',
        { changed: 3 },
        '3 skipped rows differ from the set already stored, in weight or reps. The stored sets stay as they are, so this upload won\'t apply those changes.',
      ],
      [
        'one, from a plain dry run',
        { changed: 1 },
        '1 skipped row differs from the set already stored, in weight or reps. The stored set stays as it is, so this upload won\'t apply that change.',
      ],
      [
        'one, from an Assign dry run',
        {
          assigned: {
            macrocycles: 1,
            extended: 0,
            nonCycleSessions: 0,
            excludedSessions: 0,
            undatedRows: 0,
            changed: 1,
            splitOlderThanCurrent: 0,
            droppedModifications: 0,
          },
        },
        '1 skipped row differs from the set already stored',
      ],
      ['none, when the dry run reports zero', { changed: 0 }, null],
      ['none, when the dry run reports nothing', {}, null],
    ])('says how many skipped rows differ from the stored set: %s (#1223)', async (_name, extra, text) => {
      const user = userEvent.setup();
      const deltas: ImportDelta[] = [{ key: 'k1', label: 'Bench set 1', kind: 'skip', rowIndex: 1 }];
      const uploaded = liftPreview(deltas);
      mockPreview.mockResolvedValue({ ...uploaded, preview: { ...uploaded.preview!, changed: 2 } });
      mockDryRun.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 0, updated: 0, skipped: 1, ...extra },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, CSV);
      await nextToPreview(user); // Review → Preview
      await screen.findByTestId('import-counts');

      if (text === null) {
        expect(screen.queryByTestId('import-changed-note')).not.toBeInTheDocument();
      } else {
        expect(screen.getByTestId('import-changed-note')).toHaveTextContent(text);
      }
    });

    it('drops the split card when nothing routes to a second destination', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        ...liftPreview([{ key: 'k1', label: 'Bench set 1', kind: 'create', rowIndex: 1 }]),
        split: {
          destination: 'training-maxes',
          preview: { creates: 1, updates: 0, skips: 0, unresolved: 0, deltas: [] },
        },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, CSV);
      await nextToPreview(user); // Review → Preview

      expect(screen.queryByTestId('import-split-counts')).not.toBeInTheDocument();
    });

    it('commits exactly the request it previewed, naming an excluded duplicate by its position', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        liftPreview([
          { key: 'k1', label: 'Bench first', kind: 'create', rowIndex: 1 },
          { key: 'k1#1', label: 'Bench second', kind: 'skip', rowIndex: 2 },
        ]),
      );
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0, batchId: 'b' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, CSV);
      await user.click(screen.getByRole('button', { name: 'Exclude Bench second' }));
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      expect(mockDryRun.mock.calls[0]?.[3]).toMatchObject({ excludeKeys: ['__row_2'], splitDest: true });
      expect(mockCommit.mock.calls[0]).toEqual(mockDryRun.mock.calls[0]);
    });

    // The server bounds a row's date by the lifter's today only when the request sends it,
    // so Review's preview and a commit without Assign must both carry it (#1427).
    it("sends the lifter's today with the preview, the dry run and the commit", async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(liftPreview([{ key: 'k1', label: 'Bench first', kind: 'create', rowIndex: 1 }]));
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0, batchId: 'b' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, CSV);
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      const today = localToday();
      expect(mockPreview.mock.calls.length).toBeGreaterThan(0);
      for (const call of mockPreview.mock.calls) expect(call[3]).toMatchObject({ today });
      expect(mockDryRun.mock.calls[0]?.[3]).toMatchObject({ today });
      expect(mockCommit.mock.calls[0]?.[3]).toMatchObject({ today });
    });

    it('previews again with the new choices after going back to Review', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        liftPreview([
          { key: 'k1', label: 'Bench first', kind: 'create', rowIndex: 1 },
          { key: 'k2', label: 'Squat first', kind: 'create', rowIndex: 2 },
        ]),
      );

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, CSV);
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(screen.getByRole('button', { name: 'Exclude Squat first' }));
      await nextToPreview(user); // Review → Preview

      expect(mockDryRun).toHaveBeenCalledTimes(2);
      expect(mockDryRun.mock.calls[0]?.[3]).toMatchObject({ excludeKeys: undefined });
      expect(mockDryRun.mock.calls[1]?.[3]).toMatchObject({ excludeKeys: ['__row_2'] });
    });

    describe('training maxes', () => {
      const STORED_AND_NEW: ImportPreviewResponse = {
        ...TM_PREVIEW,
        preview: {
          creates: 1,
          updates: 1,
          skips: 3,
          unresolved: 0,
          deltas: [
            { key: 'squat', label: 'squat', kind: 'create', after: '300' },
            { key: 'pin press', label: 'pin press', kind: 'update', before: '200', after: '210' },
            { key: 'deadlift', label: 'deadlift', kind: 'skip', before: '400', after: '400' },
            // Older rows in the file, for a lift Review lists and for one it doesn't.
            { key: 'pin press#1', label: 'pin press', kind: 'skip', before: '200', after: '190' },
            { key: 'deadlift#1', label: 'deadlift', kind: 'skip', before: '400', after: '350' },
          ],
        },
      };

      async function previewedRows() {
        const file = mockDryRun.mock.calls[0]?.[1] as File;
        const [, ...rows] = (await readFileText(file)).split('\n');
        return rows.map((row) => row.split(',').slice(1).join(','));
      }

      beforeEach(() => {
        mockPreview.mockResolvedValue(STORED_AND_NEW);
        mockDryRun.mockResolvedValue({
          ok: true,
          data: { destination: 'training-maxes', created: 1, updated: 1, skipped: 1 },
        });
      });

      async function renderToReview(user: ReturnType<typeof userEvent.setup>) {
        render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
        await navigateToReview(
          user,
          new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', { type: 'text/csv' }),
        );
      }

      it('keeps an unchanged lift in the file, so the server reports it as skipped', async () => {
        const user = userEvent.setup();
        await renderToReview(user);
        await nextToPreview(user); // Review → Preview

        // The older rows go in too, behind the newest, for the server to skip (#1128).
        expect(await previewedRows()).toEqual([
          '"squat",300',
          '"pin press",210',
          '"deadlift",400',
          '"pin press",190',
          '"deadlift",350',
        ]);
        expect(tiles()).toEqual({ Create: '1', Update: '1', Skip: '1' });
      });

      it('leaves out a cleared weight, without the older row taking its place', async () => {
        const user = userEvent.setup();
        await renderToReview(user);
        await user.clear(screen.getByLabelText('Weight for pin press'));
        await nextToPreview(user); // Review → Preview

        expect(await previewedRows()).toEqual(['"squat",300', '"deadlift",400', '"deadlift",350']);
      });

      it('does not let an older row replace an unchanged weight of zero', async () => {
        const user = userEvent.setup();
        mockPreview.mockResolvedValue({
          ...TM_PREVIEW,
          preview: {
            creates: 1,
            updates: 0,
            skips: 2,
            unresolved: 0,
            deltas: [
              { key: 'pin press', label: 'pin press', kind: 'create', after: '210' },
              { key: 'squat', label: 'squat', kind: 'skip', before: '0', after: '0' },
              { key: 'squat#1', label: 'squat', kind: 'skip', before: '0', after: '300' },
            ],
          },
        });
        await renderToReview(user);
        await nextToPreview(user); // Review → Preview

        expect(await previewedRows()).toEqual(['"pin press",210']);
      });

      it('disables the Review controls while the dry run is in flight', async () => {
        const user = userEvent.setup();
        let respond: (result: Awaited<ReturnType<typeof dryRunImport>>) => void = () => undefined;
        mockDryRun.mockReturnValue(new Promise((resolve) => (respond = resolve)));
        await renderToReview(user);
        await user.click(screen.getByRole('button', { name: 'Next' })); // Review → Preview

        expect(screen.getByLabelText('Weight for pin press')).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

        respond({ ok: true, data: { destination: 'training-maxes', created: 1, updated: 1, skipped: 1 } });
        expect(await screen.findByText('Preview changes')).toBeInTheDocument();
      });

      it('sends a weight edited back to the stored value, for the server to skip', async () => {
        const user = userEvent.setup();
        await renderToReview(user);
        await user.clear(screen.getByLabelText('Weight for pin press'));
        await user.type(screen.getByLabelText('Weight for pin press'), '200');
        await nextToPreview(user); // Review → Preview

        expect(await previewedRows()).toEqual([
          '"squat",300',
          '"pin press",200',
          '"deadlift",400',
          '"pin press",190',
          '"deadlift",350',
        ]);
      });

      describe('sends every row of the file with its date (#1128)', () => {
        const WITH_DUPLICATE: ImportPreviewResponse = {
          ...TM_PREVIEW,
          preview: {
            creates: 2,
            updates: 0,
            skips: 1,
            unresolved: 0,
            deltas: [
              { key: 'squat', label: 'squat', kind: 'create', after: '300', date: '2026-09-28' },
              { key: 'pin press', label: 'pin press', kind: 'create', after: '200', date: '2026-09-27' },
              { key: 'squat#1', label: 'squat', kind: 'skip', after: '280', date: '2026-09-01' },
            ],
          },
        };

        async function sentLines() {
          const file = mockDryRun.mock.calls[0]?.[1] as File;
          return (await readFileText(file)).split('\n');
        }

        beforeEach(() => mockPreview.mockResolvedValue(WITH_DUPLICATE));

        it('keeps an older row of a lift, after the newest, so the server reports it as skipped', async () => {
          const user = userEvent.setup();
          await renderToReview(user);
          await nextToPreview(user); // Review → Preview

          expect(await sentLines()).toEqual([
            'Date Updated,Lift,Weight',
            '2026-09-28,"squat",300',
            '2026-09-27,"pin press",200',
            // Dated as the newest row, so it can't win even if that row is edited.
            '2026-09-28,"squat",280',
          ]);
        });

        it("dates an edited row today, and its lift's older rows with it", async () => {
          const user = userEvent.setup();
          await renderToReview(user);
          await user.clear(screen.getByLabelText('Weight for squat'));
          await user.type(screen.getByLabelText('Weight for squat'), '310');
          await nextToPreview(user); // Review → Preview

          const today = localToday();
          expect(await sentLines()).toEqual([
            'Date Updated,Lift,Weight',
            `${today},"squat",310`,
            '2026-09-27,"pin press",200',
            `${today},"squat",280`,
          ]);
        });

        it("leaves out a removed row and its lift's older rows", async () => {
          const user = userEvent.setup();
          await renderToReview(user);
          await user.click(screen.getByRole('button', { name: 'Remove squat' }));
          await nextToPreview(user); // Review → Preview

          expect(await sentLines()).toEqual(['Date Updated,Lift,Weight', '2026-09-27,"pin press",200']);
        });
      });

      // The mocks classify and store whatever file they get, with the core functions the API
      // runs, so the counts on screen come from the file the wizard actually sends (#1128).
      describe('reports the counts of the file it was given (#1128)', () => {
        const FILE_TEXT = [
          'Date Updated,Lift,Weight',
          '9/28/2026,squat,300',
          '9/27/2026,pin press,200',
          '9/1/2026,squat,280',
        ].join('\n');
        let stored: TrainingMax[];

        const rowsOf = async (file: File) => parseTrainingMaxes(parseCsvText(await readFileText(file)));
        const classify = async (file: File) => buildTrainingMaxPreview(await rowsOf(file), stored, new Map());

        beforeEach(() => {
          stored = [];
          mockPreview.mockImplementation(async (_program, source) => ({
            ...TM_PREVIEW,
            preview: await classify(source as File),
          }));
          mockDryRun.mockImplementation(async (_program, file) => {
            const { creates, updates, skips } = await classify(file as File);
            return { ok: true, data: { destination: 'training-maxes', created: creates, updated: updates, skipped: skips } };
          });
          mockCommit.mockImplementation(async (_program, file) => {
            const weightOf = new Map(stored.map((m) => [m.lift, m.weight]));
            const byLift = new Map(stored.map((m) => [m.lift, m]));
            const counts = await classifyAndCount(
              latestTrainingMaxFirst(await rowsOf(file as File)),
              (m) => m.lift,
              (m) => trainingMaxRowKind(m, weightOf),
              (m) => {
                byLift.set(m.lift, m);
              },
            );
            stored = [...byLift.values()];
            return { ok: true, data: { destination: 'training-maxes', ...counts, batchId: 'batch-1' } };
          });
        });

        async function importFile(user: ReturnType<typeof userEvent.setup>) {
          const { unmount } = render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
          await navigateToReview(user, new File([FILE_TEXT], 'tm.csv', { type: 'text/csv' }));
          const note = screen.queryByText(/matches your stored maxes/)?.textContent;
          await nextToPreview(user); // Review → Preview
          await screen.findByText('Preview changes');
          const previewed = tiles();
          await user.click(screen.getByRole('button', { name: 'Commit import' }));
          await screen.findByText('Import complete');
          const summary = screen.getByText(/created, .* updated, .* skipped\./).textContent;
          unmount();
          return { note, previewed, summary };
        }

        it('shows an older row of a lift as skipped, in the preview and the summary', async () => {
          const user = userEvent.setup();
          const { previewed, summary } = await importFile(user);

          expect(previewed).toEqual({ Create: '2', Update: '0', Skip: '1' });
          expect(summary).toContain('2 created, 0 updated, 1 skipped.');
        });

        it('reports every row as skipped when the same file is imported again', async () => {
          const user = userEvent.setup();
          await importFile(user);
          const { note, previewed, summary } = await importFile(user);

          // Review lists nothing, but Next still sends the file for the server to skip.
          expect(note).toBe('Every row left matches your stored maxes, so nothing will change.');
          expect(previewed).toEqual({ Create: '0', Update: '0', Skip: '3' });
          expect(summary).toContain('0 created, 0 updated, 3 skipped.');
        });

        it("stores each max with the file's date", async () => {
          const user = userEvent.setup();
          await importFile(user);

          expect(stored.map((m) => [m.lift, m.weight, m.dateUpdated.toISOString().slice(0, 10)])).toEqual([
            ['squat', 300, '2026-09-28'],
            ['pin press', 200, '2026-09-27'],
          ]);
        });
      });
    });

    it('shows the validation errors and blocks the commit when the dry run rejects the file', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(
        liftPreview([{ key: 'k1', label: 'Bench set 1', kind: 'create', rowIndex: 1 }]),
      );
      mockDryRun.mockResolvedValue({
        ok: false,
        ...importErrorList([{ row: 4, code: 'unrecognized-lift', message: 'Not a lift' }]),
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, CSV);
      await nextToPreview(user); // Review → Preview

      expect(screen.getByText("This file can't be imported yet:")).toBeInTheDocument();
      expect(screen.getByText('Row 4: Not a lift')).toBeInTheDocument();
      expect(screen.queryByText('Create')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Commit import' })).toBeDisabled();
    });

    it('stays on Review and says so when the dry run request fails', async () => {
      const user = userEvent.setup();
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      mockPreview.mockResolvedValue(
        liftPreview([{ key: 'k1', label: 'Bench set 1', kind: 'create', rowIndex: 1 }]),
      );
      mockDryRun.mockRejectedValue(new Error('Network down'));

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, CSV);
      await user.click(screen.getByRole('button', { name: 'Next' })); // Review → Preview

      expect(await screen.findByText('Network down')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Review' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Commit import' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.queryByText('Network down')).not.toBeInTheDocument();
    });

    it('holds Next while a new lift is being created', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCreateCustomLift.mockReturnValue(new Promise(() => undefined));

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      await user.click(
        screen.getAllByRole('button', { name: 'Create "Drag Curls" as a new lift' })[0]!,
      );

      await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled());
    });
  });

  // #911: the REVIEW step's ambiguous-row remap datalist offers the user's
  // custom lifts alongside the built-in canonical ones, and an inline
  // "create new lift" affordance for a genuinely unrecognized name.
  describe('a custom lift deleted elsewhere (#1124)', () => {
    const UNRECOGNIZED_LIFT_FAILURE = {
      ok: false as const,
      ...importErrorList([
        {
          row: 1,
          field: 'lift',
          code: 'unrecognized-lift' as const,
          message: "'Drag Curls' isn't a recognized lift.",
        },
      ]),
    };
    const CREATE_CBL_CURLS = 'Create "Drag Curls" as a new lift';

    async function commitFromReview(user: ReturnType<typeof userEvent.setup>) {
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(screen.getByText('Commit failed:')).toBeInTheDocument());
    }

    it('refreshes the custom lifts after unrecognized-lift, so the row offers Create', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCommit.mockResolvedValue(UNRECOGNIZED_LIFT_FAILURE);
      mockFetchCustomLifts.mockResolvedValue([]);

      render(<ImportWizard programs={PROGRAMS} customLifts={[CUSTOM_LIFT]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      expect(screen.queryByRole('button', { name: CREATE_CBL_CURLS })).not.toBeInTheDocument();

      await commitFromReview(user);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Commit import' })).toBeDisabled());
      expect(mockFetchCustomLifts).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/isn't a recognized lift/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getAllByRole('button', { name: CREATE_CBL_CURLS })).toHaveLength(2);
    });

    it('shows the name of a lift created this session and deleted since, and recreating it fixes every row', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCreateCustomLift.mockResolvedValueOnce({ ok: true, data: CUSTOM_LIFT });
      mockCommit.mockResolvedValueOnce(UNRECOGNIZED_LIFT_FAILURE);
      mockFetchCustomLifts.mockResolvedValue([]);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      await user.click(screen.getAllByRole('button', { name: CREATE_CBL_CURLS })[0]!);
      await waitFor(() => expect(screen.queryByText(/No match — create/i)).not.toBeInTheDocument());

      await commitFromReview(user);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Commit import' })).toBeDisabled());
      await user.click(screen.getByRole('button', { name: 'Back' }));

      expect(screen.getByLabelText('Lift name for row 1')).toHaveValue('Drag Curls');
      expect(screen.getByLabelText('Lift name for row 2')).toHaveValue('Drag Curls');

      mockCreateCustomLift.mockResolvedValueOnce({
        ok: true,
        data: { ...CUSTOM_LIFT, id: 'custom-cbl-curls-2' },
      });
      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      await user.click(screen.getAllByRole('button', { name: CREATE_CBL_CURLS })[0]!);
      await waitFor(() => expect(screen.queryByText(/No match — create/i)).not.toBeInTheDocument());

      mockCommit.mockResolvedValueOnce({
        ok: true,
        data: { destination: 'lift-records', created: 2, updated: 0, skipped: 0, batchId: 'batch-cbl-2' },
      });
      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(screen.getByText('Import complete')).toBeInTheDocument());
      expect(mockCommit.mock.lastCall?.[3]?.liftOverrides).toEqual({
        1: 'custom-cbl-curls-2',
        2: 'Drag Curls',
      });
    });

    it('still shows a training max by name after its lift is deleted, and sends the stored lift', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue({
        ...TM_PREVIEW,
        preview: {
          creates: 1,
          updates: 0,
          skips: 0,
          unresolved: 0,
          deltas: [{ key: CUSTOM_LIFT.id, label: CUSTOM_LIFT.name, kind: 'create', after: '90' }],
        },
      });
      mockCommit.mockResolvedValue(UNRECOGNIZED_LIFT_FAILURE);
      mockFetchCustomLifts.mockResolvedValue([]);

      render(<ImportWizard programs={PROGRAMS} customLifts={[CUSTOM_LIFT]} />);
      await navigateToReview(
        user,
        new File(['Date Updated,Lift,Weight\n1/1/2026,Drag Curls,90'], 'tm.csv', { type: 'text/csv' }),
      );
      expect(screen.getByText(CUSTOM_LIFT.name)).toBeInTheDocument();

      await commitFromReview(user);
      await waitFor(() => expect(mockFetchCustomLifts).toHaveBeenCalledTimes(1));
      const csv = await readFileText(mockCommit.mock.calls[0]![1] as File);
      expect(csv).toContain(`"${CUSTOM_LIFT.id}",90`);

      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByText(CUSTOM_LIFT.name)).toBeInTheDocument();
    });

    it('refreshes the custom lifts when the dry run rejects the lift, before any commit', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockDryRun.mockResolvedValue(UNRECOGNIZED_LIFT_FAILURE);
      mockFetchCustomLifts.mockResolvedValue([]);

      render(<ImportWizard programs={PROGRAMS} customLifts={[CUSTOM_LIFT]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await nextToPreview(user); // Review → Preview
      await waitFor(() => expect(mockFetchCustomLifts).toHaveBeenCalledTimes(1));
      expect(screen.getByText(/isn't a recognized lift/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Commit import' })).toBeDisabled();
      expect(mockCommit).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getAllByRole('button', { name: CREATE_CBL_CURLS })).toHaveLength(2);
    });

    // #928: the server sends the first IMPORT_LIST_LIMIT errors, so the check reads the codes of all of them.
    it('refreshes the custom lifts when the unrecognized lift is past the errors sent', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: false,
        errors: Array.from({ length: IMPORT_LIST_LIMIT }, (_, i) => ({
          row: i + 1,
          code: 'weight-invalid' as const,
          message: `Row ${i + 1} failed`,
        })),
        errorTotal: IMPORT_LIST_LIMIT + 1,
        errorCodes: ['weight-invalid', 'unrecognized-lift'],
      });
      mockFetchCustomLifts.mockResolvedValue([]);

      render(<ImportWizard programs={PROGRAMS} customLifts={[CUSTOM_LIFT]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await commitFromReview(user);

      await waitFor(() => expect(mockFetchCustomLifts).toHaveBeenCalledTimes(1));
      expect(screen.getByText('…and 1 more error(s) not shown.')).toBeInTheDocument();
    });

    it('does not refetch for a commit failure about something else', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: false,
        ...importErrorList([{ row: 1, code: 'weight-invalid', message: 'Row 1 failed' }]),
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[CUSTOM_LIFT]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await commitFromReview(user);

      await waitFor(() => expect(screen.getByRole('button', { name: 'Commit import' })).toBeEnabled());
      expect(mockFetchCustomLifts).not.toHaveBeenCalled();
    });

    it('keeps the commit errors and logs when the refresh itself fails', async () => {
      const user = userEvent.setup();
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCommit.mockResolvedValue(UNRECOGNIZED_LIFT_FAILURE);
      mockFetchCustomLifts.mockRejectedValue(new Error('offline'));

      render(<ImportWizard programs={PROGRAMS} customLifts={[CUSTOM_LIFT]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);
      await commitFromReview(user);

      await waitFor(() =>
        expect(errorSpy).toHaveBeenCalledWith(
          '[client-mutation] fetchCustomLifts failed',
          expect.any(Error),
          { programId: 'prog-1' },
        ),
      );
      expect(screen.getByText(/isn't a recognized lift/)).toBeInTheDocument();
    });
  });

  describe('ambiguous-row remap: custom lifts (#911)', () => {
    it("datalist includes the user's custom lifts alongside built-in canonical lifts", async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      const { container } = render(
        <ImportWizard programs={PROGRAMS} customLifts={[CUSTOM_LIFT]} />,
      );
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const options = datalistOptionValues(container);
      expect(options).toContain('Drag Curls');
      // Each lift once, by its catalog name (#3304): an id or alias still resolves when typed
      // (the next test), but isn't listed beside it.
      expect(options).toContain('Bench Press');
      expect(options).not.toContain('bench-press');
      // The catalog names it Back Squat; "Squat" is one of its aliases.
      expect(options).toContain('Back Squat');
      expect(options).not.toContain('Squat');
    });

    it('lists each lift once, not once per alias (#3304)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      const { container } = render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const options = datalistOptionValues(container);
      expect(options).toContain('Cable Curl');
      for (const alias of ['Cable Curls', 'CBL Curls', 'cable-curl']) expect(options).not.toContain(alias);
      expect(new Set(options).size).toBe(options.length);
    });

    // Regression guard (#911 review, second pass): this is the behavioral
    // proof the datalist-content assertion above can't fully provide —
    // CANONICAL_LIFT_IDS (values only) would have let this test fail here,
    // where the prior version of this describe block had no case that could.
    it('typing a canonical alias key (not just its id) does not surface "create new"', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const input = screen.getByLabelText('Lift name for row 1');
      await user.clear(input);
      await user.type(input, 'Squat');

      // Scoped to row 1's own <tr>: AMBIGUOUS_LIFT_PREVIEW has two ambiguous
      // rows sharing the same original text, so row 2's untouched "No match"
      // prompt is still in the document — a page-wide query would find it and
      // falsely pass regardless of whether row 1's own state updated.
      const row = input.closest('tr');
      expect(row).not.toBeNull();
      expect(within(row!).queryByText(/No match — create/i)).not.toBeInTheDocument();
    });

    it('typing a lowercase/case-variant of a canonical alias does not surface "create new"', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const input = screen.getByLabelText('Lift name for row 1');
      await user.clear(input);
      await user.type(input, 'squat');

      // Scoped to row 1's own <tr> — see comment in the sibling test above.
      const row = input.closest('tr');
      expect(row).not.toBeNull();
      expect(within(row!).queryByText(/No match — create/i)).not.toBeInTheDocument();
    });

    it('does not show "create new" when a row already matches an existing custom lift by name', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[CUSTOM_LIFT]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      // Both rows' original text already exactly matches CUSTOM_LIFT.name.
      expect(screen.queryByText(/No match — create/i)).not.toBeInTheDocument();
    });

    it('surfaces "create new" for a genuinely unrecognized name, disabled until a classification is chosen', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const prompts = screen.getAllByText(
        'No match — create "Drag Curls" as a new lift',
      );
      expect(prompts).toHaveLength(2); // both ambiguous rows share the same original text

      const createButtons = screen.getAllByRole('button', {
        name: 'Create "Drag Curls" as a new lift',
      });
      expect(createButtons[0]).toBeDisabled();

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      expect(createButtons[0]).toBeEnabled();
    });

    it('creates a new lift and batch-resolves every row sharing the same original text', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 2, updated: 0, skipped: 0, batchId: 'batch-cbl' },
      });
      mockCreateCustomLift.mockResolvedValue({ ok: true, data: CUSTOM_LIFT });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const createButtons = screen.getAllByRole('button', {
        name: 'Create "Drag Curls" as a new lift',
      });
      await user.click(createButtons[0]!);

      await waitFor(() =>
        expect(mockCreateCustomLift).toHaveBeenCalledWith({
          name: 'Drag Curls',
          classification: 'accessory',
        }),
      );
      // Only one creation call — the second row resolves via batch-matching, not a second create.
      expect(mockCreateCustomLift).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByText(/No match — create/i)).not.toBeInTheDocument());

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      const [, , , opts] = mockCommit.mock.calls[0] as [
        string,
        File,
        string,
        { liftOverrides?: Record<number, string> },
      ];
      expect(opts.liftOverrides).toEqual({ 1: 'custom-cbl-curls', 2: 'custom-cbl-curls' });
    });

    it('shows an inline error when creation 409s with no local match to self-heal against', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      // The server's own conflict message, not a hardcoded client-side string
      // (#917) — this test's mock stands in for a genuine CustomLiftConflictError
      // 409 that the refetch below fails to corroborate (e.g. a race where the
      // colliding lift was renamed/deleted between the 409 and the refetch).
      mockCreateCustomLift.mockResolvedValue({
        ok: false,
        conflictMessage: "A custom lift named 'Drag Curls' already exists",
      });
      // A genuinely successful refetch that still finds no matching name —
      // the "confirmed not found" branch, distinct from the refetch-failed
      // branch covered by the sibling test below (#911 review, second pass:
      // this test previously left fetchCustomLifts entirely unmocked, so it
      // was silently exercising the refetch-*failed* path by accident — both
      // branches' messages happen to contain "already exists", which is why
      // the original loose regex assertion never caught it).
      mockFetchCustomLifts.mockResolvedValue([]);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const createButtons = screen.getAllByRole('button', {
        name: 'Create "Drag Curls" as a new lift',
      });
      await user.click(createButtons[0]!);

      // #911 review, eighth pass shipped a generic "already exists or is
      // reserved" hedge here as a stopgap (main didn't yet distinguish the
      // two 409 causes). #917 supersedes it: the mock above now returns the
      // server's actual per-cause message, so this asserts that exact string
      // rather than the old hedge.
      expect(
        await screen.findByText("A custom lift named 'Drag Curls' already exists"),
      ).toBeInTheDocument();
      expect(mockFetchCustomLifts).toHaveBeenCalledTimes(1);
    });

    it('renders the server\'s reserved-alias message verbatim, not a hardcoded "already exists" string', async () => {
      // Issue #917: a 409 caused by ReservedLiftNameConflictError (the name
      // case-insensitively shadows a built-in canonical alias) must not be
      // rendered as "already exists" — no custom lift by that name exists;
      // the true reason is that the name can never become one. The self-heal
      // refetch below still runs (the client can't tell the two 409 causes
      // apart before refetching) but — correctly — finds no match, since a
      // reserved name is never actually held by a custom lift.
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCreateCustomLift.mockResolvedValue({
        ok: false,
        conflictMessage:
          "'Drag Curls' is a reserved lift name and cannot be used for a custom lift",
      });
      mockFetchCustomLifts.mockResolvedValue([]);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const createButtons = screen.getAllByRole('button', {
        name: 'Create "Drag Curls" as a new lift',
      });
      await user.click(createButtons[0]!);

      expect(
        await screen.findByText(
          "'Drag Curls' is a reserved lift name and cannot be used for a custom lift",
        ),
      ).toBeInTheDocument();
      // No "already exists" wording at all: neither CustomLiftConflictError's
      // "A custom lift named '…' already exists" nor any generic duplicate hedge.
      expect(screen.queryByText(/already exists/i)).not.toBeInTheDocument();
    });

    it('shows a distinct inline error when the 409 self-heal refetch itself fails', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCreateCustomLift.mockResolvedValue({
        ok: false,
        conflictMessage: "A custom lift named 'Drag Curls' already exists",
      });
      const fetchFailure = new Error('API 500 Internal Server Error for /lifts/custom');
      mockFetchCustomLifts.mockRejectedValue(fetchFailure);
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const createButtons = screen.getAllByRole('button', {
        name: 'Create "Drag Curls" as a new lift',
      });
      await user.click(createButtons[0]!);

      // "Couldn't confirm" — not "already exists" — since the refetch failing
      // is not the same claim as a genuine name collision (#911 review).
      expect(
        await screen.findByText("Couldn't confirm whether this name already exists — try again."),
      ).toBeInTheDocument();
      // Context is { programId, rowIndex } only — no `name`, matching the
      // createCustomLift-throws logging contract above.
      expect(errorSpy).toHaveBeenCalledWith(
        '[client-mutation] fetchCustomLifts failed',
        fetchFailure,
        { programId: 'prog-1', rowIndex: 1 },
      );
    });

    // #921: the 409 self-heal branch's setCustomLifts(latest) used to replace
    // the local customLifts array wholesale. That's fine in isolation, but two
    // DIFFERENT ambiguous rows (see TWO_DIFFERENT_AMBIGUOUS_LIFT_PREVIEW —
    // distinct original text, so they never batch-resolve into one shared
    // call) each fire their own independent handleCreateLift, and those two
    // requests can resolve in either order. If row 2's 409 self-heal refetch
    // was issued before row 1's create-success appended to customLifts, but
    // resolves after it, `latest` is a stale snapshot that predates row 1's
    // lift — replacing wholesale would silently drop it from local state even
    // though it was genuinely created server-side. This test pins that exact
    // interleaving with controllable promises rather than relying on real
    // Promise-scheduling order, which the two mocked calls below would
    // otherwise resolve in call order.
    it('preserves a concurrently-created sibling lift when the 409 self-heal refetch resolves after it (#921)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(TWO_DIFFERENT_AMBIGUOUS_LIFT_PREVIEW);

      // Two independent, externally-resolvable createCustomLift promises —
      // one per row's distinct submitted name — so this test controls
      // resolution order directly instead of leaving it to the mock's own
      // scheduling.
      const createZorbingPressGate = deferred<{ ok: true; data: CustomLiftResponse }>();
      const createKettleFlysGate = deferred<{ ok: false; conflictMessage: string }>();
      mockCreateCustomLift.mockImplementation((body) => {
        if (body.name === 'Zorbing Machine Press') return createZorbingPressGate.promise;
        if (body.name === 'Underwater Kettle Flys') return createKettleFlysGate.promise;
        throw new Error(`unexpected createCustomLift call: ${body.name}`);
      });

      const fetchGate = deferred<CustomLiftResponse[]>();
      mockFetchCustomLifts.mockReturnValue(fetchGate.promise);

      const { container } = render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, TWO_DIFFERENT_AMBIGUOUS_LIFT_CSV);

      // Kick off both rows' creates while neither has resolved yet.
      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!); // row 1
      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[1]!); // row 2
      await user.click(
        screen.getByRole('button', { name: 'Create "Zorbing Machine Press" as a new lift' }),
      );
      await user.click(
        screen.getByRole('button', { name: 'Create "Underwater Kettle Flys" as a new lift' }),
      );
      await waitFor(() => expect(mockCreateCustomLift).toHaveBeenCalledTimes(2));

      // Row 2 (Underwater Kettle Flys) 409s first, kicking off its self-heal refetch —
      // but that refetch's own promise stays unresolved for now.
      createKettleFlysGate.resolve({
        ok: false,
        conflictMessage: "A custom lift named 'Underwater Kettle Flys' already exists",
      });
      await waitFor(() => expect(mockFetchCustomLifts).toHaveBeenCalledTimes(1));

      // Row 1 (Zorbing Machine Press)'s create now resolves successfully — its handler
      // appends the created lift to customLifts and clears its own prompt.
      const createdZorbingPress: CustomLiftResponse = {
        id: 'custom-zorbing-press',
        name: 'Zorbing Machine Press',
        classification: 'accessory',
        movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
        isBodyweightComponent: false,
        isCustom: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      createZorbingPressGate.resolve({ ok: true, data: createdZorbingPress });
      await waitFor(() =>
        expect(
          screen.queryByText('No match — create "Zorbing Machine Press" as a new lift'),
        ).not.toBeInTheDocument(),
      );

      // Only now does row 2's refetch resolve — with a snapshot that predates
      // row 1's just-created lift, the exact interleaving #921 describes.
      fetchGate.resolve([]);
      expect(
        await screen.findByText("A custom lift named 'Underwater Kettle Flys' already exists"),
      ).toBeInTheDocument();

      // The regression assertion: row 1's successfully-created lift must
      // survive row 2's setCustomLifts(latest) branch. Before the #921 fix,
      // replacing wholesale with the stale empty `latest` would have wiped it
      // from local state — the datalist is rendered directly off customLifts,
      // so it's the most direct observable of that state short of a
      // component-internals reach-in.
      const options = datalistOptionValues(container);
      expect(options).toContain('Zorbing Machine Press');
    });

    // #921 review: the merge fix above must not go too far the OTHER
    // direction — resurrecting a lift that was genuinely deleted server-side
    // between page load and a later 409 self-heal refetch. sessionCreatedLiftIds
    // scopes the merge to lifts this wizard session actually created, so a
    // `prev` entry from the INITIAL customLifts prop (never session-created)
    // must NOT survive a refetch that no longer includes it.
    it('does not resurrect a pre-existing custom lift the refetch no longer returns (#921 review)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(DELETE_RESURRECTION_PREVIEW);
      mockCreateCustomLift.mockResolvedValue({
        ok: false,
        conflictMessage: "A custom lift named 'Sideways Anvil Curl' already exists",
      });
      // Simulates the pre-existing lift having been deleted server-side in the
      // interim: the refetch's snapshot no longer includes it.
      mockFetchCustomLifts.mockResolvedValue([]);

      const { container } = render(
        <ImportWizard programs={PROGRAMS} customLifts={[PRE_EXISTING_CUSTOM_LIFT]} />,
      );
      await navigateToLiftRecordsReview(user, DELETE_RESURRECTION_CSV);

      const optionsBefore = datalistOptionValues(container);
      expect(optionsBefore).toContain('Reverse Gribble Fly');

      await user.click(screen.getByRole('button', { name: 'Accessory' }));
      await user.click(
        screen.getByRole('button', { name: 'Create "Sideways Anvil Curl" as a new lift' }),
      );
      await waitFor(() => expect(mockFetchCustomLifts).toHaveBeenCalledTimes(1));
      expect(
        await screen.findByText("A custom lift named 'Sideways Anvil Curl' already exists"),
      ).toBeInTheDocument();

      const optionsAfter = datalistOptionValues(container);
      expect(optionsAfter).not.toContain('Reverse Gribble Fly');
    });

    it('logs and shows an inline error when creation throws', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      const failure = new Error('API 500 Internal Server Error for /lifts/custom');
      mockCreateCustomLift.mockRejectedValue(failure);
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const createButtons = screen.getAllByRole('button', {
        name: 'Create "Drag Curls" as a new lift',
      });
      await user.click(createButtons[0]!);

      // Context is { programId, rowIndex } only — no `name`/raw CSV text, per
      // the #911 review privacy fix (logClientError must never beacon raw
      // user-typed exercise names to Grafana).
      await waitFor(() =>
        expect(errorSpy).toHaveBeenCalledWith(
          '[client-mutation] createCustomLift failed',
          failure,
          { programId: 'prog-1', rowIndex: 1 },
        ),
      );
      expect(await screen.findByText(failure.message)).toBeInTheDocument();
      errorSpy.mockRestore();
    });

    it('unsticks a busy row once a hung create request eventually times out (#922)', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      // Captures the promise's reject function instead of settling immediately —
      // simulates a request that stays pending (a hung connection) until
      // packages/api-client's default request timeout eventually fires, rather
      // than one that fails synchronously (already covered by the sibling test
      // above).
      let rejectCreate!: (reason: unknown) => void;
      mockCreateCustomLift.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            rejectCreate = reject;
          }),
      );
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const createButtons = screen.getAllByRole('button', {
        name: 'Create "Drag Curls" as a new lift',
      });
      await user.click(createButtons[0]!);

      // Row goes busy and stays busy while the request is pending — this is the
      // state a genuinely hung request left it in forever before #922, since the
      // only way `busy` ever cleared was the request settling. The button's
      // aria-label is static (`Create "..." as a new lift`) regardless of
      // busy state — it takes precedence over text content for the accessible
      // name — so assert on the visible "Creating…" text rather than a
      // name-based role query, and reuse the stable `createButtons[0]` element
      // reference (React keeps the same DOM node across the re-render) for the
      // disabled check.
      expect(await screen.findByText('Creating…')).toBeInTheDocument();
      expect(createButtons[0]).toBeDisabled();
      expect(screen.getByLabelText('Lift name for row 1')).toBeDisabled();
      expect(screen.getAllByRole('button', { name: 'Accessory' })[0]).toBeDisabled();

      // Simulate packages/api-client's default request timeout firing on the
      // still-pending request — the exact error shape AbortSignal.timeout
      // produces (verified against Node's native fetch: a DOMException named
      // 'TimeoutError', which is `instanceof Error`).
      const timeoutError = new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      );
      rejectCreate(timeoutError);

      // handleCreateLift's existing catch block (unchanged by #922) now runs:
      // busy clears, controls re-enable, and the timeout surfaces as an inline
      // error instead of stranding the row.
      expect(await screen.findByText(timeoutError.message)).toBeInTheDocument();
      expect(screen.queryByText('Creating…')).not.toBeInTheDocument();
      expect(createButtons[0]).toBeEnabled();
      expect(screen.getByLabelText('Lift name for row 1')).toBeEnabled();
      expect(screen.getAllByRole('button', { name: 'Accessory' })[0]).toBeEnabled();
      expect(errorSpy).toHaveBeenCalledWith(
        '[client-mutation] createCustomLift failed',
        timeoutError,
        { programId: 'prog-1', rowIndex: 1 },
      );
      errorSpy.mockRestore();
    });

    it('does not batch-resolve an unrelated blank-cell row when creating from another blank-cell row', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(BLANK_LIFT_CELL_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0, batchId: 'batch-blank' },
      });
      mockCreateCustomLift.mockResolvedValue({
        ok: true,
        data: {
          id: 'custom-new-blank-lift',
          name: 'New Lift',
          classification: 'accessory',
          movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
          isBodyweightComponent: false,
          isCustom: true,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, BLANK_LIFT_CELL_CSV);

      // Type a name into row 1 only — row 2 stays untouched/blank, sharing
      // nothing with row 1 except the accidental '' === '' both blank cells
      // parse to.
      const row1Input = screen.getByLabelText('Lift name for row 1');
      await user.type(row1Input, 'New Lift');

      const createButtons = screen.getAllByRole('button', {
        name: 'Create "New Lift" as a new lift',
      });
      expect(createButtons).toHaveLength(1); // row 2 shows no affordance — still blank
      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      await user.click(createButtons[0]!);
      await waitFor(() => expect(mockCreateCustomLift).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByText(/No match — create/i)).not.toBeInTheDocument());
      // Row 2 must NOT be swept into row 1's override. It's blank and still counted
      // as needing a lift, so it has to be excluded before committing (#1114).
      expect(screen.getByLabelText('Lift name for row 2')).toHaveValue('');
      expect(screen.getByText(/1 row needs a lift/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Exclude Row 2' }));

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      const [, , , opts] = mockCommit.mock.calls[0] as [
        string,
        File,
        string,
        { liftOverrides?: Record<number, string> },
      ];
      // Row 2 must NOT be swept into row 1's override — before the fix, both
      // blank cells' originalLift === '' matched each other, silently
      // assigning row 2 to whatever row 1 resolved to.
      expect(opts.liftOverrides).toEqual({ 1: 'custom-new-blank-lift' });
    });

    it('does not batch-resolve a row the user has explicitly excluded', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0, batchId: 'batch-excl' },
      });
      mockCreateCustomLift.mockResolvedValue({ ok: true, data: CUSTOM_LIFT });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      // Exclude row 2 before creating from row 1 — both rows share the same
      // original text, so row 2 would otherwise be a valid batch-resolve target.
      await user.click(screen.getByRole('button', { name: 'Exclude Row 2: Drag Curls' }));

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const createButtons = screen.getAllByRole('button', {
        name: 'Create "Drag Curls" as a new lift',
      });
      await user.click(createButtons[0]!);
      await waitFor(() => expect(mockCreateCustomLift).toHaveBeenCalledTimes(1));

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      const [, , , opts] = mockCommit.mock.calls[0] as [
        string,
        File,
        string,
        { liftOverrides?: Record<number, string> },
      ];
      // Row 2 was explicitly excluded — it must not receive the batch-resolved
      // override even though it shares row 1's original text.
      expect(opts.liftOverrides).toEqual({ 1: 'custom-cbl-curls' });
    });

    // #1116: a sheet's "Incline Bench P." could only be mapped by creating a custom lift
    // that duplicated the built-in, splitting that lift's history.
    it('lists every catalog lift in the datalist', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      const { container } = render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const options = datalistOptionValues(container);
      expect(LIFT_CATALOG.length).toBeGreaterThan(0);
      for (const lift of LIFT_CATALOG) {
        expect(options).toContain(lift.name);
      }
      expect(options).toContain('Incline Bench Press');
      expect(options).not.toContain('incline-bench-press');
    });

    it('recognizes a typed catalog id even though the datalist does not list it', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const input = screen.getByLabelText('Lift name for row 1');
      await user.clear(input);
      await user.type(input, 'incline-bench-press');
      expect(within(input.closest('tr')!).queryByText(/No match — create/i)).not.toBeInTheDocument();
    });

    it('lists a custom lift that shares a catalog name only once', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);

      const { container } = render(
        <ImportWizard
          programs={PROGRAMS}
          customLifts={[{ ...CUSTOM_LIFT, id: 'custom-front-squat', name: 'Front Squat' }]}
        />,
      );
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      const options = datalistOptionValues(container);
      expect(options.filter((option) => option === 'Front Squat')).toHaveLength(1);
    });

    it('resolves a row to a catalog lift without offering to create a custom one', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(AMBIGUOUS_LIFT_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 2, updated: 0, skipped: 0, batchId: 'batch-catalog' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, AMBIGUOUS_LIFT_CSV);

      for (const rowIndex of [1, 2]) {
        const input = screen.getByLabelText(`Lift name for row ${rowIndex}`);
        await user.clear(input);
        await user.type(input, 'Incline Bench Press');
        expect(within(input.closest('tr')!).queryByText(/No match — create/i)).not.toBeInTheDocument();
      }

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      const [, , , opts] = mockCommit.mock.calls[0] as [
        string,
        File,
        string,
        { liftOverrides?: Record<number, string> },
      ];
      expect(opts.liftOverrides).toEqual({ 1: 'Incline Bench Press', 2: 'Incline Bench Press' });
      expect(mockCreateCustomLift).not.toHaveBeenCalled();
    });

    it('resolves an exact-case match to a custom lift over a case-insensitive canonical fallback', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(CASE_VARIANT_PREVIEW);
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination: 'lift-records', created: 1, updated: 0, skipped: 0, batchId: 'batch-case' },
      });

      render(<ImportWizard programs={PROGRAMS} customLifts={[CASE_VARIANT_CUSTOM_LIFT]} />);
      await navigateToLiftRecordsReview(user, CASE_VARIANT_CSV);

      const input = screen.getByLabelText('Lift name for row 1');
      await user.clear(input);
      await user.type(input, 'squat');

      // Resolves without offering to create a duplicate — 'squat' is known,
      // either as the custom lift itself or case-insensitively as 'Squat'.
      expect(screen.queryByText(/No match — create/i)).not.toBeInTheDocument();

      await nextToPreview(user); // Review → Preview
      await user.click(screen.getByRole('button', { name: 'Commit import' }));
      await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));

      const [, , , opts] = mockCommit.mock.calls[0] as [
        string,
        File,
        string,
        { liftOverrides?: Record<number, string> },
      ];
      // Must resolve to the exact-case custom lift's own name ('squat'), not
      // the case-insensitively-matched canonical alias ('Squat') —
      // buildEffectiveSlotMap only lets DEFAULT_SLOT_MAP win on an EXACT-case
      // collision, so 'squat' is a distinct, genuinely reachable server-side
      // key for the custom lift, not a duplicate of canonical Squat.
      expect(opts.liftOverrides).toEqual({ 1: 'squat' });
    });

    it('does not disable an unrelated row\'s Create button while a different row (sharing no name) is busy', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(BLANK_LIFT_CELL_PREVIEW); // two rows, both originalLift === ''
      // Never resolves — row 1's create stays "busy" for the whole test, the
      // state under test.
      mockCreateCustomLift.mockReturnValue(new Promise(() => {}));

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, BLANK_LIFT_CELL_CSV);

      // Both rows are blank cells (originalLift === '' for both) but the user
      // types two DIFFERENT new names into them — the exact case the
      // originalLift-keyed guard (round 3) over-blocked, since both rows
      // shared the same (empty) originalLift despite being unrelated (#911
      // review, fourth pass).
      await user.type(screen.getByLabelText('Lift name for row 1'), 'First New Lift');
      await user.type(screen.getByLabelText('Lift name for row 2'), 'Second New Lift');

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const row1Create = screen.getByRole('button', { name: 'Create "First New Lift" as a new lift' });
      await user.click(row1Create);
      await waitFor(() => expect(row1Create).toBeDisabled()); // row 1 now busy

      // Row 2's own Create button must still be reachable — it needs its own
      // classification pick first (each row's chip state is independent).
      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[1]!);
      const row2Create = screen.getByRole('button', { name: 'Create "Second New Lift" as a new lift' });
      expect(row2Create).toBeEnabled();
    });

    it('disables a different row\'s Create button while a busy row is creating the SAME name', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(BLANK_LIFT_CELL_PREVIEW);
      mockCreateCustomLift.mockReturnValue(new Promise(() => {})); // never resolves

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, BLANK_LIFT_CELL_CSV);

      // Two rows sharing NO original text (both blank), retyped to the SAME
      // new name — a genuine duplicate-create risk this guard exists to
      // prevent, and must still catch even though these rows don't share
      // originalLift (#911 review, fourth pass).
      await user.type(screen.getByLabelText('Lift name for row 1'), 'Same New Lift');
      await user.type(screen.getByLabelText('Lift name for row 2'), 'Same New Lift');

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const createButtons = screen.getAllByRole('button', {
        name: 'Create "Same New Lift" as a new lift',
      });
      await user.click(createButtons[0]!);
      await waitFor(() => expect(createButtons[0]).toBeDisabled());

      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[1]!);
      expect(createButtons[1]).toBeDisabled();
    });

    // Regression guard (#911 review, fifth AND sixth passes): fifth pass
    // added draft?.busy to the Create button's own disabled check (the row's
    // own in-flight state must disable its button even though busyLiftNames
    // is keyed by submitted name, not row). Sixth pass found that guard was
    // only a partial fix: the remap <input> itself was still editable while
    // busy, so applyResolvedLiftToMatchingRows' unconditional
    // triggering-row write would silently clobber a value the user retyped
    // mid-flight even with the button correctly disabled. Now the input is
    // disabled too, which structurally prevents the retype (and the clobber)
    // rather than just disabling the button around it.
    it('disables both the row\'s own Create button and its remap input while its create is in flight', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValue(BLANK_LIFT_CELL_PREVIEW);
      mockCreateCustomLift.mockReturnValue(new Promise(() => {})); // never resolves

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await navigateToLiftRecordsReview(user, BLANK_LIFT_CELL_CSV);

      const row1Input = screen.getByLabelText('Lift name for row 1');
      await user.type(row1Input, 'First Attempt');
      await user.click(screen.getAllByRole('button', { name: 'Accessory' })[0]!);
      const firstCreateButton = screen.getByRole('button', {
        name: 'Create "First Attempt" as a new lift',
      });
      await user.click(firstCreateButton);

      await waitFor(() => expect(firstCreateButton).toBeDisabled());
      expect(row1Input).toBeDisabled();
    });
  });

  // #920: previewGeneration (ImportWizard.tsx) is a ref bumped by analyze()
  // and reset() to detect that an in-flight handleCreateLift request's
  // preview has since been replaced or discarded, so its result must not be
  // written into current state. This mechanism was introduced and repeatedly
  // fixed across PR #912's review rounds 2-6 with no dedicated test actually
  // exercising the race — every fix so far was verified by manual code
  // reading only. One test per distinct generation-check branch in
  // handleCreateLift, each proving the same shape of bug: start a request,
  // replace the preview before it resolves, then resolve/reject it and
  // confirm the NEW preview's same-rowIndex row was not mutated by the OLD
  // request's outcome.
  describe('previewGeneration mid-request-discard guards (#920)', () => {
    it('discards a create-success result once the preview it was for has been replaced', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValueOnce(RACE_GEN1_PREVIEW).mockResolvedValueOnce(RACE_GEN2_PREVIEW);
      const createGate = deferred<{ ok: true; data: CustomLiftResponse }>();
      mockCreateCustomLift.mockReturnValue(createGate.promise);

      const { container } = render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await startStaleCreate(user);
      await replacePreviewMidRequest(user);

      // Resolve the stale create AFTER the preview has already been replaced.
      createGate.resolve({
        ok: true,
        data: { ...CUSTOM_LIFT, id: 'custom-legacy-a', name: 'Legacy Row One Name' },
      });

      // Flush point: setCustomLifts((prev) => [...prev, created]) is
      // deliberately ungated (reset()'s own comment: a lift created this
      // session is real, persisted data) and runs before the generation
      // check — waiting for it in the datalist proves the whole synchronous
      // continuation, including that check, has already run.
      await waitFor(() =>
        expect(datalistOptionValues(container)).toContain('Legacy Row One Name'),
      );

      // The guarded write (applyResolvedLiftToMatchingRows + clearCreateDraft)
      // must NOT have run for GEN2's row 1.
      expectGen2RowUndisturbed();
    });

    it('discards a 409-found-on-refetch resolution once the preview it was for has been replaced', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValueOnce(RACE_GEN1_PREVIEW).mockResolvedValueOnce(RACE_GEN2_PREVIEW);
      // 409 — conflictMessage's exact text isn't asserted by these
      // discard-guard tests (see the dedicated createCustomLift tests above
      // for that); only the ok:false shape matters here.
      mockCreateCustomLift.mockResolvedValue({
        ok: false,
        conflictMessage: "A custom lift named 'Legacy Row One Name' already exists",
      });
      const fetchGate = deferred<CustomLiftResponse[]>();
      mockFetchCustomLifts.mockReturnValue(fetchGate.promise);

      const { container } = render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await startStaleCreate(user);
      await replacePreviewMidRequest(user);

      // The self-heal refetch finds a match for the ORIGINAL submitted name
      // AFTER the preview has already been replaced.
      fetchGate.resolve([
        { ...CUSTOM_LIFT, id: 'custom-legacy-existing', name: 'Legacy Row One Name' },
      ]);

      // Flush point: setCustomLifts(latest) runs unconditionally on a
      // successful refetch, before the generation check.
      await waitFor(() =>
        expect(datalistOptionValues(container)).toContain('Legacy Row One Name'),
      );

      expectGen2RowUndisturbed();
    });

    it('discards a 409-not-found resolution once the preview it was for has been replaced', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValueOnce(RACE_GEN1_PREVIEW).mockResolvedValueOnce(RACE_GEN2_PREVIEW);
      // 409 — conflictMessage's exact text isn't asserted by these
      // discard-guard tests (see the dedicated createCustomLift tests above
      // for that); only the ok:false shape matters here.
      mockCreateCustomLift.mockResolvedValue({
        ok: false,
        conflictMessage: "A custom lift named 'Legacy Row One Name' already exists",
      });
      const fetchGate = deferred<CustomLiftResponse[]>();
      mockFetchCustomLifts.mockReturnValue(fetchGate.promise);

      const { container } = render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await startStaleCreate(user);
      await replacePreviewMidRequest(user);

      // A successful refetch that confirms no match — the "confirmed not
      // found" branch, distinct from the refetch-FAILED branch below. Named
      // so it matches neither generation's row text, so its appearance in
      // the datalist is a clean, unambiguous flush signal.
      fetchGate.resolve([{ ...CUSTOM_LIFT, id: 'custom-unrelated', name: 'Totally Unrelated Lift' }]);

      await waitFor(() =>
        expect(datalistOptionValues(container)).toContain('Totally Unrelated Lift'),
      );

      // GEN1's conflict message (from the mock above) must not leak into
      // GEN2's rendering — the discarded request's own error text, whatever
      // it is, is exactly what this guard exists to keep off-screen.
      expect(
        screen.queryByText("A custom lift named 'Legacy Row One Name' already exists"),
      ).not.toBeInTheDocument();
      expectGen2RowUndisturbed();
    });

    it('discards a refetch-failed resolution once the preview it was for has been replaced', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValueOnce(RACE_GEN1_PREVIEW).mockResolvedValueOnce(RACE_GEN2_PREVIEW);
      // 409 — conflictMessage's exact text isn't asserted by these
      // discard-guard tests (see the dedicated createCustomLift tests above
      // for that); only the ok:false shape matters here.
      mockCreateCustomLift.mockResolvedValue({
        ok: false,
        conflictMessage: "A custom lift named 'Legacy Row One Name' already exists",
      });
      const fetchGate = deferred<CustomLiftResponse[]>();
      mockFetchCustomLifts.mockReturnValue(fetchGate.promise);
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await startStaleCreate(user);
      await replacePreviewMidRequest(user);

      const fetchFailure = new Error('API 500 Internal Server Error for /lifts/custom');
      fetchGate.reject(fetchFailure);

      // Flush point: logClientError (and thus console.error) runs
      // unconditionally in the catch block, synchronously before the
      // generation check that immediately follows it.
      await waitFor(() =>
        expect(errorSpy).toHaveBeenCalledWith(
          '[client-mutation] fetchCustomLifts failed',
          fetchFailure,
          { programId: 'prog-1', rowIndex: 1 },
        ),
      );

      expect(
        screen.queryByText("Couldn't confirm whether this name already exists — try again."),
      ).not.toBeInTheDocument();
      expectGen2RowUndisturbed();
    });

    it('discards a createCustomLift-throws error once the preview it was for has been replaced', async () => {
      const user = userEvent.setup();
      mockPreview.mockResolvedValueOnce(RACE_GEN1_PREVIEW).mockResolvedValueOnce(RACE_GEN2_PREVIEW);
      const createGate = deferred<{ ok: true; data: CustomLiftResponse } | { ok: false; conflictMessage: string }>();
      mockCreateCustomLift.mockReturnValue(createGate.promise);
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await startStaleCreate(user);
      await replacePreviewMidRequest(user);

      const createFailure = new Error('API 500 Internal Server Error for /lifts/custom');
      createGate.reject(createFailure);

      // Flush point: logClientError runs unconditionally in the outer catch,
      // synchronously before the generation check that immediately follows it.
      await waitFor(() =>
        expect(errorSpy).toHaveBeenCalledWith(
          '[client-mutation] createCustomLift failed',
          createFailure,
          { programId: 'prog-1', rowIndex: 1 },
        ),
      );

      expect(screen.queryByText(createFailure.message)).not.toBeInTheDocument();
      expectGen2RowUndisturbed();
    });
  });

  it('training-maxes: DONE step has no skipped-rows disclosure when skippedDetail is absent', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: { destination: 'training-maxes', created: 2, updated: 1, skipped: 0, batchId: 'batch-1' },
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    const file = new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', {
      type: 'text/csv',
    });
    await navigateToReview(user, file);
    await nextToPreview(user); // Review → Preview
    await user.click(screen.getByRole('button', { name: 'Commit import' }));

    await waitFor(() => expect(screen.getByText('Import complete')).toBeInTheDocument());
    expect(screen.queryByText('Skipped rows')).not.toBeInTheDocument();
  });
});

// ── Assign step (#1256) ─────────────────────────────────────────────────────────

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
    reasons: {
      start: { kind: 'first-session' },
      program: { kind: 'lifts', tiedWith: [], bySetOrder: false },
      status: { kind: 'all-workouts-done' },
    },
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
    // A custom program, so the names below don't depend on the built-in catalog's wording.
    programs: [{ id: 'rpt', name: 'RPT', workouts: 24, weeks: 8 }],
    lifts: [{ name: 'Squat', metadataLift: 'Squat', programs: ['rpt', '5-3-1'], progression: 'linear' }],
    split: { changes: 2, olderThanCurrent: 1 },
    suggestions: null,
    continue: null,
    ...over,
  };
}

// A file with no program, macrocycle or workout columns: with the step on, the server
// doesn't ask for them (#1253), and its one undated row is a skip, not an incomplete row.
const ASSIGN_PREVIEW: ImportPreviewResponse = {
  classification: LIFT_RECORDS_PREVIEW.classification,
  destination: 'lift-records',
  columnMappings: [
    { sourceHeader: 'Date', destinationField: 'date', confidence: 1, required: true },
    { sourceHeader: 'Lift', destinationField: 'lift', confidence: 1, required: true },
    { sourceHeader: 'Set #', destinationField: 'setNum', confidence: 1, required: true },
    { sourceHeader: 'Weight', destinationField: 'weight', confidence: 1, required: true },
    { sourceHeader: 'Reps', destinationField: 'reps', confidence: 1, required: true },
  ],
  preview: {
    creates: 1,
    updates: 0,
    skips: 1,
    unresolved: 0,
    deltas: [
      { key: 'squat-1', label: 'Squat 2026-01-01', kind: 'create', status: 'ok', rowIndex: 1 },
      { key: '__undated_2', label: 'Row 2 (no date)', kind: 'skip', status: 'undated', rowIndex: 2 },
    ],
  },
  ...importErrorList([]),
  assignEnabled: true,
};

const ASSIGN_FILE = () =>
  new File(['Date,Lift,Set #,Weight,Reps\n2026-01-01,Squat,1,200,5\n,Squat,1,200,5'], 'h.csv', { type: 'text/csv' });

const DRY_RUN_OK = {
  ok: true as const,
  data: { destination: 'lift-records' as const, created: 1, updated: 0, skipped: 1 },
};

async function toAssign(user: ReturnType<typeof userEvent.setup>) {
  await navigateToLiftRecordsReview(user, ASSIGN_FILE());
  await user.click(screen.getByRole('button', { name: 'Next' })); // Review → Assign
  await screen.findByRole('heading', { name: 'Assign your history to macrocycles' });
}

const nextButton = () => screen.getByRole('button', { name: 'Next' });

describe('ImportWizard Assign step (#1256)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPreview.mockResolvedValue(ASSIGN_PREVIEW);
    mockAssign.mockResolvedValue(assignRes());
    mockDryRun.mockResolvedValue(DRY_RUN_OK);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('imports a file with no number columns through Assign, with its undated rows and split count shown', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await navigateToLiftRecordsReview(user, ASSIGN_FILE());

    // No number errors at Review, and the undated row doesn't hold the incomplete-row gate.
    expect(screen.queryByText(/can't be imported as it stands/)).not.toBeInTheDocument();
    expect(nextButton()).toBeEnabled();
    await user.click(nextButton());

    await screen.findByRole('heading', { name: 'Assign your history to macrocycles' });
    expect(screen.getByText('Step 6 of 8 · Assign')).toBeInTheDocument();
    expect(mockAssign).toHaveBeenCalledWith('prog-1', expect.any(File), expect.objectContaining({ splitDest: true, today: expect.any(String) }));
    expect(screen.getByTestId('assign-undated')).toHaveTextContent('1 row has no date');
    expect(screen.getByTestId('assign-split')).toHaveTextContent('2 one-rep-max rows would change a training max. 1 is older');

    await user.click(nextButton()); // Assign → Preview
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun).toHaveBeenCalledWith(
      'prog-1',
      expect.any(File),
      'lift-records',
      expect.objectContaining({
        breakdown: {
          stretches: [
            { program: 'rpt', status: 'completed', statusChosen: false, dates: ['2026-01-01', '2026-01-03'] },
            { program: 'rpt', status: 'completed', statusChosen: false, dates: ['2026-02-01', '2026-02-03'] },
          ],
          excludedDates: [],
          nonCycleDates: [],
        },
        today: expect.any(String),
      }),
    );

    mockCommit.mockResolvedValue({ ok: true, data: { destination: 'lift-records', created: 1, updated: 0, skipped: 1, batchId: 'b1' } });
    await user.click(screen.getByRole('button', { name: 'Commit import' }));
    await screen.findByText('Import complete');
    expect(mockCommit.mock.calls[0]![3]).toEqual(mockDryRun.mock.calls[0]![3]);
  });

  // The total went from 7 to 8 once Assign was known (#3373), and each new step kept the last
  // one's scroll position, its heading out of view and unannounced (#3506).
  // spec: requirement-373
  it('gives no total until the kind is settled, then one that holds, and focuses each new step’s heading', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    expect(screen.getByText('Step 1 · Source')).toBeInTheDocument();
    // Opening the page leaves focus where it is.
    expect(screen.getByRole('heading', { name: 'Choose a file and program' })).not.toHaveFocus();

    await user.upload(screen.getByLabelText('CSV file'), ASSIGN_FILE());
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    expect(await screen.findByRole('heading', { name: 'What we found' })).toHaveFocus();
    expect(screen.getByText('Step 3 · Classify')).toBeInTheDocument();
    // The dots show only the steps reached, since their number is a total too.
    const dots = () => within(screen.getByRole('navigation', { name: 'Import progress' })).getAllByRole('listitem');
    expect(dots()).toHaveLength(3);

    await user.click(nextButton()); // Classify → Map
    expect(dots()).toHaveLength(8);
    expect(await screen.findByRole('heading', { name: 'Map columns' })).toHaveFocus();
    expect(screen.getByText('Step 4 of 8 · Map columns')).toBeInTheDocument();

    await user.click(nextButton()); // Map → Review
    expect(await screen.findByRole('heading', { name: 'Review' })).toHaveFocus();
    expect(screen.getByText('Step 5 of 8 · Review')).toBeInTheDocument();

    await user.click(nextButton()); // Review → Assign
    expect(await screen.findByRole('heading', { name: 'Assign your history to macrocycles' })).toHaveFocus();
    expect(screen.getByText('Step 6 of 8 · Assign')).toBeInTheDocument();

    await user.click(nextButton()); // Assign → Preview
    expect(await screen.findByRole('heading', { name: 'Preview changes' })).toHaveFocus();
    expect(screen.getByText('Step 7 of 8 · Preview')).toBeInTheDocument();

    mockCommit.mockResolvedValue({ ok: true, data: { destination: 'lift-records', created: 1, updated: 0, skipped: 1, batchId: 'b1' } });
    await user.click(screen.getByRole('button', { name: 'Commit import' }));
    expect(await screen.findByRole('heading', { name: 'Import complete' })).toHaveFocus();
    expect(screen.getByText('Step 8 of 8 · Done')).toBeInTheDocument();
  });

  // Analyzing has no heading, so going back from it looked like no step change at all (#3506).
  // spec: requirement-373
  it('returns focus to the heading when the analysis fails', async () => {
    const user = userEvent.setup();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockPreview.mockRejectedValueOnce(new Error('Analysis is unavailable'));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), ASSIGN_FILE());
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    expect(await screen.findByText('Analysis is unavailable')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Choose a file and program' })).toHaveFocus();
  });

  // Review said "(20250303)" where Assign said "Mar 3, 2025" (#3373). The label is core's own.
  // spec: requirement-373
  it('gives a Review row its date in the app’s date format', async () => {
    const user = userEvent.setup();
    const label = liftRecordLabel(
      { program: 'rpt', macrocycleNum: 1, workoutNum: 2, date: new Date('2025-03-03T00:00:00Z'), lift: 'squat', setNum: 1, weight: 300, reps: 5, notes: '' },
      new Map([['squat', 'Squat']]),
    );
    mockPreview.mockResolvedValue({
      ...LIFT_RECORDS_PREVIEW,
      preview: { creates: 1, updates: 0, skips: 0, unresolved: 0, deltas: [{ key: 'row-1', label, kind: 'create', after: '300 × 5' }] },
    });
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await navigateToLiftRecordsReview(user, ASSIGN_FILE());
    expect(await screen.findByText('Squat · macrocycle 1 workout 2 set 1 (Mar 3, 2025)')).toBeInTheDocument();
  });

  it('looks as it did with the step off: the number columns are required and there is no Assign step', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(LIFT_RECORDS_PREVIEW);
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), ASSIGN_FILE());
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await screen.findByText('Lift History');
    await user.click(nextButton()); // Classify → Map
    for (const header of ['Program', 'Cycle #', 'Workout #']) {
      const row = screen.getByLabelText(`Map column ${header}`).closest('tr')!;
      expect(within(row).getByLabelText('required')).toBeInTheDocument();
    }
    expect(screen.getByText('Step 4 of 7 · Map columns')).toBeInTheDocument();
    expect(screen.queryByLabelText('Assign')).not.toBeInTheDocument();
    await user.click(nextButton()); // Map → Review
    await user.click(nextButton()); // Review → Preview
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockAssign).not.toHaveBeenCalled();
    expect(mockDryRun.mock.calls[0]![3]).not.toHaveProperty('breakdown');
  });

  it('returns to Assign with a fresh grouping when the server rejects the breakdown', async () => {
    const user = userEvent.setup();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    // An opened stretch's id names another stretch in the fresh grouping, which starts closed.
    await user.click(screen.getAllByTestId('assign-settled')[0]!);

    // The notice lands in a live region that was there before the fresh grouping remounted the step.
    const region = screen.getByTestId('assign-notice');
    expect(region).toHaveAttribute('role', 'status');
    const fresh = assignRes({ stretches: [stretch(['2026-01-01', '2026-02-03'], { status: 'abandoned' })] });
    mockAssign.mockResolvedValueOnce(fresh);
    const mismatch = () => new ApiClientError('2026-02-04 is not in the file', 400, 'breakdown-mismatch');
    mockDryRun.mockRejectedValueOnce(mismatch());
    await user.click(nextButton());

    expect(await screen.findByText(/no longer matched these macrocycles/)).toBe(region);
    expect(screen.getByText('Step 6 of 8 · Assign')).toBeInTheDocument();
    expect(mockAssign).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('assign-summary')).toHaveTextContent('in 1 macrocycle.');
    expect(screen.getByTestId('assign-settled')).toHaveAttribute('aria-expanded', 'false');
    const heading = () => screen.getByRole('heading', { name: 'Assign your history to macrocycles' });
    await waitFor(() => expect(heading()).toHaveFocus());

    // The same at commit, from Preview into the region Preview already has.
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    const onPreview = screen.getByTestId('assign-notice');
    expect(onPreview).toBeEmptyDOMElement();
    mockCommit.mockRejectedValueOnce(mismatch());
    await user.click(screen.getByRole('button', { name: 'Commit import' }));
    expect(await screen.findByText(/no longer matched these macrocycles/)).toBe(onPreview);
    await waitFor(() => expect(heading()).toHaveFocus());
    expect(mockAssign).toHaveBeenCalledTimes(3);

    // A reload that fails leaves the lifter on Assign with its error, not on an emptied Preview,
    // and the refused grouping is gone: nothing to send until a reload works.
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    mockCommit.mockRejectedValueOnce(mismatch());
    mockAssign.mockRejectedValueOnce(new Error('Grouping is unavailable'));
    await user.click(screen.getByRole('button', { name: 'Commit import' }));
    expect(await screen.findByText('Grouping is unavailable')).toHaveAttribute('role', 'alert');
    expect(screen.getByText('Step 6 of 8 · Assign')).toBeInTheDocument();
    expect(screen.queryByTestId('assign-summary')).not.toBeInTheDocument();
    // No grouping came back, so there's no notice saying one did.
    expect(screen.getByTestId('assign-notice')).toBeEmptyDOMElement();
    expect(nextButton()).toBeDisabled();
    // Trying again fetches a fresh grouping.
    mockAssign.mockResolvedValueOnce(fresh);
    await user.click(screen.getByRole('button', { name: 'Group my workouts again' }));
    expect(await screen.findByTestId('assign-summary')).toHaveTextContent('in 1 macrocycle.');
    expect(screen.getByTestId('assign-notice')).toHaveTextContent(/no longer matched these macrocycles/);
    await waitFor(() => expect(heading()).toHaveFocus());
    expect(mockAssign).toHaveBeenCalledTimes(5);
    expect(nextButton()).toBeEnabled();
    // Going back from Preview leaves the notice behind: it isn't read again, and focus goes to the
    // heading, as on every step (#3506).
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByTestId('assign-summary')).toBeInTheDocument();
    expect(screen.getByTestId('assign-notice')).toBeEmptyDOMElement();
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it('keeps keyboard focus on what an edit changed, and opens a settled stretch from its own row', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(
      assignRes({
        stretches: [
          stretch(['2026-01-01', '2026-01-03']),
          stretch(['2026-01-10', '2026-01-12']),
          stretch(['2026-02-01', '2026-02-03', '2026-02-20']),
        ],
        lone: [
          { session: day('2026-01-20', ['Bench Press']), daysAfterPrevious: 8, daysBeforeNext: 12 },
          { session: day('2026-01-25', ['Bench Press']), daysAfterPrevious: 5, daysBeforeNext: 7 },
        ],
      }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    const [row] = screen.getAllByTestId('assign-settled');
    await user.click(row!);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: 'RPT from Jan 1, 2026' })).toBeInTheDocument();
    await user.click(row!);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(row).toHaveFocus();

    // Each of these removes the button pressed.
    await user.click(screen.getByRole('button', { name: /^Keep every break/ }));
    expect(screen.getByTestId('assign-decisions')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Join RPT from Feb 1, 2026 with the macrocycle before it' }));
    const joined = screen.getByRole('region', { name: 'RPT from Jan 10, 2026' });
    expect(joined).toHaveFocus();
    await user.click(within(joined).getByRole('button', { name: 'Split at largest gap: RPT from Jan 10, 2026' }));
    expect(screen.getByRole('region', { name: 'RPT from Jan 10, 2026' })).toHaveFocus();
    expect(screen.getByRole('region', { name: 'RPT from Feb 1, 2026' })).toBeInTheDocument();
  });

  it('offers an export’s unnumbered workout only the places that need no macrocycle', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(assignRes({ exported: true, unnumbered: [day('2026-01-20')] }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    const choices = screen.getByRole('group', { name: 'Workout on Jan 20, 2026 has no macrocycle number' });
    expect(within(choices).getAllByRole('button').map((b) => b.textContent)).toEqual(['As a non-cycle workout', 'Leave out']);
    await user.click(within(choices).getByRole('button', { name: 'Leave out the Jan 20, 2026 workout' }));
    expect(nextButton()).toBeEnabled();
  });

  it('keeps Assign edits while Review is unchanged, and discards them with a notice when rows change', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(assignRes({ stretches: [stretch(['2026-01-01', '2026-01-03'], { status: null })] }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    const status = screen.getByLabelText('Status for RPT from Jan 1, 2026');
    await user.selectOptions(status, 'abandoned');
    // Settling it doesn't collapse it under the lifter's focus.
    expect(status).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(nextButton());
    // Back at Assign, the settled stretch is collapsed to one line, with the edit kept.
    expect(await screen.findByTestId('assign-settled')).toHaveTextContent('Unfinished');
    expect(mockAssign).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Exclude Squat 2026-01-01' }));
    await user.click(nextButton());
    expect(await screen.findByText(/You changed rows at Review, so your changes here were discarded/)).toBeInTheDocument();
    expect(mockAssign).toHaveBeenCalledTimes(2);
    expect(mockAssign.mock.calls[1]![2]).toEqual(expect.objectContaining({ excludeKeys: ['__row_1'] }));
    expect(screen.getByLabelText('Status for RPT from Jan 1, 2026')).toHaveValue('');
  });

  it('blocks Continue while file numbers overlap, unless the file is an export', async () => {
    const user = userEvent.setup();
    const overlapping = [
      stretch(['2026-01-01', '2026-01-10'], { fileMacrocycleNum: 1, fileGroup: 'rpt' }),
      stretch(['2026-01-05', '2026-01-15'], { fileMacrocycleNum: 2, fileGroup: 'rpt' }),
    ];
    mockAssign.mockResolvedValueOnce(
      assignRes({ stretches: overlapping, conflicts: [{ kind: 'numbers-overlap', stretches: [0, 1] }] }),
    );
    const { unmount } = render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(screen.getByText('MACROCYCLES SHARE DATES')).toBeInTheDocument();
    expect(nextButton()).toBeDisabled();

    // Joining them clears the overlap, and the joined stretch's status is the lifter's to choose.
    await user.click(screen.getByRole('button', { name: 'Join RPT from Jan 5, 2026 with the macrocycle before it' }));
    await user.selectOptions(screen.getByLabelText('Status for RPT from Jan 1, 2026'), 'completed');
    expect(nextButton()).toBeEnabled();
    unmount();

    mockAssign.mockResolvedValueOnce(
      assignRes({ stretches: overlapping, exported: true, conflicts: [{ kind: 'numbers-overlap', stretches: [0, 1] }] }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(screen.queryByText('MACROCYCLES SHARE DATES')).not.toBeInTheDocument();
    expect(nextButton()).toBeEnabled();
  });

  it('lets a lone session become a non-cycle workout, which clears its flag and enables Continue', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(
      assignRes({ lone: [{ session: day('2026-01-20', ['Bench Press']), daysAfterPrevious: 17, daysBeforeNext: 12 }] }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('1 decision left');
    expect(nextButton()).toBeDisabled();

    const nonCycle = screen.getByRole('button', { name: 'Store the Jan 20, 2026 workout as a non-cycle workout' });
    await user.click(nonCycle);
    expect(nonCycle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('Nothing left to decide');
    expect(nextButton()).toBeEnabled();

    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[0]![3]).toEqual(
      expect.objectContaining({ breakdown: expect.objectContaining({ nonCycleDates: ['2026-01-20'] }) }),
    );
  });

  it('reports a failed mode=assign call through logClientError and stays at Review', async () => {
    const user = userEvent.setup();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('API 500 Internal Server Error');
    mockAssign.mockRejectedValueOnce(failure);
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await navigateToLiftRecordsReview(user, ASSIGN_FILE());
    await user.click(nextButton());

    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith('[client-mutation] assignImport failed', failure, { programId: 'prog-1' }),
    );
    expect(await screen.findByText(failure.message)).toBeInTheDocument();
    expect(screen.getByText('Step 5 of 8 · Review')).toBeInTheDocument();
  });

  // #1402: the owner's 2024 and 2025 logbooks hit this with rows dated 1969. The wizard showed
  // only "Validation failed" under the Review table, and the only way through was reading the raw
  // API response to learn which rows to exclude.
  it('lists the rows a refused mode=assign call named, instead of only its message', async () => {
    const user = userEvent.setup();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockAssign.mockRejectedValueOnce(
      new ApiClientError('Validation failed', 400, undefined, {
        message: 'Validation failed',
        ...importErrorList([
          {
            row: 565,
            field: 'date',
            code: 'date-invalid',
            message: 'Date 1969-12-31 must be after 1970-01-01 and no later than 2026-11-22',
          },
          { row: 566, field: 'date', code: 'date-invalid', message: 'Date 1969-12-31 must be after 1970-01-01 and no later than 2026-11-22' },
        ]),
      }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await navigateToLiftRecordsReview(user, ASSIGN_FILE());
    await user.click(nextButton());

    expect(
      await screen.findByText(
        /Row 565: Date 1969-12-31 must be after 1970-01-01 and no later than 2026-11-22/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Row 566: Date 1969-12-31/)).toBeInTheDocument();
    expect(screen.getByText(/These rows can't be grouped into macrocycles/)).toBeInTheDocument();
    // The top-level message adds nothing the list doesn't, so it isn't shown as well.
    expect(screen.queryByText('Validation failed')).not.toBeInTheDocument();
    expect(screen.getByText('Step 5 of 8 · Review')).toBeInTheDocument();
  });

  // #1402 review: the list is keyed to the preview that produced it, and it tells the lifter to
  // exclude those rows "above" — so clearPreviewRowState/resetFileState, which exist to drop
  // row-keyed state when the rows change, have to drop it too. Otherwise the next file (or the
  // next Google Sheets tab, via resetFileState) opens Review still naming the previous one's rows.
  it("drops a refused mode=assign call's rows once a new preview replaces the rows", async () => {
    const user = userEvent.setup();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockAssign.mockRejectedValueOnce(
      new ApiClientError('Validation failed', 400, undefined, {
        message: 'Validation failed',
        ...importErrorList([
          {
            row: 565,
            field: 'date',
            code: 'date-invalid',
            message: 'Date 1969-12-31 must be after 1970-01-01 and no later than 2026-11-22',
          },
        ]),
      }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await navigateToLiftRecordsReview(user, ASSIGN_FILE());
    await user.click(nextButton());
    expect(await screen.findByText(/Row 565: Date 1969-12-31/)).toBeInTheDocument();

    // Back to Source and on with a different file, which re-analyzes (#920's path).
    await user.click(screen.getByRole('button', { name: 'Back' })); // Review → Map columns
    await user.click(screen.getByRole('button', { name: 'Back' })); // Map columns → Classify
    await user.click(screen.getByRole('button', { name: 'Back' })); // Classify → Source
    await user.upload(
      screen.getByLabelText('CSV file'),
      new File(['Date,Lift,Set #,Weight,Reps\n2026-02-02,Squat,1,210,5\n'], 'next.csv', { type: 'text/csv' }),
    );
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await screen.findByText('Lift History');
    await user.click(nextButton()); // Classify → Map columns
    await user.click(nextButton()); // Map columns → Review

    expect(screen.getByText('Step 5 of 8 · Review')).toBeInTheDocument();
    expect(screen.queryByText(/Row 565: Date 1969-12-31/)).not.toBeInTheDocument();
    expect(screen.queryByText(/These rows can't be grouped into macrocycles/)).not.toBeInTheDocument();
  });
});

// ── Assign step: progressions of lifts outside a stretch's program (#1212) ───────

// #1454: an import into a template the lifter can't pick would otherwise go unmentioned.
describe('ImportWizard Assign: a program the lifter can’t pick (#1454)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPreview.mockResolvedValue(ASSIGN_PREVIEW);
    mockDryRun.mockResolvedValue(DRY_RUN_OK);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('names a destination whose catalog entry isn’t available, once', async () => {
    expect(CATALOG.find((p) => p.id === '531')?.available).toBe(false);
    mockAssign.mockResolvedValue(
      assignRes({ stretches: [stretch(['2026-01-01'], { program: '531' }), stretch(['2026-02-01'], { program: '531' })] }),
    );
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    const notes = screen.getAllByTestId('assign-unpickable');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toHaveTextContent(
      '5/3/1 isn’t offered on the Programs page, so it can’t become your active program. Its macrocycles are still listed under it in History, where this import can be undone.',
    );
  });

  it('says nothing about an unavailable template the lifter is already on', async () => {
    mockAssign.mockResolvedValue(assignRes({ stretches: [stretch(['2026-01-01'], { program: '531' })] }));
    const user = userEvent.setup();
    render(<ImportWizard programs={[...PROGRAMS, { id: '531', name: '5/3/1', isTemplate: true }]} customLifts={[]} />);
    await toAssign(user);

    expect(screen.queryByTestId('assign-unpickable')).not.toBeInTheDocument();
  });

  it('says nothing for a destination the lifter can pick', async () => {
    mockAssign.mockResolvedValue(assignRes());
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    expect(screen.queryByTestId('assign-unpickable')).not.toBeInTheDocument();
  });
});

describe('ImportWizard Assign lift progressions (#1212)', () => {
  // The second stretch has Face Pull, which RPT doesn't plan; its stored row is spelled `face-pull`.
  const LIFTS: AssignLift[] = [
    { name: 'Squat', metadataLift: 'Squat', programs: ['rpt'], progression: 'linear' },
    { name: 'Face Pull', metadataLift: 'face-pull', programs: [], progression: 'manual' },
  ];
  const withFacePull = () =>
    assignRes({
      stretches: [
        stretch(['2026-01-01', '2026-01-03']),
        stretch(['2026-02-01', '2026-02-03'], {
          matched: false,
          liftsOutsideProgram: ['Face Pull'],
          sessions: ['2026-02-01', '2026-02-03'].map((d) => day(d, ['Squat', 'Face Pull'])),
          reasons: { start: { kind: 'gap', days: 29 }, program: { kind: 'source' }, status: { kind: 'all-workouts-done' } },
        }),
      ],
      lifts: LIFTS,
    });
  const SECOND = 'RPT from Feb 1, 2026';
  const picker = () => screen.getByRole('combobox', { name: `Progression for Face Pull in ${SECOND}` });
  const confirm = () => screen.getByRole('button', { name: `Confirm the progression for Face Pull in ${SECOND}` });
  const metadata = (progression: LiftProgressionType): LiftMetadataResponse => ({
    lift: 'face-pull',
    muscleGroups: [],
    secondaryMuscleGroups: [],
    substitutions: [],
    foundational: false,
    progression,
    progressionIncrement: null,
    repsLow: null,
    repsHigh: null,
    demoUrl: null,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockPreview.mockResolvedValue(ASSIGN_PREVIEW);
    mockAssign.mockResolvedValue(withFacePull());
    mockDryRun.mockResolvedValue(DRY_RUN_OK);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists a lift the program doesn’t plan with its progression preselected, and holds the stretch until it’s confirmed', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    // A native select, found by its label, with the server's preselection; Squat is planned, so it isn't listed.
    expect(picker().tagName).toBe('SELECT');
    expect(picker()).toHaveValue('manual');
    expect(screen.queryByRole('combobox', { name: /Progression for Squat/ })).not.toBeInTheDocument();
    const card = screen.getByRole('region', { name: SECOND });
    expect(card).toHaveTextContent('Face Pull isn’t in RPT');

    // Not matched yet: the stretch stays open, it's a decision left, and Preview waits.
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('1 decision left before Preview.');
    expect(nextButton()).toBeDisabled();
    expect(screen.getAllByTestId('assign-settled')).toHaveLength(1);

    // Confirming the preselection saves nothing and settles the stretch.
    await user.click(confirm());
    expect(mockPatchLiftMetadata).not.toHaveBeenCalled();
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('Nothing left to decide.');
    expect(screen.getAllByTestId('assign-settled')).toHaveLength(2);
    expect(nextButton()).toBeEnabled();
  });

  it('saves a change to the lift’s own row, which confirms it', async () => {
    const user = userEvent.setup();
    mockPatchLiftMetadata.mockResolvedValue(metadata('double'));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    await user.selectOptions(picker(), 'double');
    expect(mockPatchLiftMetadata).toHaveBeenCalledWith('face-pull', { progression: 'double' });
    await waitFor(() => expect(screen.getByTestId('assign-decisions')).toHaveTextContent('Nothing left to decide.'));
    expect(nextButton()).toBeEnabled();
    // Settled, it stays open under the lifter's focus, with the saved value confirmed.
    expect(screen.getAllByTestId('assign-settled')[1]).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(picker()).toHaveFocus());
    expect(picker()).toHaveValue('double');
    expect(confirm()).toHaveAttribute('aria-pressed', 'true');
  });

  it('reports a failed save through logClientError, puts the old value back, and leaves the lift unconfirmed', async () => {
    const user = userEvent.setup();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('network down');
    mockPatchLiftMetadata.mockRejectedValue(failure);
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    await user.selectOptions(picker(), 'linear');
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the progression for Face Pull.');
    // No lift name in the context: the file's lift names are the lifter's data.
    expect(errorSpy).toHaveBeenCalledWith('[client-mutation] patchLiftMetadata failed', failure, { step: 'import-assign' });
    expect(picker()).toHaveValue('manual');
    expect(confirm()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('1 decision left before Preview.');
    expect(nextButton()).toBeDisabled();
  });

  it('holds Back and Next while a change to a confirmed lift saves, so a failure is still shown on the step', async () => {
    const user = userEvent.setup();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    let fail: (e: unknown) => void = () => {};
    mockPatchLiftMetadata.mockReturnValue(new Promise<LiftMetadataResponse>((_, reject) => (fail = reject)));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    const back = screen.getByRole('button', { name: 'Back' });

    // Confirmed, the step has nothing left to decide; a change then saves under it.
    await user.click(confirm());
    expect(nextButton()).toBeEnabled();
    await user.selectOptions(picker(), 'double');
    expect(nextButton()).toBeDisabled();
    expect(back).toBeDisabled();

    fail(new Error('network down'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the progression for Face Pull.');
    expect(picker()).toHaveValue('manual');
    expect(nextButton()).toBeEnabled();
    expect(back).toBeEnabled();
  });

  it('reports a failed save without the request path, which names the lift', async () => {
    const user = userEvent.setup();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockPatchLiftMetadata.mockRejectedValue(new ApiClientError('API 502 Bad Gateway for /lifts/face-pull/metadata', 502));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    await user.selectOptions(picker(), 'linear');
    await screen.findByRole('alert');
    const [, reported] = errorSpy.mock.calls.find(([prefix]) => prefix === '[client-mutation] patchLiftMetadata failed') ?? [];
    expect(reported).toBeInstanceOf(ApiClientError);
    expect(reported).toMatchObject({ status: 502 });
    expect((reported as Error).message).not.toMatch(/face-pull|lifts/i);
  });
});

// ── Assign step's LLM suggestions (#1174) ───────────────────────────────────────

describe('ImportWizard Assign suggestions (#1174)', () => {
  // Two stretches and a lone session between them, with suggestions on.
  const suggestingRes = (over: Partial<ImportAssignResponse> = {}) =>
    assignRes({
      stretches: [
        stretch(['2026-01-01', '2026-01-03', '2026-01-05']),
        stretch(['2026-02-01', '2026-02-03'], { reasons: { start: { kind: 'gap', days: 27 }, program: { kind: 'source' }, status: { kind: 'all-workouts-done' } } }),
      ],
      lone: [{ session: day('2026-01-20', ['Bench Press']), daysAfterPrevious: 15, daysBeforeNext: 12 }],
      programs: [
        { id: 'rpt', name: 'RPT', workouts: 24, weeks: 8 },
        { id: '5-3-1', name: 'Five Three One', workouts: 24, weeks: 12 },
      ],
      suggestions: { provider: 'qwen3:14b at localhost:11434' },
      ...over,
    });

  const ready = (over: Partial<Extract<ImportSuggestionsResponse, { status: 'ready' }>> = {}): ImportSuggestionsResponse => ({
    status: 'ready',
    provider: 'qwen3:14b at localhost:11434',
    notesSent: false,
    summarizedSessions: 0,
    suggestions: [],
    dropped: { malformed: 0, 'unknown-lift': 0, 'out-of-range': 0 },
    ...over,
  });

  /** A suggestions request the test answers when it chooses. */
  function deferredSuggest() {
    let answer: (r: ImportSuggestionsResponse) => void = () => undefined;
    mockSuggest.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    return (r: ImportSuggestionsResponse) => act(async () => answer(r));
  }

  const yes = () => screen.getByRole('button', { name: 'Yes, use suggestions' });
  const panel = () => screen.getByTestId('assign-suggestions');

  beforeEach(() => {
    jest.clearAllMocks();
    mockPreview.mockResolvedValue(ASSIGN_PREVIEW);
    mockAssign.mockResolvedValue(suggestingRes());
    mockDryRun.mockResolvedValue(DRY_RUN_OK);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows nothing and sends nothing when suggestions are off', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(suggestingRes({ suggestions: null }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(screen.queryByTestId('assign-suggestions')).not.toBeInTheDocument();
    expect(mockSuggest).not.toHaveBeenCalled();
  });

  it('asks first, with the provider, what is sent and notes off, and Continue works without an answer', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    expect(panel()).toHaveTextContent('Use suggestions from qwen3:14b at localhost:11434?');
    expect(panel()).toHaveTextContent('date, lift name, set number, weight and reps');
    expect(within(panel()).getByRole('checkbox', { name: /Include my workout notes/ })).not.toBeChecked();
    await waitFor(() => expect(yes()).toHaveFocus());
    expect(mockSuggest).not.toHaveBeenCalled();

    // Store the lone session so nothing is left to decide, then continue without answering.
    await user.click(screen.getByRole('button', { name: 'Store the Jan 20, 2026 workout as a non-cycle workout' }));
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockSuggest).not.toHaveBeenCalled();
  });

  it('sends nothing when the lifter declines', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(screen.getByRole('button', { name: 'Not this time' }));
    expect(panel()).toHaveTextContent('No suggestions for this import. Nothing was sent.');
    expect(mockSuggest).not.toHaveBeenCalled();
  });

  it('keeps the step complete while the request is out, and applies each kind of suggestion on Accept', async () => {
    const user = userEvent.setup();
    const answer = deferredSuggest();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    await user.click(within(panel()).getByRole('checkbox', { name: /Include my workout notes/ }));
    await user.click(yes());
    expect(mockSuggest).toHaveBeenCalledWith(
      'prog-1',
      expect.any(File),
      expect.objectContaining({ notes: true, splitDest: true, today: expect.any(String) }),
      expect.any(AbortSignal),
    );
    // Pending: the grouping is on screen and usable.
    expect(within(panel()).getByRole('status')).toHaveTextContent('Looking for suggestions. You can carry on');
    expect(screen.getByTestId('assign-summary')).toHaveTextContent('in 2 macrocycles.');

    await answer(
      ready({
        notesSent: true,
        suggestions: [
          { kind: 'boundary', action: 'add', date: '2026-01-03', reason: 'Weights dropped back here.' },
          { kind: 'lone', date: '2026-01-20', choice: 'non-cycle', reason: 'A one-off test day.' },
          { kind: 'note', from: '2026-01-01', to: '2026-01-05', text: 'Squat stalled for three sessions.' },
        ],
        dropped: { malformed: 1, 'unknown-lift': 2, 'out-of-range': 0 },
      }),
    );

    expect(panel()).toHaveTextContent('Suggestions only. Nothing changes unless you accept it.');
    expect(panel()).toHaveTextContent('Your notes were included.');
    expect(screen.getAllByTestId('assign-suggestion')).toHaveLength(3);
    expect(screen.getByTestId('assign-suggestions-dropped-malformed')).toHaveTextContent('1 other suggestion was dropped because it wasn’t readable.');
    expect(screen.getByTestId('assign-suggestions-dropped-unknown-lift')).toHaveTextContent(
      '2 other suggestions were dropped because they named lifts that aren’t in this file.',
    );
    expect(screen.queryByTestId('assign-suggestions-dropped-out-of-range')).not.toBeInTheDocument();

    // A note changes nothing, so it can only be dismissed.
    const note = screen.getAllByTestId('assign-suggestion')[2]!;
    expect(within(note).queryByRole('button', { name: /^Accept/ })).not.toBeInTheDocument();
    await user.click(within(note).getByRole('button', { name: 'Dismiss: Note on Jan 1, 2026 to Jan 5, 2026' }));
    expect(note).toHaveTextContent('Dismissed.');
    expect(note).toHaveFocus();

    const lone = screen.getByRole('button', { name: 'Store the Jan 20, 2026 workout as a non-cycle workout' });
    expect(lone).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByRole('button', { name: 'Accept: File the Jan 20, 2026 workout as a non-cycle workout' }));
    expect(lone).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Accept: Start a new macrocycle on Jan 3, 2026' }));
    expect(screen.getByTestId('assign-summary')).toHaveTextContent('in 3 macrocycles.');
    expect(screen.getAllByText('Accepted.')).toHaveLength(2);

    // The two halves of the split need a status; the rest is as accepted.
    await user.selectOptions(screen.getByLabelText('Status for RPT from Jan 1, 2026'), 'completed');
    await user.selectOptions(screen.getByLabelText('Status for RPT from Jan 3, 2026'), 'completed');
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[0]![3]).toEqual(
      expect.objectContaining({
        breakdown: {
          stretches: [
            { program: 'rpt', status: 'completed', statusChosen: true, dates: ['2026-01-01'] },
            { program: 'rpt', status: 'completed', statusChosen: true, dates: ['2026-01-03', '2026-01-05'] },
            { program: 'rpt', status: 'completed', statusChosen: false, dates: ['2026-02-01', '2026-02-03'] },
          ],
          excludedDates: [],
          nonCycleDates: ['2026-01-20'],
        },
      }),
    );
  });

  it('drops and counts suggestions the lifter’s edits made out of date while the request was out', async () => {
    const user = userEvent.setup();
    const answer = deferredSuggest();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(yes());

    // Join the two stretches while the request is pending.
    await user.click(screen.getByRole('button', { name: 'Join RPT from Feb 1, 2026 with the macrocycle before it' }));
    await answer(
      ready({
        suggestions: [
          { kind: 'boundary', action: 'remove', date: '2026-02-01', reason: 'One run.' },
          { kind: 'boundary', action: 'remove', date: '2026-02-01', reason: 'Still one run.' },
          { kind: 'lone', date: '2026-01-20', choice: 'exclude', reason: 'Not part of a run.' },
        ],
      }),
    );

    expect(screen.getAllByTestId('assign-suggestion')).toHaveLength(1);
    expect(screen.getByTestId('assign-suggestions-out-of-date')).toHaveTextContent(
      '2 suggestions were dropped because your changes left them out of date.',
    );
  });

  it('aborts the request when the lifter leaves the step, and asks again on return', async () => {
    const user = userEvent.setup();
    deferredSuggest();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(yes());
    const signal = mockSuggest.mock.calls[0]![3]!;
    expect(signal.aborted).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(signal.aborted).toBe(true);
    await user.click(nextButton());
    expect(await screen.findByRole('button', { name: 'Yes, use suggestions' })).toBeInTheDocument();
  });

  it('reuses a ready result for the same file and notes choice', async () => {
    const user = userEvent.setup();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSuggest.mockResolvedValue(ready({ suggestions: [{ kind: 'note', from: null, to: null, text: 'Squat stalled.' }] }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(yes());
    expect(await screen.findByText('Squat stalled.')).toBeInTheDocument();

    // A row excluded at Review and then included again is the same request, regrouped from
    // scratch, so the question is asked again and a yes doesn't resend.
    const regroupSameRequest = async () => {
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(screen.getByRole('button', { name: 'Exclude Squat 2026-01-01' }));
      await user.click(nextButton());
      await screen.findByRole('button', { name: 'Yes, use suggestions' });
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(screen.getByRole('button', { name: 'Re-include Squat 2026-01-01' }));
      await user.click(nextButton());
      await screen.findByRole('button', { name: 'Yes, use suggestions' });
    };
    await regroupSameRequest();
    expect(mockAssign).toHaveBeenCalledTimes(3);
    await user.click(yes());
    expect(await screen.findByText('Squat stalled.')).toBeInTheDocument();
    expect(mockSuggest).toHaveBeenCalledTimes(1);

    // The other notes choice is a different request.
    await regroupSameRequest();
    await user.click(within(panel()).getByRole('checkbox', { name: /Include my workout notes/ }));
    await user.click(yes());
    await screen.findByText('Squat stalled.');
    expect(mockSuggest).toHaveBeenCalledTimes(2);
  });

  it('asks the model again after a refused breakdown, since the reload can group the file differently', async () => {
    const user = userEvent.setup();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSuggest.mockResolvedValue(ready({ suggestions: [{ kind: 'note', from: null, to: null, text: 'Squat stalled.' }] }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(yes());
    expect(await screen.findByText('Squat stalled.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Store the Jan 20, 2026 workout as a non-cycle workout' }));
    mockDryRun.mockRejectedValueOnce(new ApiClientError('2026-02-04 is not in the file', 400, 'breakdown-mismatch'));
    await user.click(nextButton());
    await screen.findByText(/no longer matched these macrocycles/);
    expect(mockAssign).toHaveBeenCalledTimes(2);
    await user.click(yes());
    await screen.findByText('Squat stalled.');
    expect(mockSuggest).toHaveBeenCalledTimes(2);
  });

  it('reports a failed request through logClientError and says suggestions aren’t available', async () => {
    const user = userEvent.setup();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('API 502 Bad Gateway');
    mockSuggest.mockRejectedValueOnce(failure);
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(yes());

    expect(await within(panel()).findByText(/Suggestions aren’t available right now/)).toBeInTheDocument();
    expect(errorSpy).toHaveBeenCalledWith('[client-mutation] suggestImport failed', failure, { programId: 'prog-1' });
    // The step is unaffected.
    expect(screen.getByTestId('assign-summary')).toHaveTextContent('in 2 macrocycles.');
  });

  it('says when the hourly limit or the file’s size stopped the request', async () => {
    const user = userEvent.setup();
    mockSuggest.mockResolvedValueOnce({ status: 'limited', retryAfterMinutes: 12 });
    const { unmount } = render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(yes());
    expect(await within(panel()).findByText(/Try again in 12 minutes/)).toBeInTheDocument();
    unmount();

    mockSuggest.mockResolvedValueOnce({ status: 'too-large', sets: 1_800, limit: 1_300 });
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(yes());
    expect(await within(panel()).findByText(/1800 sets, over the 1300 a request can carry/)).toBeInTheDocument();
    // It says what the lifter can do about it (#1348).
    expect(within(panel()).getByRole('status')).toHaveTextContent(/Import a shorter range/);
  });
});

describe('ImportWizard Assign: continue the last run as current (#1180)', () => {
  const LAST = 'RPT from Feb 1, 2026';
  const offer = (over: Partial<NonNullable<ImportAssignResponse['continue']>> = {}): ImportAssignResponse['continue'] => ({
    stretch: 1,
    live: null,
    maxes: [
      { lift: 'Squat', name: 'Squat', current: 200, computed: 210 },
      { lift: 'Bench Press', name: 'Bench Press', current: null, computed: 150 },
      { lift: 'Deadlift', name: 'Deadlift', current: null, computed: null },
    ],
    ...over,
  });
  const continueBox = () => screen.getByRole('checkbox', { name: `Continue ${LAST} as my current macrocycle` });
  const maxGroup = (lift: string) => screen.getByRole('radiogroup', { name: `Training max for ${lift}` });

  beforeEach(() => {
    jest.clearAllMocks();
    mockPreview.mockResolvedValue(ASSIGN_PREVIEW);
    mockDryRun.mockResolvedValue(DRY_RUN_OK);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps each max by default, takes an entered value, locks the status, and sends the choice', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(assignRes({ continue: offer() }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    // Kept as history until the lifter chooses otherwise.
    expect(continueBox()).not.toBeChecked();
    expect(screen.queryByRole('radiogroup', { name: /Training max for/ })).not.toBeInTheDocument();
    await user.click(continueBox());

    // Keep is the default; a lift with no max to keep starts on its computed value, else on a value to enter.
    expect(within(maxGroup('Squat')).getByRole('radio', { name: 'Keep current (200)' })).toBeChecked();
    expect(within(maxGroup('Bench Press')).getByRole('radio', { name: 'Keep current (none)' })).toBeDisabled();
    expect(within(maxGroup('Bench Press')).getByRole('radio', { name: 'Use computed (150)' })).toBeChecked();
    expect(within(maxGroup('Deadlift')).getByRole('radio', { name: 'Enter a value' })).toBeChecked();
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('1 decision left before Preview.');
    expect(nextButton()).toBeDisabled();

    // The continued run's status is locked in progress.
    const [, lastRow] = screen.getAllByTestId('assign-settled');
    if (!lastRow) throw new Error('expected the last run settled');
    expect(lastRow).toHaveTextContent('In progress');
    await user.click(lastRow);
    const status = screen.getByLabelText(`Status for ${LAST}`);
    expect(status).toBeDisabled();
    expect(status).toHaveValue('in-progress');

    await user.click(screen.getByRole('spinbutton', { name: 'New training max for Deadlift' }));
    await user.paste('315');
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('Nothing left to decide.');
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[0]![3]).toEqual(
      expect.objectContaining({
        breakdown: expect.objectContaining({
          stretches: [
            expect.objectContaining({ status: 'completed' }),
            expect.objectContaining({ status: 'in-progress', statusChosen: false }),
          ],
          continue: {
            stretch: 1,
            maxes: [
              { lift: 'Bench Press', weight: 150 },
              { lift: 'Deadlift', weight: 315 },
            ],
          },
        }),
      }),
    );
  });

  it('blocks Next until the lifter agrees to end the live macrocycle, showing its set count', async () => {
    const user = userEvent.setup();
    const live = { id: 'm-live', macrocycleNum: 3, sets: 12 };
    mockAssign.mockResolvedValue(
      assignRes({ continue: offer({ live, maxes: [{ lift: 'Squat', name: 'Squat', current: 200, computed: null }] }) }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(nextButton()).toBeEnabled();
    await user.click(continueBox());

    const agree = screen.getByRole('checkbox', { name: /End macrocycle 3, your current one in this program, which holds 12 sets/ });
    expect(agree).not.toBeChecked();
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('1 decision left before Preview.');
    expect(nextButton()).toBeDisabled();

    await user.click(agree);
    expect(nextButton()).toBeEnabled();
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[0]![3]).toEqual(
      expect.objectContaining({
        breakdown: expect.objectContaining({ continue: { stretch: 1, endLive: 'm-live', maxes: [] } }),
      }),
    );
  });

  it('asks to remove a live macrocycle with no sets, rather than end it (#1354)', async () => {
    const user = userEvent.setup();
    const live = { id: 'm-empty', macrocycleNum: 4, sets: 0 };
    mockAssign.mockResolvedValue(
      assignRes({ continue: offer({ live, maxes: [{ lift: 'Squat', name: 'Squat', current: 200, computed: null }] }) }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(continueBox());

    expect(screen.queryByRole('checkbox', { name: /End macrocycle 4/ })).not.toBeInTheDocument();
    const agree = screen.getByRole('checkbox', {
      name: /Remove macrocycle 4, your current one in this program, which holds no sets\. Undoing the import brings it back\./,
    });
    expect(nextButton()).toBeDisabled();
    await user.click(agree);
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[0]?.[3]).toEqual(
      expect.objectContaining({
        breakdown: expect.objectContaining({ continue: { stretch: 1, removeLive: 'm-empty', maxes: [] } }),
      }),
    );
  });

  it('withdraws the offer once the run it was for changes', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(assignRes({ continue: offer() }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(continueBox());
    // Joining the last run into the one before it makes a different run, which the offer wasn't for.
    await user.click(screen.getByRole('button', { name: `Join ${LAST} with the macrocycle before it` }));
    expect(screen.queryByRole('checkbox', { name: /as my current macrocycle/ })).not.toBeInTheDocument();
    // The joined run's status is the lifter's again.
    await user.selectOptions(screen.getByLabelText('Status for RPT from Jan 1, 2026'), 'completed');
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[0]![3]).toEqual(
      expect.objectContaining({ breakdown: expect.not.objectContaining({ continue: expect.anything() }) }),
    );
  });

  it('marks an empty max value invalid and says what it needs', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(assignRes({ continue: offer() }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(continueBox());

    const input = screen.getByRole('spinbutton', { name: 'New training max for Deadlift' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a training max above 0.');
    await user.click(input);
    await user.paste('315');
    expect(input).toHaveAttribute('aria-invalid', 'false');
  });

  it('groups again when the server refuses the continue, saying why', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(assignRes({ continue: offer({ maxes: [{ lift: 'Squat', name: 'Squat', current: 200, computed: null }] }) }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(continueBox());

    mockDryRun.mockRejectedValueOnce(new ApiClientError('A set was logged since', 400, 'continue-refused'));
    await user.click(nextButton());

    expect(await screen.findByTestId('assign-notice')).toHaveTextContent(/continuing your last run was checked again/);
    expect(screen.getByText('Step 6 of 8 · Assign')).toBeInTheDocument();
    expect(mockAssign).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Assign your history to macrocycles' })).toHaveFocus());
  });
});

describe('ImportWizard Assign: replace stored history (#1182)', () => {
  const ALL = { sets: 40, macrocycles: 3, current: 1, shortened: 0 };
  const IMPORTED = { sets: 30, macrocycles: 2, current: 0, shortened: 0 };
  const RANGE = { sets: 6, macrocycles: 0, current: 0, shortened: 1 };
  const ALL_TEXT = 'Removes 40 sets and 3 macrocycles, one of them your current macrocycle.';
  const IMPORTED_TEXT = 'Removes 30 sets and 2 macrocycles.';
  const RANGE_TEXT = 'Removes 6 sets and 0 macrocycles. Shortens 1 macrocycle at the range’s edges.';
  const addRadio = () => screen.getByRole('radio', { name: 'Add this import to my stored history' });
  const replaceRadio = () => screen.getByRole('radio', { name: 'Replace stored history with this import' });
  const scope = (label: string) => screen.getByRole('radio', { name: new RegExp(`^${label}`) });
  const confirmBox = () => screen.getByRole('checkbox', { name: 'Replace this stored history' });
  const counts = () => screen.getByTestId('overwrite-counts');
  const decisions = () => screen.getByTestId('assign-decisions');
  const enterRange = (from: string, to: string) => {
    fireEvent.change(screen.getByLabelText('From'), { target: { value: from } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: to } });
  };
  // A range is read once its days settle, so its waits allow for that delay and a slow re-render.
  const afterRangeDelay = { timeout: RANGE_COUNT_DELAY_MS + 5000 };

  beforeEach(() => {
    jest.clearAllMocks();
    mockPreview.mockResolvedValue(ASSIGN_PREVIEW);
    mockAssign.mockResolvedValue(assignRes());
    mockDryRun.mockResolvedValue(DRY_RUN_OK);
    mockOverwriteCounts.mockResolvedValue({ all: ALL, imported: IMPORTED });
    mockRangeCounts.mockResolvedValue(RANGE);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('adds to stored history by default, reads no counts, and sends no overwrite', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);

    expect(addRadio()).toBeChecked();
    expect(replaceRadio()).not.toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Replace this stored history' })).not.toBeInTheDocument();
    expect(decisions()).toHaveTextContent('Nothing left to decide.');
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[0]?.[3]?.breakdown).not.toHaveProperty('overwrite');
    expect(mockOverwriteCounts).not.toHaveBeenCalled();
    expect(mockRangeCounts).not.toHaveBeenCalled();
  });

  it('shows what each scope removes once Replace is picked, and counts a range once its days settle', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(replaceRadio());

    expect(scope('All history')).toBeChecked();
    await waitFor(() => expect(counts()).toHaveTextContent(ALL_TEXT));
    expect(mockOverwriteCounts).toHaveBeenCalledWith('prog-1');
    expect(scope('All history')).toHaveAccessibleName(`All history: ${ALL_TEXT}`);
    expect(scope('All imported history')).toHaveAccessibleName(`All imported history: ${IMPORTED_TEXT}`);

    await user.click(scope('A date range'));
    expect(counts()).toHaveTextContent('Enter the first and last day to replace.');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } });
    // Two valid days in quick succession, as typing a year gives: only the last is counted.
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-02-02' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-02-28' } });
    expect(mockRangeCounts).not.toHaveBeenCalled();
    await waitFor(() => expect(counts()).toHaveTextContent(RANGE_TEXT), afterRangeDelay);
    expect(mockRangeCounts).toHaveBeenCalledTimes(1);
    expect(mockRangeCounts).toHaveBeenCalledWith('prog-1', '2026-01-01', '2026-02-28');
    expect(mockOverwriteCounts).toHaveBeenCalledTimes(1);
  });

  it('says when the scopes can’t be counted, reports it, and counts them again on request', async () => {
    const user = userEvent.setup();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = new Error('Counting is unavailable');
    mockOverwriteCounts.mockRejectedValueOnce(failure);
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(replaceRadio());

    await waitFor(() => expect(counts()).toHaveTextContent('We couldn’t count what your stored history holds.'));
    expect(errorSpy).toHaveBeenCalledWith('[client-mutation] fetchOverwriteCounts failed', failure, { programId: 'prog-1' });
    expect(nextButton()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Count again' }));
    await waitFor(() => expect(counts()).toHaveTextContent(ALL_TEXT));
  });

  it('holds Preview until the lifter confirms the counts, asks again when the scope changes, and sends both', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(replaceRadio());

    expect(decisions()).toHaveTextContent('1 decision left before Preview.');
    expect(nextButton()).toBeDisabled();
    await user.click(await screen.findByRole('checkbox', { name: 'Replace this stored history' }));
    expect(decisions()).toHaveTextContent('Nothing left to decide.');

    // A different scope removes something else, so it's confirmed afresh.
    await user.click(scope('All imported history'));
    expect(confirmBox()).not.toBeChecked();
    expect(nextButton()).toBeDisabled();
    await user.click(confirmBox());

    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[0]?.[3]).toEqual(
      expect.objectContaining({
        breakdown: expect.objectContaining({ overwrite: { scope: { kind: 'imported' }, counts: IMPORTED } }),
      }),
    );
  });

  it('sends a range with its days', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(replaceRadio());
    await user.click(scope('A date range'));
    enterRange('2026-01-01', '2026-02-28');
    await waitFor(() => expect(counts()).toHaveTextContent(RANGE_TEXT), afterRangeDelay);
    await user.click(confirmBox());

    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[0]?.[3]).toEqual(
      expect.objectContaining({
        breakdown: expect.objectContaining({
          overwrite: { scope: { kind: 'range', from: '2026-01-01', to: '2026-02-28' }, counts: RANGE },
        }),
      }),
    );
  });

  it('keeps the grouping and asks again with the new counts, in the scope labels too, when stored history changed', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(replaceRadio());
    await user.click(await screen.findByRole('checkbox', { name: 'Replace this stored history' }));

    const now = { ...ALL, sets: 41 };
    const importedNow = { ...IMPORTED, sets: 31 };
    mockOverwriteCounts.mockResolvedValue({ all: now, imported: importedNow });
    mockDryRun.mockRejectedValueOnce(
      new ApiClientError('Your stored history has changed', 409, 'overwrite-counts-changed', { counts: now }),
    );
    await user.click(nextButton());

    expect(await screen.findByTestId('assign-notice')).toHaveTextContent(/stored history changed since you confirmed/);
    expect(screen.getByText('Step 6 of 8 · Assign')).toBeInTheDocument();
    expect(mockAssign).toHaveBeenCalledTimes(1);
    expect(counts()).toHaveTextContent('Removes 41 sets and 3 macrocycles');
    // The labels are read again, so switching scope shows what's stored now.
    await waitFor(() => expect(scope('All imported history')).toHaveAccessibleName(/Removes 31 sets/));
    expect(scope('All history')).toHaveAccessibleName(/Removes 41 sets/);
    expect(confirmBox()).not.toBeChecked();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Assign your history to macrocycles' })).toHaveFocus());

    await user.click(confirmBox());
    await user.click(nextButton());
    await screen.findByRole('heading', { name: 'Preview changes' });
    expect(mockDryRun.mock.calls[1]?.[3]).toEqual(
      expect.objectContaining({ breakdown: expect.objectContaining({ overwrite: { scope: { kind: 'all' }, counts: now } }) }),
    );
  });

  it('says when a range can’t be counted, reports it, and counts it again on request', async () => {
    const user = userEvent.setup();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = new Error('Counting is unavailable');
    mockRangeCounts.mockRejectedValueOnce(failure);
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(replaceRadio());
    await user.click(scope('A date range'));
    enterRange('2026-01-01', '2026-02-28');

    await waitFor(() => expect(counts()).toHaveTextContent('We couldn’t count what this range holds.'), afterRangeDelay);
    expect(errorSpy).toHaveBeenCalledWith('[client-mutation] fetchOverwriteRangeCounts failed', failure, { programId: 'prog-1' });
    expect(screen.queryByRole('checkbox', { name: 'Replace this stored history' })).not.toBeInTheDocument();
    expect(nextButton()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Count again' }));
    await waitFor(() => expect(counts()).toHaveTextContent(RANGE_TEXT));
    expect(mockRangeCounts).toHaveBeenCalledTimes(2);
  });

  it('drops a range’s failure once its days change, and counts the new days once', async () => {
    const user = userEvent.setup();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockRangeCounts.mockRejectedValueOnce(new Error('Counting is unavailable'));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(replaceRadio());
    await user.click(scope('A date range'));
    enterRange('2026-01-01', '2026-02-28');
    await waitFor(() => expect(counts()).toHaveTextContent('We couldn’t count what this range holds.'), afterRangeDelay);

    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-03-31' } });
    expect(counts()).toHaveTextContent('Counting what this range holds…');
    expect(screen.queryByRole('button', { name: 'Count again' })).not.toBeInTheDocument();
    await waitFor(() => expect(counts()).toHaveTextContent(RANGE_TEXT), afterRangeDelay);
    expect(mockRangeCounts).toHaveBeenCalledTimes(2);
    expect(mockRangeCounts).toHaveBeenLastCalledWith('prog-1', '2026-01-01', '2026-03-31');
  });

  it('keeps a confirmation made while the scopes are read again, when their counts match it', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(replaceRadio());
    await user.click(await screen.findByRole('checkbox', { name: 'Replace this stored history' }));

    const now = { ...ALL, sets: 41 };
    let answer: (value: { all: typeof now; imported: typeof IMPORTED }) => void = () => undefined;
    mockOverwriteCounts.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    mockDryRun.mockRejectedValueOnce(
      new ApiClientError('Your stored history has changed', 409, 'overwrite-counts-changed', { counts: now }),
    );
    await user.click(nextButton());
    await screen.findByTestId('assign-notice');
    await waitFor(() => expect(mockOverwriteCounts).toHaveBeenCalledTimes(2));

    // Confirmed before the labels come back, which then agree with what was confirmed.
    await user.click(confirmBox());
    await act(async () => answer({ all: now, imported: IMPORTED }));
    expect(scope('All history')).toHaveAccessibleName(/Removes 41 sets/);
    expect(confirmBox()).toBeChecked();
    expect(nextButton()).toBeEnabled();
  });
});

// The owner's three yearly workbooks state a program spec with no Week column, and the 2024
// one states its drop as a per-set `Weight %` list. Both got stuck at Map columns (#1401).
// The mappings come from the real `fuzzyColumnMapper`, not a hand-written fixture, so the two
// describes below fail if the server's required set and the wizard's field list disagree again.
const SPEC_2024_HEADERS = ['Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps',
  'AMRAP?', 'Warm-Up %', 'Weight %', 'Activation'];

const specCsv = (headers: string[]): File =>
  new File(
    [`${headers.join(',')}\n0,Squat,5,1,3,5,FALSE,0.5,"1,.95,.9",\n`],
    'spec.csv',
    { type: 'text/csv' },
  );

const specPreview = (headers: string[]): ImportPreviewResponse => ({
  classification: {
    type: 'program-spec',
    confidence: 0.95,
    bucket: 'high',
    reasons: ['Matched program-spec columns'],
    alternatives: [],
  },
  destination: 'program-spec',
  columnMappings: fuzzyColumnMapper(headers, 'program-spec'),
  preview: {
    creates: 1,
    updates: 0,
    skips: 0,
    unresolved: 0,
    deltas: [{ key: '1:0:squat', label: 'Squat', kind: 'create', after: '3x5' }],
  },
  ...importErrorList([]),
});

describe('ImportWizard program-spec Map columns (#1401)', () => {
  it('reaches Review with Next enabled for a spec with no Week column', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(specPreview(SPEC_2024_HEADERS));

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), specCsv(SPEC_2024_HEADERS));
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Program')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map columns

    await screen.findByRole('heading', { name: 'Map columns' });
    expect(
      screen.queryByText('Some required fields are not yet mapped. Assign them before continuing.'),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Next' })); // Map columns → Review
    await screen.findByRole('heading', { name: 'Review' });
    expect(screen.getByText('Step 5 of 7 · Review')).toBeInTheDocument();
  });

  // #1449's other known-good references: the 2025/2026 workbooks' row and the built-in RPT
  // fixture (packages/core/tests/fixtures/rpt_program_spec.csv) pass Map columns untouched.
  it.each([
    ['the 2025/2026 row', ['Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps', 'AMRAP?', 'Warm-Up %', 'WT Decrement %', 'Activation']],
    ['rpt_program_spec.csv', ['Week', 'Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps', 'AMRAP?', 'Warm-Up %', 'WT Decrement %', 'Activation']],
  ])('leaves Next enabled at Map columns for %s', async (_name, headers) => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(specPreview(headers));

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), specCsv(headers));
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Program')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map columns

    await screen.findByRole('heading', { name: 'Map columns' });
    expect(screen.queryByText(/Some required fields are not yet mapped/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  // The dropdown's field list once had no Weight % entry, so the only drop a lifter
  // could pick was WT Decrement % — and taking it renames the column, making the parser read
  // `1,.95,.9` as a single number and error every row. Weight % has to be offered as itself.
  it('offers Weight % as a destination for the drop column', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(specPreview(SPEC_2024_HEADERS));

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), specCsv(SPEC_2024_HEADERS));
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Program')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map columns

    const select = screen.getByLabelText('Map column Weight %') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toContain('weightPct');
    expect(select.value).toBe('weightPct');
  });
});

// An undo flags rows for more than one reason, and the lifter needs each one to know what to fix
// (#1795). The reasons below are the API's own wording (undo-import.ts, programGroups.ts).
describe('ImportWizard Done: why an undo flagged rows (#1795)', () => {
  const UPDATED = 'program-spec row updates cannot be undone automatically';
  const ALONE =
    'Week 2, offset 1: group A has only one lift. A group needs two or more: two make a superset, ' +
    'three or more a circuit. Undo deleted the rows grouped with it: edit the program to group it ' +
    'again or clear its group.';

  it('lists each reason, with its row count, under the program the rows are in', async () => {
    jest.clearAllMocks();
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(specPreview(SPEC_2024_HEADERS));
    mockDryRun.mockResolvedValue({
      ok: true,
      data: { destination: 'program-spec', created: 1, updated: 2, skipped: 0 },
    });
    mockCommit.mockResolvedValue({
      ok: true,
      data: { destination: 'program-spec', created: 1, updated: 2, skipped: 0, batchId: 'batch-1795' },
    });
    mockUndo.mockResolvedValue({
      batchId: 'batch-1795',
      restored: 1,
      removed: 0,
      skipped: 0,
      flagged: [
        { key: '1:0:squat:1', reason: UPDATED },
        { key: '1:0:bench-press:2', reason: UPDATED },
        { key: '2:1:barbell-row:1', reason: ALONE },
      ],
    });

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), specCsv(SPEC_2024_HEADERS));
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await user.click(await screen.findByRole('button', { name: 'Next' })); // Classify → Map columns
    await user.click(screen.getByRole('button', { name: 'Next' })); // Map columns → Review
    await screen.findByRole('heading', { name: 'Review' });
    await nextToPreview(user); // Review → Preview
    await user.click(await screen.findByRole('button', { name: 'Commit import' }));
    await user.click(await screen.findByRole('button', { name: 'Undo this import' }));

    const status = await screen.findByText('Undo complete: 1 restored, 3 flagged.');
    expect(status).toHaveAttribute('role', 'status');
    await waitFor(() => expect(status).toHaveFocus());
    expect(screen.getByText('Import undone')).toBeInTheDocument();
    expect(screen.queryByText('Import complete')).not.toBeInTheDocument();
    expect(screen.getByText('Left for you to check in My Program:')).toBeInTheDocument();
    expect(screen.getByText(`${UPDATED} (2 rows)`)).toBeInTheDocument();
    expect(screen.getByText(ALONE)).toBeInTheDocument();
    expect(screen.queryByText(/modified since import/)).not.toBeInTheDocument();
  });
});

// A required field the file has no column for gets a row of its own, and that row used to
// carry the same destination dropdown as every other: picking anything on it cleared the gate
// without supplying the column, and the choice was then dropped before the commit (#1442).
describe('ImportWizard Map columns: a required field the file has no column for (#1442)', () => {
  // The drop is required as one of `WT Decrement %` / `Weight %`, and this spec states it in a
  // column the mapper doesn't recognize — so saying which column holds it is the only way past.
  const SPEC_NO_DROP_HEADERS = ['Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps',
    'AMRAP?', 'Warm-Up %', 'Drop %', 'Activation'];

  const UNMAPPED_ALERT = 'Some required fields are not yet mapped. Assign them before continuing.';

  // These tests count `previewImport` calls, so each starts from a clean history.
  beforeEach(() => {
    jest.clearAllMocks();
  });

  async function reachMapColumns() {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(specPreview(SPEC_NO_DROP_HEADERS));

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), specCsv(SPEC_NO_DROP_HEADERS));
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Program')).toBeInTheDocument());
    await user.click(nextButton()); // Classify → Map columns
    await screen.findByRole('heading', { name: 'Map columns' });
    return user;
  }

  /** The one control on the row standing for a field the file has no column for. */
  const columnPickerFor = (label: string): HTMLSelectElement =>
    screen.getByLabelText<HTMLSelectElement>(`Column for ${label}`);

  it('offers the file’s own columns on that row, not destination fields', async () => {
    await reachMapColumns();

    expect(screen.getByText(UNMAPPED_ALERT)).toBeInTheDocument();
    expect(nextButton()).toBeDisabled();
    // A destination field picked here would supply no data and never reach the commit, so
    // the row must not offer one at all.
    expect([...columnPickerFor('WT Decrement %').options].map((o) => o.value))
      .toEqual(['', ...SPEC_NO_DROP_HEADERS]);
  });

  // The row stands for a field rather than a column, so the field has to be on screen: its
  // name is otherwise nowhere a lifter can read it.
  it('names the missing field in the row itself, not only in the control’s label', async () => {
    await reachMapColumns();

    const row = columnPickerFor('WT Decrement %').closest('tr') as HTMLElement;
    expect(within(row).getByText(/WT Decrement % — no match in CSV/)).toBeInTheDocument();
  });

  it('enables Next once a column in the file is named for the field', async () => {
    const user = await reachMapColumns();

    await user.selectOptions(columnPickerFor('WT Decrement %'), 'Drop %');

    expect(screen.queryByText(UNMAPPED_ALERT)).not.toBeInTheDocument();
    expect(nextButton()).toBeEnabled();
  });

  // "Required field not found in CSV" is still true of the file, but it is not what the row
  // means once a column has been named for it.
  it('says which column supplies the field once one is named', async () => {
    const user = await reachMapColumns();
    const row = columnPickerFor('WT Decrement %').closest('tr') as HTMLElement;

    expect(within(row).getByText('Required field not found in CSV')).toBeInTheDocument();

    await user.selectOptions(columnPickerFor('WT Decrement %'), 'Drop %');

    expect(within(row).getByText('Supplied by Drop %')).toBeInTheDocument();
    expect(within(row).queryByText('Required field not found in CSV')).not.toBeInTheDocument();
  });

  // A stand-in column feeds a different field from the one the row names, so saying only the
  // header would leave the lifter to work out why the row cleared.
  it('names the stand-in field when the drop arrives as Weight %', async () => {
    const user = await reachMapColumns();
    const row = columnPickerFor('WT Decrement %').closest('tr') as HTMLElement;

    await user.selectOptions(screen.getByLabelText('Map column Drop %'), 'weightPct');

    expect(within(row).getByText('Supplied by Drop % as Weight %')).toBeInTheDocument();
  });

  // A field goes to the column picked for it last (#1603), so the row has to show that one, and
  // offer back the column it took the field from.
  it('shows the column picked for the field last, and offers back the one it replaced', async () => {
    const user = await reachMapColumns();
    const row = columnPickerFor('WT Decrement %').closest('tr') as HTMLElement;

    await user.selectOptions(screen.getByLabelText('Map column Drop %'), 'wtDecrementPct');
    await user.selectOptions(screen.getByLabelText('Map column Activation'), 'wtDecrementPct');

    expect(columnPickerFor('WT Decrement %')).toHaveValue('Activation');
    expect(within(row).getByText('Supplied by Activation')).toBeInTheDocument();
    expect([...columnPickerFor('WT Decrement %').options].map((o) => o.value)).toContain('Drop %');
  });

  it('sends the named column to the server as a real override', async () => {
    const user = await reachMapColumns();

    await user.selectOptions(columnPickerFor('WT Decrement %'), 'Drop %');
    await user.click(nextButton()); // Map columns → Review
    await screen.findByRole('heading', { name: 'Review' });

    expect(mockPreview).toHaveBeenCalledTimes(2);
    expect(mockPreview.mock.calls[1]![3]).toEqual(
      expect.objectContaining({ overrides: { 'Drop %': 'wtDecrementPct' } }),
    );
  });

  // Only `Weight %` reads a per-set list, so a lifter whose drop column holds one has to map it
  // on the column's own row — which must clear the requirement the `WT Decrement %` row states.
  it('accepts the drop mapped to Weight % on the column’s own row', async () => {
    const user = await reachMapColumns();

    await user.selectOptions(screen.getByLabelText('Map column Drop %'), 'weightPct');

    expect(screen.queryByText(UNMAPPED_ALERT)).not.toBeInTheDocument();
    expect(nextButton()).toBeEnabled();
  });
});

// A file can lack more than one required field, and then the rows standing for them are the
// only thing telling the lifter which is which, and which columns are still free (#1442).
describe('ImportWizard Map columns: several required fields with no column (#1442)', () => {
  // Training maxes need a lift, a weight and a date, and this file states only the date —
  // so two rows stand for a missing field, with one spare column between them.
  const TM_HEADERS = ['Date Updated', 'Memo'];

  const tmCsv = (): File =>
    new File([`${TM_HEADERS.join(',')}\n2026-01-01,anything\n`], 'tm.csv', { type: 'text/csv' });

  const tmPreview = (): ImportPreviewResponse => ({
    classification: {
      type: 'training-maxes',
      confidence: 0.9,
      bucket: 'high',
      reasons: ['Matched training-max columns'],
      alternatives: [],
    },
    destination: 'training-maxes',
    columnMappings: fuzzyColumnMapper(TM_HEADERS, 'training-maxes'),
    preview: {
      creates: 1,
      updates: 0,
      skips: 0,
      unresolved: 0,
      deltas: [{ key: 'squat', label: 'squat', kind: 'create', after: '300' }],
    },
    ...importErrorList([]),
  });

  async function reachMapColumns() {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(tmPreview());

    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), tmCsv());
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Training Maxes')).toBeInTheDocument());
    await user.click(nextButton()); // Classify → Map columns
    await screen.findByRole('heading', { name: 'Map columns' });
    return user;
  }

  const columnPickerFor = (label: string): HTMLSelectElement =>
    screen.getByLabelText<HTMLSelectElement>(`Column for ${label}`);

  it('gives each missing field its own row, named', async () => {
    await reachMapColumns();

    expect(screen.getByText(/^Lift — no match in CSV$/)).toBeInTheDocument();
    expect(screen.getByText(/^Weight — no match in CSV$/)).toBeInTheDocument();
    expect(columnPickerFor('Lift')).not.toBe(columnPickerFor('Weight'));
  });

  // Both rows write to one override map keyed by header, so a column named on both would
  // leave only the later claim — emptying the first row with nothing said about it.
  it('stops offering a column once another row has claimed it', async () => {
    const user = await reachMapColumns();

    expect([...columnPickerFor('Weight').options].map((o) => o.value)).toEqual(['', ...TM_HEADERS]);

    await user.selectOptions(columnPickerFor('Lift'), 'Memo');

    expect([...columnPickerFor('Weight').options].map((o) => o.value)).toEqual(['', 'Date Updated']);
    // The claiming row keeps its own choice selectable, so it can still be changed back.
    expect([...columnPickerFor('Lift').options].map((o) => o.value)).toEqual(['', ...TM_HEADERS]);
    expect(columnPickerFor('Lift').value).toBe('Memo');
  });
});

// A program-spec, complexes or goal file's names the app doesn't know (#1575): Review lists each
// once with a box pre-filled with the catalog lift it most likely means, and the dry run and commit
// send the confirmed lift as `liftNames`, which the server applies to every row using the name.
describe('ImportWizard: names a program, complex or goal file uses that the app does not know (#1575)', () => {
  // Not `Incline Bench P.`: that is a catalog alias now (#1570), so the server knows it.
  const UNKNOWN = 'Incl. Bench P.';

  const programPreview: ImportPreviewResponse = {
    ...specPreview(SPEC_2024_HEADERS),
    preview: {
      creates: 2,
      updates: 0,
      skips: 0,
      unresolved: 0,
      deltas: [
        { key: '1:0:Squat:1', label: 'Squat', kind: 'create', after: '3x5', rowIndex: 1 },
        { key: `1:0:${UNKNOWN}:2`, label: UNKNOWN, kind: 'create', after: '3x8', rowIndex: 2 },
      ],
      unknownLifts: [{ spelling: UNKNOWN, keys: [`1:0:${UNKNOWN}:2`] }],
    },
  };
  const goalsPreview: ImportPreviewResponse = {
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
  const FILE = () => new File(['Lift\nSquat\n'], 'upload.csv', { type: 'text/csv' });

  async function toReview(user: ReturnType<typeof userEvent.setup>) {
    await user.upload(screen.getByLabelText('CSV file'), FILE());
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await user.click(await screen.findByRole('button', { name: 'Next' })); // Classify → Map
    await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
    await screen.findByRole('heading', { name: 'Review' });
  }

  async function commit(user: ReturnType<typeof userEvent.setup>) {
    await nextToPreview(user); // Review → Preview
    await user.click(await screen.findByRole('button', { name: 'Commit import' }));
    await waitFor(() => expect(mockCommit).toHaveBeenCalledTimes(1));
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchMissing.mockResolvedValue([]);
  });

  describe.each([
    ['program-spec', programPreview],
    ['strength-goals', goalsPreview],
  ] as const)('%s', (destination, preview) => {
    beforeEach(() => {
      mockPreview.mockResolvedValue(preview);
      mockDryRun.mockResolvedValue({ ok: true, data: { destination, created: 2, updated: 0, skipped: 0 } });
      mockCommit.mockResolvedValue({
        ok: true,
        data: { destination, created: 2, updated: 0, skipped: 0, batchId: 'batch-1575' },
      });
    });

    it('pre-fills a lift box with the suggested catalog lift, and commits the confirmed lift', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);

      const box = screen.getByLabelText(`Lift for ${UNKNOWN}`);
      expect(box).toHaveValue('Incline Bench Press');
      expect(box).toHaveAccessibleDescription('Suggested');
      await commit(user);

      expect(mockDryRun.mock.calls[0]?.[3]?.liftNames).toEqual({ [UNKNOWN]: 'Incline Bench Press' });
      expect(mockCommit.mock.calls[0]?.[3]).toMatchObject({
        liftNames: { [UNKNOWN]: 'Incline Bench Press' },
        rememberLifts: { [UNKNOWN]: 'Incline Bench Press' },
      });
    });

    it('commits the lift the lifter picks instead, and no alias once Remember is unticked', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);

      const box = screen.getByLabelText(`Lift for ${UNKNOWN}`);
      await user.clear(box);
      await user.click(box);
      await user.paste('Bench Press');
      expect(box).not.toHaveAccessibleDescription(/Suggested/);
      await user.click(screen.getByRole('checkbox', { name: `Remember "${UNKNOWN}" for future imports` }));
      await commit(user);

      expect(mockCommit.mock.calls[0]?.[3]?.liftNames).toEqual({ [UNKNOWN]: 'Bench Press' });
      expect(mockCommit.mock.calls[0]?.[3]?.rememberLifts).toBeUndefined();
    });

    it('holds Next while the name maps to no lift, until its rows are excluded', async () => {
      const user = userEvent.setup();
      render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
      await toReview(user);

      const box = screen.getByLabelText(`Lift for ${UNKNOWN}`);
      await user.clear(box);
      expect(box).toHaveAccessibleDescription('Pick a lift');
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
      await user.click(box);
      await user.paste('Incline Bench Prss');
      expect(box).toHaveAccessibleDescription('No lift matches');
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: `Exclude ${UNKNOWN}` }));
      expect(screen.queryByLabelText(`Lift for ${UNKNOWN}`)).not.toBeInTheDocument();
      await commit(user);
      expect(mockCommit.mock.calls[0]?.[3]?.liftNames).toBeUndefined();
    });
  });

  // A remapped column previews the file again, which clears the lift picked for a name and its
  // Remember box. The lifter is told, as for the other Review edits, but not about a suggestion
  // Review filled in itself.
  it('says a column remap cleared the lift picked for a name, and only one the lifter picked', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(programPreview);
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toReview(user);
    const remap = async (sets: string, reps: string) => {
      await user.click(screen.getByRole('button', { name: 'Back' })); // Review → Map
      await user.selectOptions(screen.getByLabelText('Map column Sets'), sets);
      await user.selectOptions(screen.getByLabelText('Map column Reps'), reps);
      await user.click(screen.getByRole('button', { name: 'Next' })); // Map → Review
      await waitFor(() => expect(screen.getByLabelText(`Lift for ${UNKNOWN}`)).toHaveValue('Incline Bench Press'));
    };

    await remap('reps', 'sets');
    expect(mockPreview).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/lift choices and weight edits were cleared/)).not.toBeInTheDocument();

    const box = screen.getByLabelText(`Lift for ${UNKNOWN}`);
    await user.clear(box);
    await user.click(box);
    await user.paste('Bench Press');
    await remap('sets', 'reps');
    expect(mockPreview).toHaveBeenCalledTimes(3);
    expect(screen.getByText(/lift choices and weight edits were cleared/)).toBeInTheDocument();
  });
});

describe('ImportWizard Assign step: stored placement (#1294)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPreview.mockResolvedValue(ASSIGN_PREVIEW);
    mockDryRun.mockResolvedValue(DRY_RUN_OK);
  });

  const withStored = (stored: AssignStretch['stored']) =>
    mockAssign.mockResolvedValue(
      assignRes({
        stretches: [
          stretch(['2026-01-01', '2026-01-03'], { stored }),
          stretch(['2026-02-01', '2026-02-03']),
        ],
      }),
    );

  it('says how many new workouts join which stored macrocycle', async () => {
    const user = userEvent.setup();
    withStored({ kind: 'joins', macrocycleNum: 3, newWorkouts: 4 });
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(screen.getAllByTestId('assign-settled')[0]).toHaveTextContent('4 new workouts join macrocycle 3');
    await user.click(screen.getAllByTestId('assign-settled')[0]!);
    expect(screen.getByRole('region', { name: /RPT/ })).toHaveTextContent('4 new workouts join macrocycle 3');
  });

  it('says a stretch is already imported and counts no decision for it', async () => {
    const user = userEvent.setup();
    withStored({ kind: 'already-imported' });
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(screen.getAllByTestId('assign-settled')[0]).toHaveTextContent('Already imported');
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('Nothing left to decide');
  });

  it('names each overlapped macrocycle by program and number', async () => {
    const user = userEvent.setup();
    withStored({
      kind: 'overlaps',
      macrocycles: [
        { program: 'rpt', macrocycleNum: 2 },
        { program: 'rpt', macrocycleNum: 4 },
      ],
    });
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    const row = screen.getAllByTestId('assign-settled')[0]!;
    expect(row).toHaveTextContent('RPT macrocycle 2, RPT macrocycle 4');
  });

  it('drops the joins text once the lifter moves the stretch start', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(
      assignRes({
        stretches: [
          stretch(['2026-01-01', '2026-01-03']),
          stretch(['2026-02-01', '2026-02-03', '2026-02-05'], {
            stored: { kind: 'joins', macrocycleNum: 3, newWorkouts: 3 },
          }),
        ],
      }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(screen.getByText(/3 new workouts join macrocycle 3/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Start RPT from Feb 1, 2026 one workout later/ }));
    expect(screen.queryByText(/join macrocycle 3/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/known once you preview/).length).toBeGreaterThan(0);
    // #1870: the changed stretch is announced as it now reads.
    expect(screen.getByTestId('assign-moved')).toHaveAttribute('role', 'status');
    expect(screen.getByTestId('assign-moved')).toHaveTextContent(
      /^RPT from Feb 3, 2026 now runs to Feb 5, 2026, 2 workouts\.( \w[\w ]*\.)? Where it meets stored macrocycles is known once you preview\.$/,
    );
    // Another edit ends the announcement, so it doesn't read as the boundary moving again.
    await user.selectOptions(screen.getByRole('combobox', { name: /Program for RPT from Feb 3, 2026/ }), 'rpt');
    expect(screen.getByTestId('assign-moved')).toBeEmptyDOMElement();
  });

  // #1870
  it('gives each stretch card a heading below the step heading', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(assignRes({ stretches: [stretch(['2026-01-01', '2026-01-03'])] }));
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(screen.getByRole('heading', { level: 2, name: 'Assign your history to macrocycles' })).toBeInTheDocument();
    // A settled stretch is a row until it is opened.
    await user.click(screen.getAllByTestId('assign-settled')[0] as HTMLElement);
    const cards = screen.getAllByRole('heading', { level: 3 });
    expect(cards.map((h) => h.textContent)).toContain('RPT · Jan 1, 2026 to Jan 3, 2026');
  });

  // #1870
  it('moves focus to the first open decision from the decisions count', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(
      assignRes({ lone: [{ session: day('2026-01-20', ['Bench Press']), daysAfterPrevious: 17, daysBeforeNext: 12 }] }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('1 decision left');

    await user.click(screen.getByRole('button', { name: 'Go to the first decision' }));
    const group = screen.getByRole('group', { name: 'One-lift workout on Jan 20, 2026, in a break' });
    expect(within(group).getAllByRole('button')[0]).toHaveFocus();

    // A decision counted but not marked: the button falls back to the count line.
    for (const el of document.querySelectorAll('[data-open-decision]')) el.removeAttribute('data-open-decision');
    await user.click(screen.getByRole('button', { name: 'Go to the first decision' }));
    expect(screen.getByTestId('assign-decisions')).toHaveFocus();
  });

  it('drops the joins text once the lifter gives the stretch another program', async () => {
    const user = userEvent.setup();
    mockAssign.mockResolvedValue(
      assignRes({
        stretches: [
          stretch(['2026-01-01', '2026-01-03'], { stored: { kind: 'joins', macrocycleNum: 3, newWorkouts: 2 } }),
          stretch(['2026-02-01', '2026-02-03']),
        ],
        programs: [
          { id: 'rpt', name: 'RPT', workouts: 24, weeks: 8 },
          { id: 'gzcl', name: 'GZCL', workouts: 24, weeks: 8 },
        ],
      }),
    );
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await toAssign(user);
    await user.click(screen.getAllByTestId('assign-settled')[0]!);
    expect(screen.getByRole('region', { name: /RPT/ })).toHaveTextContent('2 new workouts join macrocycle 3');
    await user.selectOptions(screen.getByRole('combobox', { name: /Program for RPT from Jan 1, 2026/ }), 'gzcl');
    expect(screen.queryByText(/join macrocycle 3/)).not.toBeInTheDocument();
    expect(screen.getByText(/known once you preview/)).toBeInTheDocument();
  });
});

// A program's Review rows sit under week headings, an excluded row says so, and Preview counts
// the excluded rows (#1948).
describe('ImportWizard program-spec Review readability (#1948)', () => {
  const twoWeeks: ImportPreviewResponse = {
    ...specPreview(SPEC_2024_HEADERS),
    preview: {
      creates: 3,
      updates: 0,
      skips: 0,
      unresolved: 0,
      deltas: [
        { key: '1:0:squat:1', label: 'Week 1, Day 1 · Squat (#1)', kind: 'create', after: '3×5', rowIndex: 1, week: 1 },
        { key: '1:1:squat:1', label: 'Week 1, Day 2 · Squat (#1)', kind: 'create', after: '3×5', rowIndex: 2, week: 1 },
        { key: '2:0:squat:1', label: 'Week 2, Day 1 · Squat (#1)', kind: 'create', after: '3×5', rowIndex: 3, week: 2 },
      ],
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchMissing.mockResolvedValue([]);
    mockDryRun.mockResolvedValue({
      ok: true,
      data: { destination: 'program-spec', created: 2, updated: 0, skipped: 0 },
    });
  });

  it('groups rows by week, names an excluded row, and counts it at Preview', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(twoWeeks);
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), specCsv(SPEC_2024_HEADERS));
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Program')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map columns
    await screen.findByRole('heading', { name: 'Map columns' });
    await user.click(screen.getByRole('button', { name: 'Next' })); // Map columns → Review
    await screen.findByRole('heading', { name: 'Review' });

    // One heading per week, above that week's rows.
    const weekHeadings = screen.getAllByRole('heading', { level: 3, name: /^Week \d$/ });
    expect(weekHeadings.map((h) => h.textContent)).toEqual(['Week 1', 'Week 2']);
    const rows = screen.getAllByRole('row').map((r) => r.textContent ?? '');
    expect(rows.findIndex((t) => t === 'Week 2')).toBeGreaterThan(rows.findIndex((t) => t.includes('Week 1, Day 2')));

    // The day keeps two Week 1 rows' controls apart.
    expect(screen.getByRole('button', { name: 'Exclude Week 1, Day 1 · Squat (#1)' })).toBeInTheDocument();
    expect(screen.getByTestId('review-excluded-note')).toHaveTextContent('');
    await user.click(screen.getByRole('button', { name: 'Exclude Week 1, Day 2 · Squat (#1)' }));
    const excludedRow = screen.getByRole('button', { name: 'Re-include Week 1, Day 2 · Squat (#1)' }).closest('tr');
    expect(excludedRow).toHaveTextContent('excluded');
    expect(screen.getByTestId('review-excluded-note')).toHaveTextContent('1 row is left out of this import.');

    await nextToPreview(user); // Review → Preview
    await screen.findByRole('heading', { name: 'Preview changes' });
    const counts = screen.getByTestId('import-counts');
    await waitFor(() => expect(counts).toHaveTextContent('1Excluded'));
    expect(screen.getByTestId('import-excluded-note')).toHaveTextContent('The row you excluded is left out.');
  });
});

describe('ImportWizard reachability and wording (#1964)', () => {
  it('says why Analyze is off with no program, and links to where one is chosen', () => {
    render(<ImportWizard programs={[]} customLifts={[]} />);
    expect(screen.getByText(/Analyze needs a program to import into/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Programs' })).toHaveAttribute('href', '/programs');
    expect(screen.getByText(/build your\s+own under My Programs/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Analyze' })).toBeDisabled();
  });

  it('gives each source radio a name and a value', () => {
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    expect(screen.getByRole('radio', { name: 'Upload a CSV' })).toHaveAttribute('value', 'file');
    expect(screen.getByRole('radio', { name: 'Google Sheets' })).toHaveAttribute('value', 'sheet');
  });

  it('names the required-field marker in the Map columns intro', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(
      screen.getByLabelText('CSV file'),
      new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', { type: 'text/csv' }),
    );
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Training Maxes')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Next' })); // Classify → Map
    expect(screen.getByText(/Required fields are marked with a red star/)).toBeInTheDocument();
  });

  it('links Done to where the imported training maxes are', async () => {
    const user = userEvent.setup();
    mockPreview.mockResolvedValue(TM_PREVIEW);
    mockCommit.mockResolvedValue({
      ok: true,
      data: { destination: 'training-maxes', created: 1, updated: 0, skipped: 0, batchId: 'batch-1964' },
    });
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await navigateToReview(user, new File(['Date Updated,Lift,Weight\n1/1/2026,Squat,300'], 'tm.csv', { type: 'text/csv' }));
    await nextToPreview(user); // Review → Preview
    await user.click(screen.getByRole('button', { name: 'Commit import' }));
    await waitFor(() => expect(screen.getByText('Import complete')).toBeInTheDocument());
    expect(screen.getByRole('link', { name: 'See them in Settings → Training Maxes' })).toHaveAttribute(
      'href',
      '/settings/training-maxes',
    );
    // The maxes are the chosen program's, and that page shows only the active program's.
    expect(screen.getByText(/^Training Maxes into /)).toBeInTheDocument();
    expect(screen.getByText(/That page shows your active program/)).toBeInTheDocument();
  });
});
