// Lightweight mock API server for Playwright E2E tests.
// Started by playwright.config.ts via webServer; Next.js is pointed at it via API_URL.
// No npm dependencies — plain Node.js http module only.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

/** Javorek's Barbell Complex 1 and 2 (#1818): `COMPLEX_CATALOG` in packages/core, as the API lists them. */
const JAVOREK_LIFTS = ['Upright Row', 'High-pull Snatch', 'Push Press', 'Good Morning', 'Barbell Row'];
// Compliance (#3339), copied because this file imports no packages: keep them in step with
// DEFAULT_COMPLIANCE_GOAL and SKIP_REASONS in packages/types, and isLegitimateSkipReason and the
// two-macrocycle recurrence rule (rule-333) in packages/core/src/compliance.
const DEFAULT_COMPLIANCE_GOAL = 90;
const SKIP_REASONS = ['injury', 'excessive_fatigue', 'illness', 'travel', 'schedule_conflict', 'other'];
const LEGITIMATE_SKIP_REASONS = new Set(['injury', 'excessive_fatigue', 'illness']);
const RECURRING_MACROCYCLES = 2;
const BUILT_IN_COMPLEXES = [
  ['javorek-1', 'Javorek Complex 1', 6],
  ['javorek-2', 'Javorek Complex 2', 3],
].map(([id, name, reps]) => ({
  id,
  name,
  components: JAVOREK_LIFTS.map((lift) => ({ lift, reps })),
  interval: null,
  trainingMax: null,
  createdAt: '2026-12-10T00:00:00.000Z',
  builtIn: true,
}));

// The API version prefix; must match API_PATH_PREFIX in packages/api-client (#1658).
const API_PATH_PREFIX = '/v1';

// ---------------------------------------------------------------------------
// Canned data
// ---------------------------------------------------------------------------

const MACROCYCLE_DASHBOARD = {
  program: '5-3-1',
  macrocycleNum: 1,
  macrocycleStartDate: '2025-01-06',
  currentWeekType: 'training',
  weeks: [
    {
      week: 1,
      completed: false,
      workouts: [
        { workoutNum: 1, date: '2025-01-06', skipped: false },
        { workoutNum: 2, date: '2025-01-08', skipped: false },
        { workoutNum: 3, date: '2025-01-10', skipped: false },
      ],
    },
  ],
  // Top-level per-workout metadata the Macrocycle Dashboard reads instead of a
  // per-workout fetch (issue #740). skippedWorkoutNums is filled from state below.
  dateOverrides: {},
  loggedDates: {},
  skippedWorkoutNums: [],
  completedWorkoutNums: [],
  // Each workout's lift overrides and logged set counts, for the weekly counts (#1019).
  liftOverrides: {},
  loggedSetCounts: [],
};

const WORKOUT = {
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  week: 1,
  // The day's offset, as the real API sends it (#1014), so e2e exercises the
  // same day resolution production does. Every PROGRAM_SPEC row is on offset 0.
  offset: 0,
  date: '2025-01-06',
  skipped: false,
  // Unlogged planned lifts carry no sets, as the real API sends them
  // (`toWorkoutResponse`): pages derive the plan from PROGRAM_SPEC (#1080).
  lifts: [
    { lift: 'Squat', planned: true, sets: [] },
    { lift: 'deadlift', planned: true, sets: [] },
  ],
};

// `activation` is the spec's own free-text column. Squat carries a real movement
// name so the timer's activation phase (#960) is exercised end to end; the other
// three keep the legacy `'none'` placeholder, which must produce no phase at all.
const PROGRAM_SPEC = [
  { week: 1, lift: 'Squat', order: 1, offset: 0, increment: 5, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'Hip Airplane' },
  { week: 1, lift: 'deadlift', order: 2, offset: 0, increment: 5, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'none' },
  { week: 1, lift: 'bench-press', order: 3, offset: 0, increment: 5, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'none' },
  { week: 1, lift: 'overhead-press', order: 4, offset: 0, increment: 5, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'none' },
];

// The complex /__reset?withComplex=true plans in workout 1 (#1496): deadlift and squat, whose
// training maxes come from INITIAL_TRAINING_MAXES, so squat (300) limits it.
const BEAR_COMPLEX = {
  id: 'complex-bear',
  name: 'Bear',
  components: [
    { lift: 'deadlift', reps: 1 },
    { lift: 'Squat', reps: 2 },
  ],
  interval: null,
  trainingMax: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};
const COMPLEX_SLOT = `complex:${BEAR_COMPLEX.id}`;

// The workout journey's bodyweight lift (#2119, /__reset?withJourney=true): every workout plans
// chin-ups after the program's lifts, from a total-load max of 220.
const CHIN_UP_SPEC_ROW = { week: 1, lift: 'chin-up', order: 6, offset: 0, increment: 5, sets: 3, reps: 5, amrap: true, warmUpPct: '', wtDecrementPct: 0, activation: 'none' };
const CHIN_UP_MAX = { lift: 'chin-up', weight: 220, unit: 'lbs', dateUpdated: '2025-01-01' };
const COMPLEX_SPEC_ROW = { week: 1, lift: COMPLEX_SLOT, order: 5, offset: 0, increment: 5, sets: 2, reps: 1, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: 'none' };

const TM_HISTORY = {
  entries: [
    { id: 'h1', lift: 'Squat', weight: 300, unit: 'lbs', date: '2025-01-01', isPR: false, source: 'test', goalMet: false },
    { id: 'h2', lift: 'bench-press', weight: 200, unit: 'lbs', date: '2025-01-01', isPR: false, source: 'test', goalMet: false },
    { id: 'h3', lift: 'deadlift', weight: 350, unit: 'lbs', date: '2025-01-01', isPR: false, source: 'test', goalMet: false },
    { id: 'h4', lift: 'overhead-press', weight: 135, unit: 'lbs', date: '2025-01-01', isPR: false, source: 'test', goalMet: false },
  ],
};

// GET /programs/:p/macrocycles (#1197): one imported macrocycle before the current one.
const MACROCYCLES = [
  { id: 'mc-1', macrocycleNum: 1, startDate: '2024-09-02', endDate: '2024-10-25', status: 'completed', origin: 'imported', current: false, unmatched: false },
  { id: 'mc-2', macrocycleNum: 2, startDate: '2025-01-06', endDate: null, status: 'in-progress', origin: 'live', current: true, unmatched: false },
];

const INITIAL_TRAINING_MAXES = [
  { lift: 'Squat', weight: 300, unit: 'lbs', dateUpdated: '2025-01-01' },
  { lift: 'bench-press', weight: 200, unit: 'lbs', dateUpdated: '2025-01-01' },
  { lift: 'deadlift', weight: 350, unit: 'lbs', dateUpdated: '2025-01-01' },
  { lift: 'overhead-press', weight: 135, unit: 'lbs', dateUpdated: '2025-01-01' },
];

const LIFT_RECORDS = [
  { id: 'r1', program: '5-3-1', macrocycleNum: 1, workoutNum: 1, date: '2025-01-06', lift: 'Squat', setNum: 1, weight: 195, reps: 5, notes: '' },
  { id: 'r2', program: '5-3-1', macrocycleNum: 1, workoutNum: 1, date: '2025-01-06', lift: 'deadlift', setNum: 1, weight: 230, reps: 5, notes: '' },
];

// Single source of truth for the #911 ambiguous-lift preview/commit scenario
// (withAmbiguousLift) — both the canned preview deltas and the commit branch's
// "are all rows resolved" check derive from this list, so growing it doesn't
// require a matching hand-edit at the commit branch too.
const AMBIGUOUS_LIFT_ROWS = [
  { rowIndex: 1, originalLift: 'Drag Curls' },
  { rowIndex: 2, originalLift: 'Drag Curls' },
];

// The Assign step (#1256). A file with no program, macrocycle or workout columns, which the
// step on doesn't ask for (#1253).
const ASSIGN_PREVIEW = {
  classification: { type: 'lift-records', confidence: 0.95, bucket: 'high', reasons: [], alternatives: [] },
  destination: 'lift-records',
  columnMappings: ['Date', 'Lift', 'Set #', 'Weight', 'Reps'].map((header, i) => ({
    sourceHeader: header,
    destinationField: ['date', 'lift', 'setNum', 'weight', 'reps'][i],
    confidence: 1,
    required: true,
  })),
  preview: {
    creates: 1,
    updates: 0,
    skips: 0,
    unresolved: 0,
    deltas: [{ key: 'squat-1', label: 'Squat', kind: 'create', status: 'ok', rowIndex: 1 }],
  },
  errors: [],
  assignEnabled: true,
};

// A long history: 30 macrocycles of three sessions, three weeks apart, with a one-lift
// session in each of the first 20 breaks. The first has no status, so it stays open; the
// rest are settled, so they collapse to one line.
const ASSIGN_DAY = (offset) => isoDay(new Date(Date.UTC(2024, 0, 1) + offset * 86400000));
const ASSIGN_RESPONSE = {
  importDate: '2026-11-13',
  sessions: 110,
  stretches: Array.from({ length: 30 }, (_, i) => {
    const dates = [0, 2, 4].map((d) => ASSIGN_DAY(i * 21 + d));
    return {
      program: 'rpt',
      matched: true,
      liftsOutsideProgram: [],
      candidateProgram: null,
      fileMacrocycleNum: null,
      fileGroup: null,
      stored: { kind: 'new' },
      startDate: dates[0],
      endDate: dates[2],
      // The first also has a lift RPT doesn't plan, for the lifter to confirm its progression (#1212).
      sessions: dates.map((date, n) => ({
        date,
        workoutNum: n + 1,
        lifts: i === 0 ? ['Squat', 'Bench Press', 'Face Pull'] : ['Squat', 'Bench Press'],
        sets: i === 0 ? 9 : 6,
      })),
      completedWorkouts: 3,
      expectedWorkouts: 24,
      status: i === 0 ? null : 'abandoned',
      fileStatus: null,
      reasons: {
        start: i === 0 ? { kind: 'first-session' } : { kind: 'gap', days: 17 },
        program: { kind: 'lifts', tiedWith: [], bySetOrder: false },
        status: i === 0 ? { kind: 'unmatched' } : { kind: 'next-is-restart' },
      },
    };
  }),
  lone: Array.from({ length: 20 }, (_, i) => ({
    session: { date: ASSIGN_DAY(i * 21 + 12), workoutNum: null, lifts: ['Bench Press'], sets: 3 },
    daysAfterPrevious: 8,
    daysBeforeNext: 9,
  })),
  nonCycle: [],
  unnumbered: [],
  conflicts: [],
  undatedRows: 0,
  exported: false,
  // A custom program's name, so the spec doesn't depend on the built-in catalog's wording.
  programs: [{ id: 'rpt', name: 'RPT', workouts: 24, weeks: 8 }],
  lifts: [
    { name: 'Squat', metadataLift: 'Squat', programs: ['rpt'], progression: 'linear' },
    { name: 'Bench Press', metadataLift: 'Bench Press', programs: ['rpt'], progression: 'linear' },
    { name: 'Face Pull', metadataLift: 'Face Pull', programs: [], progression: 'double' },
  ],
  // No LLM provider, so the step shows no suggestions question (#1174).
  suggestions: null,
  // No run to continue as current unless withContinue (#1180).
  continue: null,
};

// withContinue's offer (#1180): the last stretch continues as current, ending a live macrocycle
// with 12 sets. Squat has a max to keep; Bench Press has none and nothing computed, so it needs a value.
const CONTINUE_OFFER = {
  stretch: ASSIGN_RESPONSE.stretches.length - 1,
  live: { id: 'mc-live', macrocycleNum: 3, sets: 12 },
  maxes: [
    { lift: 'Squat', name: 'Squat', current: 200, computed: 210 },
    { lift: 'Bench Press', name: 'Bench Press', current: null, computed: null },
  ],
};

// Column mappings for the Google Sheets LIFT_RECORDS tab's preview (#1111) —
// every required lift-record field mapped, so MAP_COLUMNS lets the user continue.
const SHEET_LIFT_RECORD_MAPPINGS = [
  ['Program', 'program'],
  ['Cycle #', 'macrocycleNum'],
  ['Workout #', 'workoutNum'],
  ['Date', 'date'],
  ['Lift', 'lift'],
  ['Set #', 'setNum'],
  ['Weight', 'weight'],
  ['Reps', 'reps'],
].map(([sourceHeader, destinationField]) => ({ sourceHeader, destinationField, confidence: 1, required: true }));

// ---------------------------------------------------------------------------
// In-memory state (reset between tests via GET /__reset)
// ---------------------------------------------------------------------------

const NO_TRAINING_DATA = {
  liftRecords: 0,
  macrocycles: 0,
  macrocycleDashboards: 0,
  macrocycleScheduledWorkouts: 0,
  trainingMaxes: 0,
  trainingMaxHistory: 0,
  liftModificationMaxes: 0,
  workoutDateOverrides: 0,
  workoutSkipOverrides: 0,
  workoutLiftOverrides: 0,
  workoutEndMarks: 0,
  focusDayStates: 0,
  importBatches: 0,
};

const CUSTOM_PROGRAM = {
  id: 'cust-1',
  name: 'My Custom Program',
  description: null,
  baseTemplate: null,
  createdAt: '2026-01-01',
};

const GOOGLE_SHEET_LINKED = {
  configured: true,
  status: 'linked',
  spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/mock-sheet/edit',
  lastMirroredAt: '2026-11-22T15:30:00.000Z',
  syncFailed: false,
};

// The API's default when the lifter hasn't set one: 15 cm or 6 in, by length unit (#2272).
function midThighDistanceFor(state) {
  const lengthUnit = state.lengthUnit ?? (state.unit === 'kg' ? 'cm' : 'in');
  return state.midThighDistanceCm ?? (lengthUnit === 'cm' ? 15 : 15.24);
}

function createInitialState() {
  return {
    // GET /programs/:p/lift-records, and a PATCH's change to one (#1995), so a reload shows it.
    liftRecords: LIFT_RECORDS.map((r) => ({ ...r })),
    // PATCH /lifts/:lift/metadata, by lift, so GET reads a saved row back (#2293).
    liftMetadata: {},
    // /__reset?withLegacyHistory=true (#1995): macrocycle 1 is `legacy`, not `imported`, so History
    // offers its sets for editing.
    legacyHistory: false,
    // GET /programs/:p/lifts. /__reset?lifts=A&lifts=B serves those names instead: a spec passes
    // core's PICKER_LIFT_NAMES, which this mock can't import, to check every catalog lift (#2117).
    // By name, as the API serves them: these are PICKER_LIFT_NAMES' first five. Slugs here made the
    // Lift field's options read "bench-press (Bench Press)" and fill in the slug (#2328).
    liftCatalog: ['Squat', 'Bench Press', 'Deadlift', 'Overhead Press', 'Barbell Row'],
    noCurrentMacrocycle: false,
    // The length chosen for the current macrocycle when it started (#2675); undefined runs the
    // program's own.
    macrocycleLengthWeeks: undefined,
    // Starting the next macrocycle (#1862) moves the current one's number on.
    macrocycleNum: MACROCYCLE_DASHBOARD.macrocycleNum,
    // POST /programs/:p/switch changes it, as on the API, so History can be read after a switch (#1304).
    activeProgram: '5-3-1',
    // What Clear data would remove, and the backups it leaves (#1310). The end marks show the
    // finished-workout line Clear data lists (#2850, #2931).
    trainingDataCounts: { ...NO_TRAINING_DATA, liftRecords: 42, macrocycles: 2, trainingMaxes: 4, workoutEndMarks: 3 },
    snapshots: [],
    // /__reset?withClearError=true makes the clear fail with a 500.
    clearError: false,
    // The linked Google Sheet (#1433; not `googleSheet`, the #1111 import flag below). /__reset?googleSheet=linked|failed|unconfigured
    // starts it linked, linked with a failed last sync (#1444), or as an API with no Google client.
    sheetLink: { configured: true, status: 'unlinked', spreadsheetUrl: null, lastMirroredAt: null, syncFailed: false },
    trainingMaxes: structuredClone(INITIAL_TRAINING_MAXES),
    // Lifts with logged sets and no training max (#1246); /__reset?withMissingMax=true seeds one.
    missingMaxes: [],
    missingMaxDismissals: new Set(),
    strengthGoals: [],
    skippedWorkouts: new Map(), // workoutNum → { reason, reasonCode }, each as given, else undefined
    // The compliance goal (#3339), and whether GET /compliance has anything due:
    // /__reset?withNothingDue=true serves the empty quarter, which shows no dashboard line.
    complianceGoal: DEFAULT_COMPLIANCE_GOAL,
    nothingDue: false,
    // Workouts Finish workout or End workout marked ended (#2850, #2851).
    endedWorkouts: new Set(),
    // Dates workouts were rescheduled to, by workoutNum.
    dateOverrides: {},
    // The current macrocycle's weeks once a re-date has dated a custom program's workouts (#2239).
    scheduledWeeks: null,
    // 5-3-1's macrocycles, as History lists them. POST /macrocycles/next ends the current one (#2239).
    macrocycles: structuredClone(MACROCYCLES),
    workoutSchedule: null,
    defaultWeightIncrement: null,
    unit: null,
    defaultProgression: null,
    // Empty by default so the /programs page test still sees RPT as the only
    // program; the import test opts in via /__reset?withCustomProgram=true.
    customPrograms: [],
    // Each custom program's macrocycle length (#1552), which the summary list leaves out.
    customProgramLengths: new Map(),
    // Each saved custom program's rows, which GET /programs/custom/:id returns, so a spec can
    // reload a program the editor saved (#2067).
    customProgramSpecs: new Map(),
    // When true, the import preview response includes columnMappings with one
    // required field unmapped, to exercise the MAP_COLUMNS override flow.
    nonStandardColumns: false,
    // When true, an /import preview with no explicit destination returns the
    // low-confidence manual-picker shape, and destination=lift-records returns
    // a preview with one ambiguous lift row — exercises the #911 remap flow.
    ambiguousLift: false,
    // When true, a training-maxes preview reports `Squat` and `Back Squat` as one lift (#1135).
    spellingCollision: false,
    // When true, a strength-goals preview reports `Squat` and `Back Squat` as one lift (#1169).
    goalSpellingCollision: false,
    // Google Sheets import (#1111): googleSheet makes destination=lift-records
    // previews return the canned LIFT_RECORDS tab's preview; privateSheet makes the
    // workbook fetch answer like a sheet that is not link-shared.
    googleSheet: false,
    privateSheet: false,
    // The import's Assign step (#1256): withAssign makes any upload lift history with the
    // step on, and mode=assign return ASSIGN_RESPONSE's long file.
    assign: false,
    // With assign, mode=assign also offers to continue the last stretch as current (#1180).
    continueOffer: false,
    // An Assign commit's macrocycles and its batch (#1257), which History lists and undoes, and
    // the program they went into (#1300).
    assignedMacrocycles: [],
    assignedProgram: null,
    importBatches: [],
    // A training-maxes import Settings lists and undoes (#1405): /__reset?withTrainingMaxImport=true
    // seeds one that raised bench-press from 200 to 210.
    trainingMaxImport: null,
    // GET/POST /lifts/custom (#911) — a user's custom lifts.
    customLifts: [],
    // /lifts/complexes (#1495) — the user's barbell complexes, as stored (components without names).
    barbellComplexes: [],
    // Never reused, like focusSeq, so a complex created after a delete gets a fresh id.
    complexSeq: 0,
    // /lifts/groups (#1742) — the user's saved supersets and circuits, as stored (lifts without names).
    savedGroups: [],
    groupSeq: 0,
    // /proposed-additions (#2854) — the lifter's list of lifts they might add to a program.
    proposedAdditions: [],
    proposedSeq: 0,
    // /phases (#1563) — the user's diet and training phase stretches.
    phaseStretches: [],
    phaseSeq: 0,
    // /__reset?withComplex=true (#1496): workout 1 also plans COMPLEX_SLOT, and the sets logged in
    // it are kept here, as the API lists them under the slot (`toWorkoutResponse`).
    complexSlot: false,
    complexSets: [],
    // /programs/:p/day-groups (#1744): program-day groups, which the workout response applies to
    // the lifts of their day as `group` and `dayGroupId` unless a workout's `ungroup` override
    // (`ungrouped`, by workout number) takes one apart for that workout.
    dayGroups: [],
    dayGroupSeq: 0,
    ungrouped: {},
    // /__reset?withRowGroup=true (#1846): the program's rows plan squat and deadlift as row group
    // A, which a workout's `ungroup` override of `row-group:A` (in `ungrouped`) splits.
    rowGroup: false,
    // /__reset?withRowGroup=true&rowGroupTiming=cap:60 or =every:30:3 (#2066): the row group is
    // timed, a cap of so many seconds or a round every so many seconds for so many rounds.
    // =workrest:20:10:8 (#2150) times it work/rest, and with rowGroupLone=true only squat is in it.
    rowGroupTiming: undefined,
    rowGroupLifts: ['Squat', 'deadlift'],
    // Lifts and complex slots (`complex:<id>`) `add` overrides put on a workout, by workout number.
    addedLifts: {},
    // Lifts `remove` overrides take off a workout, by workout number (#2669).
    removedLifts: {},
    // /__reset?withGroups=true (#1744): the sets logged in workout 1's lifts are kept, with their
    // `setGroup`, and listed in the workout response as the API lists them, so a reload shows them.
    keepSets: false,
    keptSets: [],
    // Every set POST /lift-records logged, by id, so a PATCH of one the mock doesn't keep answers
    // with that set (#2262). Nothing lists them; a focus block's lifts progress from them (#2236).
    loggedRecords: new Map(),
    // A set POST /lift-records stored under its Idempotency-Key, by key: a resend under the same key
    // is answered with it, as the API's ADR-051 interceptor does (#2878).
    idempotentSets: new Map(),
    // /__reset?withJourney=true (#2119), for the workout journey: workouts also plan chin-ups from
    // CHIN_UP_MAX, each workout is on its own day of the dashboard, the sets logged in a workout are
    // kept (as withGroups), and every set logged in a workout is listed in History (`liftRecords`)
    // until its delete. The journey combines it with withComplex for workout 1's Bear complex.
    journey: false,
    // GET/POST /lifts/modifications (#1152) — the user's lift modifications, for every lift.
    liftModifications: [],
    // /programs/:p/modification-maxes (#1153) — own maxes. One list serves every program.
    modificationMaxes: [],
    // /focus/* (#1057) — the user's focus blocks and daily focus guide. Empty by default;
    // /__reset?withFocusBlocks=true seeds the setup page's set (#1057), and
    // withFocusBlocks=<YYYY-MM-DD> seeds the calendar's set around that day (#1059).
    focusBlocks: [],
    // /__reset?deloadWorkout=<N> (#2234): workout N plans focus blocks as a deload week does.
    deloadWorkout: null,
    focusGuide: { sets: 9, minutes: 20 },
    // Never reused, so an id created after a delete can't collide with a remaining one.
    focusSeq: 0,
    // Focus work (#1058). Off by default, so a workout reads as it does for a user
    // with no focus blocks; the focus spec opts in via /__reset?withFocus=true, and
    // withFocusError=true makes the plan endpoint fail.
    focus: false,
    focusError: false,
    // /__reset?withFocusSubstitute=true (#2539): the focus block's Lateral Raise is on the rule
    // for the workout's first planned lift, and does Cable Lateral Raise instead.
    focusSubstitute: false,
    // Saved focus day state, by workout number.
    focusDayStates: new Map(),
    // Non-cycle workouts (#1184): their sets, as the API's lift records under 'non-cycle'.
    nonCycleRecords: [],
    // The lifter's weigh-ins by date (#1629). Kept, so a refresh of the page reads back what a
    // spec saved, as the API would.
    bodyWeights: new Map(),
    // The lifter's other body measurements (#1866), by date, kind and side; kept like the weigh-ins.
    measurements: new Map(),
    // The length unit the lifter chose, or null to follow the weight unit, as the API does (#1865).
    lengthUnit: null,
    // The body-fat formula setting (#2072), null while unset.
    bodyFatFormula: null,
    // The mid-thigh distance in cm (#2272), null to use the default for the length unit.
    midThighDistanceCm: null,
    // Days before a phase starts that the Focus page suggests its block (#2478), null for the default.
    phaseSuggestionDays: null,
    // The physique explorer (#2276). With `physique` false the lifter has no measurements, so
    // GET /physique has no findings and every check lists what it is missing;
    // /__reset?withPhysique=true serves the measurements of PHYSIQUE_FIXTURE instead.
    physique: false,
    // The lifter's age and when it was set, null until set; the Physique settings as last sent,
    // null for every default.
    physiqueAge: null,
    physiqueAgeSetOn: null,
    physiqueSettings: null,
    // The maintenance range (#2874), as sent; null until set.
    maintenanceRange: null,
    timerSettings: null,
    // The lifter's equipment (#2287), null while no list is saved.
    equipment: null,
  };
}

const NON_CYCLE_MACROCYCLE_ID = 'mock-non-cycle-macrocycle';

function nonCycleWorkout(workoutNum) {
  const records = state.nonCycleRecords.filter((r) => r.workoutNum === workoutNum);
  if (records.length === 0) return null;
  return { workoutNum, date: records[0].date, macrocycleId: NON_CYCLE_MACROCYCLE_ID, records };
}

function nonCycleRecord(fields) {
  const { lift, date, workoutNum, setNum, occurrence } = fields;
  return {
    id: `non-cycle-1-${workoutNum}-${date}-${lift}-${occurrence ?? 0}-${setNum}`,
    program: 'non-cycle',
    macrocycleNum: 1,
    workoutNum,
    date,
    lift,
    ...(occurrence ? { occurrence } : {}),
    setNum,
    weight: fields.weight,
    reps: fields.reps,
    notes: fields.notes ?? '',
    // A complex's sets carry its name and round (#1571).
    ...(fields.complex !== undefined ? { complex: fields.complex } : {}),
    ...(fields.complexRound !== undefined ? { complexRound: fields.complexRound } : {}),
    // Its group and its drop or rest-pause stages, as the API keeps them (#1745).
    ...(fields.setGroup !== undefined ? { setGroup: fields.setGroup } : {}),
    ...(fields.setStyle !== undefined ? { setStyle: fields.setStyle, stages: fields.stages } : {}),
  };
}

// ---------------------------------------------------------------------------
// Focus blocks for the calendar (#1059), on the #1057 date helpers below
// (focusRange / focusStatus / focusResponse / focusNextStart).
// ---------------------------------------------------------------------------

// True when `predecessor` is owed an auto-roll successor among `blocks`: core's
// expandRollovers rule, which the API's DELETE asks "owed without the deleted block,
// not with it" (apps/api/src/focus/focus.controller.ts `remove`).
function owesRoll(predecessor, blocks) {
  if (predecessor.onEnd !== 'autoroll' || !predecessor.nextArea) return false;
  const start = focusNextStart(predecessor);
  return !blocks.some(
    (b) => b.id !== predecessor.id && b.series === predecessor.series && focusRange(b).end >= start,
  );
}

function focusBlock(fields) {
  return {
    selection: 'rules',
    overlap: 'reduce',
    deload: 'none',
    progression: 'double',
    timer: { prep: 10, set: 45, rest: 60 },
    onEnd: 'prompt',
    nextArea: null,
    pool: [],
    ...fields,
  };
}

// Around `today` (/__reset?withFocusBlocks=<YYYY-MM-DD>): an auto-rolling quarterly
// Shoulders block with its queued Back successor, and a monthly Biceps block that
// prompts, after last month's ended one.
function seedFocusBlocks(today) {
  const [y, m] = today.split('-').map(Number);
  const utcDay = (year, month, day) => new Date(Date.UTC(year, month, day));
  const quarterStart = isoDay(utcDay(y, Math.floor((m - 1) / 3) * 3, 1));
  const shoulders = focusBlock({
    id: 'fb-shoulders', series: 'fs-1', area: 'Shoulders', period: 'quarterly', align: 'calendar',
    start: quarterStart, priority: 1, onEnd: 'autoroll', nextArea: 'Back',
    pool: [focusPoolEntry('Lateral Raise'), focusPoolEntry('Face Pull')],
  });
  return [
    shoulders,
    focusBlock({
      id: 'fb-back', series: 'fs-1', area: 'Back', period: 'quarterly', align: 'calendar',
      start: focusNextStart(shoulders), priority: 3,
    }),
    focusBlock({
      id: 'fb-biceps', series: 'fs-2', area: 'Biceps', period: 'monthly', align: 'calendar',
      start: isoDay(utcDay(y, m - 1, 1)), priority: 2, selection: 'rotate',
      pool: [focusPoolEntry('Hammer Curl')],
    }),
    focusBlock({
      id: 'fb-biceps-prev', series: 'fs-2', area: 'Biceps', period: 'monthly', align: 'calendar',
      start: isoDay(utcDay(y, m - 2, 1)), priority: 9,
    }),
  ];
}

/**
 * The schedule's days for every workout of a saved custom program, from `today` on, as the API's
 * re-date gives them: in the dashboard's week shape. Null for a program the mock has no rows for.
 * Only a fixed schedule is dated.
 */
function scheduledWeeksFor(program, today) {
  const specs = state.customProgramSpecs.get(program);
  if (!specs?.length || state.workoutSchedule?.type !== 'fixed') return null;
  const blockWeeks = Math.max(...specs.map((row) => row.week));
  const day = new Date(`${today}T00:00:00Z`);
  let workoutNum = 0;
  const weeks = [];
  for (let week = 1; week <= (state.customProgramLengths.get(program) ?? blockWeeks); week++) {
    const inBlock = ((week - 1) % blockWeeks) + 1;
    const offsets = new Set(specs.filter((row) => row.week === inBlock).map((row) => row.offset));
    const workouts = [...offsets].map(() => {
      // A schedule numbers Monday 0; getUTCDay numbers Sunday 0.
      while (!state.workoutSchedule.days.includes((day.getUTCDay() + 6) % 7)) day.setUTCDate(day.getUTCDate() + 1);
      const date = isoDay(day);
      day.setUTCDate(day.getUTCDate() + 1);
      return { workoutNum: ++workoutNum, date, skipped: false };
    });
    weeks.push({ week, completed: false, workouts });
  }
  return weeks;
}

let state = createInitialState();
// A logged set's id. Counted, not timed: sets logged in one millisecond would share a timestamp.
let nextLiftRecordId = 1;

/** The first day a set was kept for the workout, or undefined with none. */
function keptDate(workoutNum) {
  return state.keptSets.filter((s) => s.workoutNum === workoutNum).map((s) => s.date).sort()[0];
}

/**
 * Core's catalog lifts by every exact spelling, with their equipment setups, and what each item
 * stands in for: lift-equipment.json, which lift-equipment.test.ts keeps equal to core, since this
 * mock can't import it (CI runs the web tests before any library is built).
 */
const LIFT_EQUIPMENT = JSON.parse(readFileSync(new URL('./lift-equipment.json', import.meta.url), 'utf8'));
const CATALOG_BY_SPELLING = new Map(
  Object.entries(LIFT_EQUIPMENT.lifts).flatMap(([id, { spellings, setups }]) => spellings.map((s) => [s, { id, setups }])),
);

/** core's isLiftDoable: a name that isn't a catalog lift counts as doable. */
function doable(lift, owned) {
  const entry = CATALOG_BY_SPELLING.get(lift);
  if (entry === undefined) return true;
  const have = new Set(owned.flatMap((item) => [item, ...(LIFT_EQUIPMENT.implies[item] ?? [])]));
  return entry.setups.some((setup) => setup.every((item) => have.has(item)));
}

/**
 * A workout's lifts with the lifter's standing swaps, as the API plans them for a workout with
 * nothing logged (#2288), by core's undoableLiftLookup: a catalog lift the saved equipment can't
 * do takes the first doable catalog lift in its saved `substitutions`. Every other slot is `open`.
 * Unlike the API, this ignores the workout's own swaps and custom lifts, which no spec here mixes in.
 */
function standingSwapped(lifts) {
  const owned = state.equipment;
  if (owned === null || lifts.some((l) => l.sets.length > 0)) return lifts;
  const idOf = (lift) => CATALOG_BY_SPELLING.get(lift)?.id ?? lift;
  return lifts.map((l) => {
    if (doable(l.lift, owned)) return { ...l, standingSwap: 'open' };
    const row = Object.values(state.liftMetadata).find((m) => idOf(m.lift) === idOf(l.lift));
    const swap = (row?.substitutions ?? []).find(
      (s) => idOf(s) !== idOf(l.lift) && CATALOG_BY_SPELLING.has(s) && doable(s, owned),
    );
    return swap === undefined
      ? { ...l, standingSwap: 'open' }
      : { ...l, lift: swap, replaces: l.lift, standingSwap: 'applied' };
  });
}

/**
 * A planned lift of workout 1 with the sets kept for it under /__reset?withGroups=true (#1744), as
 * the API lists a partly logged lift: not planned, with its logged sets. Other workouts keep none.
 */
function keptLift(lift, workoutNum) {
  const sets = state.keptSets.filter((s) => s.workoutNum === workoutNum && s.lift === lift.lift);
  if (sets.length === 0) return lift;
  return {
    ...lift,
    planned: false,
    sets: sets.map(({ id, setNum, weight, reps, notes, setGroup, loggedBodyWeight }) => ({
      id,
      setNum,
      weight,
      reps,
      amrap: false,
      notes,
      ...(setGroup !== undefined && { setGroup }),
      // A bodyweight lift's set keeps the weigh-in it was logged with, as the API returns it (#1613).
      ...(loggedBodyWeight !== undefined && { loggedBodyWeight }),
    })),
  };
}

/**
 * A lift with the program-day group it is in on this workout, as `applyDayGroups` in core gives
 * it (#1743): groups in the order made, each the next free letter, by the lifts' stored names. A
 * workout's `ungroup` override leaves its group out.
 */
function groupedLifts(rows, workoutNum) {
  const out = new Set(state.ungrouped[workoutNum] ?? []);
  const { rowGroupLifts } = state;
  const planned =
    state.rowGroup && !out.has('row-group:A')
      ? rows.map((l) =>
          rowGroupLifts.includes(l.lift)
            ? { ...l, group: 'A', ...(state.rowGroupTiming && { groupTiming: state.rowGroupTiming }) }
            : l,
        )
      : rows;
  const groups = state.dayGroups.filter((g) => g.offset === WORKOUT.offset && !out.has(g.id));
  // As `applyDayGroups` (packages/core/src/services/workout/dayGroups.ts): a lift already in a
  // row's group stays in it, a lift is in one group, a group with fewer than two members on the
  // workout is dropped, and each takes the first letter no row group and no earlier group has.
  const used = new Set(planned.flatMap(({ group }) => (group ? [group] : [])));
  const taken = new Map();
  const free = (i) => !planned[i].group && !taken.has(i);
  for (const { id, lifts } of groups) {
    const members = [];
    for (const m of lifts) {
      const i = planned.findIndex(
        (l, index) => free(index) && !members.includes(index) && l.lift === m.lift && (l.occurrence ?? 0) === (m.occurrence ?? 0),
      );
      if (i >= 0) members.push(i);
    }
    if (members.length < 2) continue;
    const letter = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((c) => !used.has(c));
    if (letter === undefined) continue;
    used.add(letter);
    for (const i of members) taken.set(i, { group: letter, dayGroupId: id });
  }
  return planned.map((lift, i) => (taken.has(i) ? { ...lift, ...taken.get(i) } : lift));
}

// ---------------------------------------------------------------------------
// Focus blocks (#1057) — a small mirror of core's date math (packages/core/src/focus/
// dates.ts), since this plain-Node mock cannot import the TypeScript packages.
// ---------------------------------------------------------------------------

// The UTC calendar day of `date`: a mirror of core's `toIsoDate` (packages/core/src/utils/dates.ts),
// which slices at the `T` for the reason given there.
function isoDay(date) {
  const iso = date.toISOString();
  return iso.slice(0, iso.indexOf('T'));
}

function focusRange(block) {
  // A macrocycle block runs to its end (#2672). The API looks that end up from the macrocycle on
  // every read; the mock keeps the one the block was saved with.
  if (block.period === 'macrocycle') return { start: block.start, end: block.end ?? block.start };
  const [y, m, d] = block.start.split('-').map(Number);
  if (block.align === 'calendar') {
    const first = block.period === 'quarterly' ? Math.floor((m - 1) / 3) * 3 : m - 1;
    const months = block.period === 'quarterly' ? 3 : 1;
    return { start: isoDay(new Date(Date.UTC(y, first, 1))), end: isoDay(new Date(Date.UTC(y, first + months, 0))) };
  }
  const target = m - 1 + (block.period === 'quarterly' ? 3 : 1);
  const lastDay = new Date(Date.UTC(y, target + 1, 0)).getUTCDate();
  return { start: block.start, end: isoDay(new Date(Date.UTC(y, target, Math.min(d - 1, lastDay)))) };
}

function focusStatus(block, today) {
  const { start, end } = focusRange(block);
  return today < start ? 'queued' : today > end ? 'ended' : 'active';
}

// A stored block's version, which every PATCH raises (ADR-039, Amendment 7). Seeds start at 1.
function focusVersion(block) {
  return block.version ?? 1;
}

function focusResponse(block, today) {
  const { start, end } = focusRange(block);
  return { ...block, version: focusVersion(block), status: focusStatus(block, today), rangeStart: start, rangeEnd: end };
}

function focusNextStart(block) {
  const end = new Date(`${focusRange(block).end}T00:00:00Z`);
  return isoDay(new Date(end.getTime() + 86_400_000));
}

// One lift per area or strength quality stands in for core's defaultFocusPool, which this mock can't import.
const FOCUS_AREA_LIFT = {
  Shoulders: 'Lateral Raise',
  Biceps: 'Hammer Curl',
  Triceps: 'Rope Pushdown',
  Back: 'Lat Pulldown',
  Chest: 'Cable Fly',
  Calves: 'Standing Calf Raise',
  Glutes: 'Hip Thrust',
  Core: 'Cable Crunch',
  Quads: 'Goblet Squat',
  Hamstrings: 'Leg Curl',
  Forearms: 'Wrist Curl',
  'Maximal strength': 'Back Squat',
  Power: 'Power Clean',
  'Isometric strength': 'Plank',
  'Eccentric strength': 'Nordic Hamstring Curl',
  'Strength endurance': 'Goblet Squat',
  Grip: "Farmer's Carry",
  'Unilateral and stability': 'Reverse Lunge',
  Rotational: 'Cable Woodchop',
};

// ---------------------------------------------------------------------------
// The physique explorer (#2276) — GET /physique and the Physique settings. The mock can't run
// core's analyzePhysique, so it serves fixed comparisons and applies the settings to them the way
// the checks do: a check turned off has no findings, and a comparison is a finding only past the
// lifter's threshold. The focus offers read the mock's own focus blocks, as the API's do.
// ---------------------------------------------------------------------------

const DEFAULT_PHYSIQUE_SETTINGS = {
  leftRight: { enabled: true, thresholdPercent: 3 },
  frame: {
    enabled: true,
    sharePercent: 90,
    areas: { chest: false, flexed_upper_arm: false, forearm: false, neck: false, thigh: false, calf: false },
  },
  ratio: { enabled: true, bands: {} },
  change: { enabled: true, thresholdPercent: 1, windowMonths: 3 },
};

/** The stored settings with defaults filling anything never set, as the API's reader does. */
function physiqueSettingsOf(stored) {
  const s = stored ?? {};
  const d = DEFAULT_PHYSIQUE_SETTINGS;
  return {
    leftRight: { ...d.leftRight, ...s.leftRight },
    frame: { ...d.frame, ...s.frame, areas: { ...d.frame.areas, ...s.frame?.areas } },
    ratio: { ...d.ratio, ...s.ratio, bands: { ...s.ratio?.bands } },
    change: { ...d.change, ...s.change },
  };
}

// core's PHYSIQUE_FOCUS_AREAS, which this mock can't import.
const PHYSIQUE_FOCUS = {
  shoulders: ['Shoulders'],
  back_width: ['Back'],
  chest: ['Chest'],
  upper_arm: ['Biceps', 'Triceps'],
  flexed_upper_arm: ['Biceps', 'Triceps'],
  forearm: ['Forearms'],
  mid_thigh: ['Quads', 'Hamstrings'],
  thigh: ['Quads', 'Hamstrings'],
  calf: ['Calves'],
  hips: ['Glutes'],
  natural_waist: [],
};

// core's PHYSIQUE_TABLE_AREAS.
const PHYSIQUE_TABLE_AREAS = [
  'neck', 'shoulders', 'back_width', 'chest', 'natural_waist', 'hips',
  'upper_arm', 'flexed_upper_arm', 'forearm', 'thigh', 'mid_thigh', 'calf',
];

// Mirrors core's tapeErrorSource: only the default carries the tape-error reasoning.
const physiqueTapeSource = (threshold, defaultPercent) =>
  threshold === defaultPercent
    ? 'A tape measurement repeats to within about 1 to 2%; the default clears that.'
    : `Your setting; the default is ${defaultPercent}%. A tape measurement repeats to within about 1 to 2%.`;

/**
 * The measured lifter's comparisons (/__reset?withPhysique=true), dated 2026-12-01: a left upper
 * arm 6.5% under the right, a left forearm 11.5% under (so the page adds the check-with-a-
 * professional line), calves 1.6% apart (a finding only once the threshold is lowered under it),
 * thighs that grew 0.3% over the window, and the chest, forearm and neck the frame check compares
 * once each is chosen.
 */
const PHYSIQUE_FIXTURE = {
  leftRight: [
    { kind: 'upper_arm', leftCm: 36.0, rightCm: 38.5 },
    { kind: 'forearm', leftCm: 27.0, rightCm: 30.5 },
    { kind: 'calf', leftCm: 38.0, rightCm: 38.6 },
  ],
  frame: [
    { kind: 'chest', measuredCm: 105.0, referenceCm: 120.4 },
    { kind: 'forearm', measuredCm: 28.8, referenceCm: 34.6 },
    { kind: 'neck', measuredCm: 37.0, referenceCm: 42.2 },
  ],
  ratios: [
    { ratio: 'shoulders_to_waist', label: 'Shoulders to waist', numeratorKind: 'shoulders', denominatorKind: 'natural_waist', numeratorCm: 120.0, denominatorCm: 82.0 },
    { ratio: 'chest_to_waist', label: 'Chest to waist', numeratorKind: 'chest', denominatorKind: 'natural_waist', numeratorCm: 105.0, denominatorCm: 82.0 },
    { ratio: 'upper_arm_to_calf', label: 'Upper arm to calf', numeratorKind: 'upper_arm', denominatorKind: 'calf', numeratorCm: 37.25, denominatorCm: 38.3 },
  ],
  change: [{ kind: 'thigh', side: 'none', startCm: 58.0, endCm: 58.2 }],
  newest: {
    neck: 37.0, shoulders: 120.0, chest: 105.0, natural_waist: 82.0, hips: 98.0, thigh: 58.2,
  },
};

const PHYSIQUE_DATE = '2026-12-01';
const PHYSIQUE_WINDOW_START = '2026-09-01';
const round2 = (n) => Math.round(n * 100) / 100;

/** An area's focus offers, each with its active block, else its soonest queued one. */
function physiqueOffers(kind, today) {
  return (PHYSIQUE_FOCUS[kind] ?? []).map((area) => {
    const blocks = state.focusBlocks
      .filter((b) => b.area === area)
      .map((b) => focusResponse(b, today))
      .filter((b) => b.status !== 'ended')
      .sort((a, b) => (a.status === b.status ? a.rangeStart.localeCompare(b.rangeStart) : a.status === 'active' ? -1 : 1));
    const block = blocks[0];
    return {
      area,
      block: block ? { id: block.id, status: block.status, rangeStart: block.rangeStart, rangeEnd: block.rangeEnd } : null,
    };
  });
}

function physiqueCheck(enabled, build) {
  if (!enabled) return { status: 'off', unavailableReason: null, findings: [], missing: [] };
  return { status: 'on', unavailableReason: null, ...build() };
}

function physiqueResponse(today) {
  const settings = physiqueSettingsOf(state.physiqueSettings);
  const measured = state.physique;
  const notRecorded = (kind, side = 'none') => ({ kind, side, reason: 'not_recorded' });
  const leftRight = physiqueCheck(settings.leftRight.enabled, () => {
    if (!measured) {
      return { findings: [], missing: ['upper_arm', 'forearm', 'thigh', 'calf'].flatMap((k) => [notRecorded(k, 'left'), notRecorded(k, 'right')]) };
    }
    const threshold = settings.leftRight.thresholdPercent;
    const findings = PHYSIQUE_FIXTURE.leftRight
      .map((c) => ({ ...c, differencePercent: round2((Math.abs(c.rightCm - c.leftCm) / Math.max(c.leftCm, c.rightCm)) * 100) }))
      .filter((c) => c.differencePercent > threshold)
      .map((c) => ({
        kind: c.kind,
        date: PHYSIQUE_DATE,
        leftCm: c.leftCm,
        rightCm: c.rightCm,
        smallerSide: c.leftCm < c.rightCm ? 'left' : c.rightCm < c.leftCm ? 'right' : null,
        differencePercent: c.differencePercent,
        thresholdPercent: threshold,
        focus: physiqueOffers(c.kind, today),
        reference: `Left and right within ${threshold}% of the larger side`,
        source: physiqueTapeSource(threshold, DEFAULT_PHYSIQUE_SETTINGS.leftRight.thresholdPercent),
      }));
    return { findings, missing: [] };
  });
  const frame = physiqueCheck(settings.frame.enabled, () => {
    if (!Object.values(settings.frame.areas).some(Boolean)) {
      return { findings: [], missing: [{ kind: 'areas', side: 'none', reason: 'no_area_chosen' }] };
    }
    if (!measured) return { findings: [], missing: [notRecorded('height'), notRecorded('wrist'), notRecorded('ankle')] };
    const findings = PHYSIQUE_FIXTURE.frame.flatMap((f) => {
      const sharePercent = round2((f.measuredCm / f.referenceCm) * 100);
      if (!settings.frame.areas[f.kind] || sharePercent >= settings.frame.sharePercent) return [];
      return [{
        ...f,
        heightCm: 180.0,
        wristCm: 17.5,
        ankleCm: 22.5,
        date: PHYSIQUE_DATE,
        sharePercent,
        thresholdSharePercent: settings.frame.sharePercent,
        focus: physiqueOffers(f.kind, today),
        reference: `At least ${settings.frame.sharePercent}% of the size your frame predicts`,
        source: "Butt C., Your Maximum Muscular Bodyweight and Measurements (the author's own site, archived 11 August 2015).",
      }];
    });
    return { findings, missing: [] };
  });
  const ratio = physiqueCheck(settings.ratio.enabled, () => {
    if (!measured) {
      return { findings: [], missing: ['shoulders', 'natural_waist', 'chest', 'upper_arm', 'calf', 'mid_thigh'].map((k) => notRecorded(k)) };
    }
    const findings = PHYSIQUE_FIXTURE.ratios.flatMap((r) => {
      const band = settings.ratio.bands[r.ratio];
      const value = round2(r.numeratorCm / r.denominatorCm);
      if (!band) return [];
      const outside = band.min !== undefined && value < band.min ? 'below' : band.max !== undefined && value > band.max ? 'above' : null;
      if (outside === null) return [];
      const lagging = outside === 'below' ? r.numeratorKind : r.denominatorKind;
      return [{
        ratio: r.ratio,
        date: PHYSIQUE_DATE,
        numeratorKind: r.numeratorKind,
        denominatorKind: r.denominatorKind,
        numeratorCm: r.numeratorCm,
        denominatorCm: r.denominatorCm,
        value,
        band,
        outside,
        bandEnd: outside === 'below' ? band.min : band.max,
        focus: physiqueOffers(lagging, today),
        reference: `${r.label} within your band`,
        source: 'Your own band; ratios between areas have no scientific reference',
      }];
    });
    return { findings, missing: [notRecorded('mid_thigh')] };
  });
  const change = physiqueCheck(settings.change.enabled, () => {
    if (!measured) return { findings: [], missing: [notRecorded('weight'), notRecorded('upper_arm'), notRecorded('thigh'), notRecorded('calf')] };
    const threshold = settings.change.thresholdPercent;
    const findings = PHYSIQUE_FIXTURE.change
      .map((c) => ({ ...c, changePercent: round2(((c.endCm - c.startCm) / c.startCm) * 100) }))
      .filter((c) => c.changePercent < threshold)
      .map((c) => ({
        ...c,
        startDate: PHYSIQUE_WINDOW_START,
        endDate: PHYSIQUE_DATE,
        thresholdPercent: threshold,
        windowMonths: settings.change.windowMonths,
        fatCorrection: 'none',
        startWeightKg: 82,
        endWeightKg: 83,
        bodyWeightHeldOrRose: true,
        focus: physiqueOffers(c.kind, today),
        reference: `Grows at least ${threshold}% over ${settings.change.windowMonths} months while body weight holds or rises`,
        source: physiqueTapeSource(threshold, DEFAULT_PHYSIQUE_SETTINGS.change.thresholdPercent),
      }));
    return { findings, missing: [] };
  });
  const dated = (cm) => (cm === undefined ? null : { date: PHYSIQUE_DATE, cm });
  const areas = PHYSIQUE_TABLE_AREAS.map((kind) => {
    const sides = measured ? PHYSIQUE_FIXTURE.leftRight.find((c) => c.kind === kind) : undefined;
    const framed = PHYSIQUE_FIXTURE.frame.find((f) => f.kind === kind);
    const newest = measured ? (sides ? (sides.leftCm + sides.rightCm) / 2 : PHYSIQUE_FIXTURE.newest[kind]) : undefined;
    return {
      kind,
      focusAreas: PHYSIQUE_FOCUS[kind] ?? [],
      newest: dated(newest),
      left: dated(sides?.leftCm),
      right: dated(sides?.rightCm),
      frame: measured && settings.frame.enabled && settings.frame.areas[kind] && framed ? { date: PHYSIQUE_DATE, referenceCm: framed.referenceCm, sharePercent: round2((framed.measuredCm / framed.referenceCm) * 100) } : null,
      ratios:
        measured ?
          PHYSIQUE_FIXTURE.ratios
            .filter((r) => r.numeratorKind === kind || r.denominatorKind === kind)
            .map((r) => ({ ratio: r.ratio, date: PHYSIQUE_DATE, value: round2(r.numeratorCm / r.denominatorCm) }))
        : [],
    };
  });
  return { formula: state.bodyFatFormula, settings, checks: { leftRight, frame, ratio, change }, areas };
}

function physiqueSettingsResponse() {
  return {
    age: state.physiqueAge,
    ageSetOn: state.physiqueAgeSetOn,
    settings: physiqueSettingsOf(state.physiqueSettings),
    maintenanceRange: state.maintenanceRange,
  };
}

/**
 * Mirrors core's expandRollovers as the real API runs it on every read: a started block
 * set to auto-roll gets a successor in its series, from the day after it ends, unless
 * something in the series already runs that late.
 */
function materializeFocusRollovers(today) {
  for (const block of [...state.focusBlocks]) {
    if (block.onEnd !== 'autoroll' || block.nextArea === null || focusStatus(block, today) === 'queued') continue;
    const start = focusNextStart(block);
    const covered = state.focusBlocks.some((other) => other.series === block.series && focusRange(other).end >= start);
    if (covered) continue;
    state.focusSeq += 1;
    state.focusBlocks.push({
      ...block,
      id: `focus-${state.focusSeq}`,
      area: block.nextArea,
      start,
      onEnd: 'prompt',
      nextArea: null,
      priority: state.focusBlocks.reduce((max, b) => Math.max(max, b.priority), 0) + 1,
      // The same target again copies the block's pool, as core does (#2580).
      pool: block.nextArea === block.area ? block.pool : [seedPoolEntry(FOCUS_AREA_LIFT[block.nextArea])],
      version: 1,
    });
  }
}

/**
 * `entry` with its last session, from the sets POST /lift-records logged: a mirror of core's
 * `recordLastSessions` (packages/core/src/focus/lastSession.ts, #2236). The session is the lift's
 * latest day in the block's range and before `today`, so today's sets don't move today's plan, and
 * leaves out the planned workout's own sets, so a back-dated one doesn't move its own (#2439),
 * and a deload week's when Reduce cuts the lift's sets (#2363).
 * Simplified: lifts match by exact name, and nothing is stored on the block.
 */
function withLastSession(block, entry, today, workoutNum) {
  const { start } = focusRange(block);
  // A style lift's deload-week sets never count (#2540).
  const cutWorkout = (block.deload === 'reduce' && entry.sets > 1) || entry.style ? state.deloadWorkout : null;
  const sets = [...state.loggedRecords.values()].filter(
    (r) =>
      r.lift === entry.lift &&
      r.workoutNum !== workoutNum &&
      r.workoutNum !== cutWorkout &&
      r.date >= start &&
      r.date < today,
  );
  if (sets.length === 0) return entry;
  const lastDate = sets.map((r) => r.date).sort().at(-1);
  const session = sets.filter((r) => r.date === lastDate).sort((a, b) => a.workoutNum - b.workoutNum || a.setNum - b.setNum);
  const lastReps = session.map((r) => r.reps);
  // A wave lift's max moves once per wave, which the mock leaves out (#2570).
  if (entry.style === 'wave_531') return { ...entry, lastReps, lastDate };
  // A style lift records the max its session was done at (#2540).
  if (entry.style) {
    const trainingMax = Math.round((Math.max(...session.map((r) => r.weight)) / MOCK_STYLE_SPECS[entry.style].share) * 100) / 100;
    return { ...entry, trainingMax, lastReps, lastDate };
  }
  return { ...entry, weight: Math.min(...session.map((r) => r.weight)), lastReps, lastDate };
}

/** A copy of core's `defaultWaveRaise` for an upper-body lift (#2595): change both together. */
const MOCK_DEFAULT_WAVE_RAISE = 5;

/**
 * A copy of core's `FOCUS_STYLE_SPECS` (#2540): the set shape, the top set's share of the max, and
 * the rule. The two single-row styles leave out ascending sets and per-set reps; the 5/3/1 wave
 * (#2570) is its four weeks, each three ascending sets 10 points of the max apart.
 */
const MOCK_STYLE_SPECS = {
  reverse_pyramid: { sets: 3, reps: 6, decrement: 0.1, share: 1, amrap: true },
  ten_by_ten: { sets: 10, reps: 10, decrement: 0, share: 2 / 3, amrap: false },
  // Copies core's `waveWeek` and `withWaveStarts` below; its max never rises (see `withLastSession`).
  wave_531: {
    sets: 3,
    weeks: [
      { top: 0.85, reps: [5, 5, 5], amrap: true },
      { top: 0.9, reps: [3, 3, 3], amrap: true },
      { top: 0.95, reps: [5, 3, 1], amrap: true },
      { top: 0.6, reps: [5, 5, 5], amrap: false },
    ],
  },
};

/** As core's `waveWeek`: whole weeks from the wave's start, four to a wave; 1 before it starts. */
function mockWaveWeek(waveStart, day) {
  if (!waveStart || !day) return 1;
  const days = Math.max(0, Math.round((Date.parse(day) - Date.parse(waveStart)) / 86400000));
  return (Math.floor(days / 7) % 4) + 1;
}

/** As core's `withWaveStarts`: a wave lift keeps the start it had on the wave, else starts `day`. */
function withMockWaveStarts(prior, pool, day) {
  return pool.map(({ waveStart: _sent, ...entry }) => {
    if (entry.style !== 'wave_531') return entry;
    const old = prior.find((p) => p.lift === entry.lift && p.style === 'wave_531');
    return { ...entry, waveStart: old?.waveStart ?? day };
  });
}

/** The sets a pool lift plans: its style's, as core's `withStyleShape` sets them, else its own. */
const focusSets = (entry) => (entry.style ? MOCK_STYLE_SPECS[entry.style].sets : entry.sets);

/** As core's `prescribe`: a style lift's first `sets` sets, else double progression. `day` plans a wave's week. */
function focusPrescription(entry, sets, day) {
  if (!entry.style) return { ...doublePrescription(entry), sets };
  const spec = MOCK_STYLE_SPECS[entry.style];
  const increment = PROGRAM_SPEC[0].increment;
  const round = (value) => Math.round(value / increment) * increment;
  if (spec.weeks) {
    const waveWeek = mockWaveWeek(entry.waveStart, day);
    const week = spec.weeks[waveWeek - 1];
    const top = round(entry.trainingMax * week.top);
    const count = Math.min(sets, spec.sets);
    return {
      progression: 'style',
      style: entry.style,
      sets: count,
      reps: week.reps.slice(0, count),
      weights: Array.from({ length: count }, (_, i) => round(top * (1 - (spec.sets - 1 - i) * (0.1 / week.top)))),
      amrapSet: week.amrap && count === spec.sets ? spec.sets : null,
      trainingMax: entry.trainingMax,
      lastReps: entry.lastReps ?? null,
      progressed: false,
      waveWeek,
      // As the API (#2582): the max this wave plans from, and the lift's raise (#2595). Simplified:
      // the mock never raises a wave's max, so none waits for the next wave; and with no catalog,
      // an unset raise is core's upper-body default, 5, not the 10 core gives a lower-body lift.
      waveMax: entry.trainingMax,
      waveRaise: entry.waveRaise ?? MOCK_DEFAULT_WAVE_RAISE,
    };
  }
  const last = entry.lastReps ?? [];
  const progressed = spec.amrap ? (last[0] ?? 0) >= spec.reps : last.length >= spec.sets && last.every((reps) => reps >= spec.reps);
  const top = round(entry.trainingMax * spec.share) + (progressed ? increment : 0);
  return {
    progression: 'style',
    style: entry.style,
    sets,
    reps: Array(sets).fill(spec.reps),
    weights: Array.from({ length: sets }, (_, i) => round(top * (1 - i * spec.decrement))),
    amrapSet: spec.amrap ? 1 : null,
    trainingMax: entry.trainingMax,
    lastReps: entry.lastReps ?? null,
    progressed,
  };
}

/** As core's `prescribe`: up by the program's increment once every rep of the last session hit the top. */
function doublePrescription(entry) {
  const last = entry.lastReps ?? [];
  const progressed = last.length > 0 && last.every((reps) => reps >= entry.repsHigh);
  return {
    progression: 'double',
    sets: entry.sets,
    repsLow: entry.repsLow,
    repsHigh: entry.repsHigh,
    // Every PROGRAM_SPEC row has the same increment.
    weight: progressed ? entry.weight + PROGRAM_SPEC[0].increment : entry.weight,
    lastReps: entry.lastReps ?? null,
    progressed,
  };
}

/**
 * A workout's focus plan from the stored focus blocks (#1057). Simplified: every active
 * block's auto/always lifts and its rule lifts (#2539), with no selection mode, overlap
 * handling or trims.
 */
// Core's `applyDeload` for the mock's plan (#2234): Reduce halves each lift's sets, rounded up,
// never below 1; Skip plans none and lists each as skipped.
function applyMockDeload(items, deload, date) {
  if (deload === 'reduce') {
    return {
      items: items.map((item) => {
        const sets = Math.max(1, Math.ceil(item.sets / 2));
        return sets < item.sets ?
            { ...item, sets, deloadFrom: item.sets, prescription: focusPrescription(item.entry, sets, date) }
          : item;
      }),
      skipped: [],
    };
  }
  if (deload === 'skip') {
    return { items: [], skipped: items.map((item) => ({ lift: item.lift, reason: 'deload', detail: '' })) };
  }
  return { items, skipped: [] };
}

function planFromFocusBlocks(program, workoutNum, today, date = today) {
  const deloadWeek = state.deloadWorkout === workoutNum;
  const groups = state.focusBlocks
    .filter((b) => focusStatus(b, today) === 'active')
    .sort((a, b) => a.priority - b.priority)
    .map((b) => {
      // A rule lift sits out when its lift is planned, or does its substitute instead (#2539),
      // as core's selection does. Every mock workout plans WORKOUT's lifts.
      const plannedLifts = WORKOUT.lifts.map((l) => l.lift);
      const ruleSkipped = [];
      const chosen = b.pool.flatMap((entry) => {
        if (entry.include === 'auto' || entry.include === 'always') return [{ entry }];
        if (entry.include !== 'rule') return [];
        if (!plannedLifts.includes(entry.ruleLift)) return [{ entry }];
        const target = b.pool.find((other) => other.lift === entry.ruleInstead);
        const usable = target && target !== entry && target.include !== 'off' &&
          !(target.include === 'rule' && plannedLifts.includes(target.ruleLift));
        if (usable) return [{ entry: target, insteadOf: entry.lift }];
        ruleSkipped.push({ lift: entry.lift, reason: 'rule', detail: entry.ruleLift });
        return [];
      });
      // A substitute already on today's list falls back to skipping.
      const own = new Set(chosen.filter((c) => !c.insteadOf).map((c) => c.entry.lift));
      const deduped = chosen.filter((c) => {
        if (!c.insteadOf) return true;
        const keep = !own.has(c.entry.lift);
        own.add(c.entry.lift);
        if (!keep) {
          const original = b.pool.find((other) => other.lift === c.insteadOf);
          ruleSkipped.push({ lift: c.insteadOf, reason: 'rule', detail: original?.ruleLift ?? '', standIn: c.entry.lift });
        }
        return keep;
      });
      const planned = deduped.map(({ entry: stored, insteadOf }) => {
        const entry = withLastSession(b, stored, today, workoutNum);
        const sets = focusSets(entry);
        // A wave lift plans the week of the workout's own date, as the API does (#2581).
        const prescription = focusPrescription(entry, sets, date);
        return { lift: entry.lift, sets, ...(insteadOf ? { insteadOf } : {}), entry, prescription };
      });
      const deloaded = deloadWeek ? applyMockDeload(planned, b.deload, date) : { items: planned, skipped: [] };
      const { items } = deloaded;
      const skipped = [...ruleSkipped, ...deloaded.skipped];
      return {
        block: focusResponse(b, today),
        mode: b.selection,
        items,
        skipped,
        suggestions: [],
        overlap: null,
        trimmed: [],
        deload: deloadWeek ? b.deload : null,
      };
    });
  let sets = 0;
  let seconds = 0;
  for (const group of groups) {
    const { prep, set, rest } = group.block.timer;
    for (const item of group.items) {
      sets += item.sets;
      seconds += item.sets * (prep + set) + Math.max(0, item.sets - 1) * rest + rest;
    }
  }
  return {
    program,
    macrocycleNum: 1,
    workoutNum,
    today,
    plannedLifts: [],
    budget: state.focusGuide,
    dayState: { modes: {}, picks: {}, trims: {}, placement: 'after', order: null, dismissed: false },
    groups,
    sets,
    seconds,
    over: sets > state.focusGuide.sets || seconds / 60 > state.focusGuide.minutes,
    suggestion: null,
  };
}

/** The first day of this calendar quarter, by the mock's clock — for seeded blocks. */
function thisQuarterStart() {
  const now = new Date();
  return isoDay(new Date(Date.UTC(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1)));
}

function seedPoolEntry(lift) {
  return { lift, include: 'auto', ruleLift: '', swapTo: '', sets: 3, repsLow: 10, repsHigh: 12, weight: 25, trainingMax: 40, percent: 65, rpe: 8 };
}

function seedFocusBlock(id, area, priority, lifts) {
  return {
    id,
    series: id,
    area,
    period: 'quarterly',
    align: 'calendar',
    start: thisQuarterStart(),
    selection: 'rules',
    overlap: 'reduce',
    deload: 'none',
    progression: 'double',
    priority,
    timer: { prep: 10, set: 45, rest: 60 },
    onEnd: 'prompt',
    nextArea: null,
    pool: lifts.map(seedPoolEntry),
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function json(res, data, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(data));
}

function noContent(res) {
  res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
  res.end();
}

// The real Fastify API rejects an empty or malformed body on an application/json endpoint
// with a 400 (FST_ERR_CTP_EMPTY_JSON_BODY / parse error — see #667). The mock previously
// swallowed both into `{}` and returned 200/201, so a client bug that sent a broken body
// passed the mock-backed Playwright tests while failing against the real API. readBody now
// returns this sentinel for an empty/malformed body; JSON write handlers convert it to a
// 400 via rejectIfInvalidBody() to match real Fastify (#687 / #699).
const INVALID_JSON_BODY = Symbol('invalid-json-body');

async function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      if (body === '') {
        resolve(INVALID_JSON_BODY);
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        resolve(INVALID_JSON_BODY);
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Focus work (#1058)
// ---------------------------------------------------------------------------

const FOCUS_TIMER = { prep: 10, set: 45, rest: 60 };
const FOCUS_BUDGET = { sets: 6, minutes: 20 };
const FOCUS_PLACEMENTS = ['before', 'after', 'interleave'];

function focusPoolEntry(lift) {
  return { lift, include: 'auto', ruleLift: '', swapTo: '', sets: 3, repsLow: 10, repsHigh: 12, weight: 25, trainingMax: 40, percent: 65, rpe: 8 };
}

// One active Shoulders focus block of three lifts: nine sets against a six-set
// guide, so the over-guide advice shows until a lift is trimmed.
const FOCUS_BLOCK = {
  id: 'fb-shoulders',
  series: 'fb-shoulders',
  area: 'Shoulders',
  period: 'quarterly',
  align: 'calendar',
  start: '2026-10-01',
  selection: 'rules',
  overlap: 'reduce',
  deload: 'none',
  progression: 'double',
  priority: 1,
  timer: FOCUS_TIMER,
  onEnd: 'prompt',
  nextArea: null,
  pool: ['Lateral Raise', 'Face Pull', 'Arnold Press'].map(focusPoolEntry),
  rangeStart: '2026-10-01',
  rangeEnd: '2026-12-31',
};

// FOCUS_BLOCK under /__reset?withFocusSubstitute=true (#2539): Lateral Raise sits out on days
// the workout's first lift is planned and does Cable Lateral Raise instead, a swap-only lift.
function focusSubstituteBlock() {
  const [rule, ...rest] = FOCUS_BLOCK.pool;
  return {
    ...FOCUS_BLOCK,
    pool: [
      { ...rule, include: 'rule', ruleLift: WORKOUT.lifts[0].lift, ruleInstead: 'Cable Lateral Raise' },
      ...rest,
      { ...focusPoolEntry('Cable Lateral Raise'), include: 'swap' },
    ],
  };
}

function emptyFocusDayState() {
  return { modes: {}, picks: {}, trims: {}, placement: 'after', order: null, dismissed: false };
}

// The limits apps/api/src/focus/focus-day-state.dto.ts enforces, so a request the
// real API would reject with a 400 is rejected here too.
const FOCUS_SELECTIONS = ['rules', 'rotate', 'fixed', 'pick'];
const MAX_KEYS = 50;
const MAX_ITEMS = 50;
const MAX_ID = 100;
const MAX_ORDER = 200;

const isBoundedId = (x) => typeof x === 'string' && x.length <= MAX_ID;
const isBoundedList = (v, max) => Array.isArray(v) && v.length <= max && v.every(isBoundedId);

function isBoundedRecord(value, isValue) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length <= MAX_KEYS && keys.every(isBoundedId) && Object.values(value).every(isValue);
}

// The shape the real API's FocusDayStateDto accepts.
function isFocusDayState(body) {
  return (
    body !== null &&
    typeof body === 'object' &&
    isBoundedRecord(body.modes, (mode) => FOCUS_SELECTIONS.includes(mode)) &&
    isBoundedRecord(body.picks, (v) => isBoundedList(v, MAX_ITEMS)) &&
    isBoundedRecord(body.trims, (v) => isBoundedList(v, MAX_ITEMS)) &&
    FOCUS_PLACEMENTS.includes(body.placement) &&
    (body.order === null || isBoundedList(body.order, MAX_ORDER)) &&
    typeof body.dismissed === 'boolean'
  );
}

// Lifts the mock says don't train the Shoulders block, for a pick outside its pool (#2702). It
// stands in for core's `suitsFocusTarget`, since this file has no muscle data: a spec that picks
// another lift and checks its note must add it here.
const MOCK_OFF_AREA = new Set(['Bench Press', 'Squat', 'Deadlift']);

// A canned stand-in for the API's planFocusDay: the day's trims are applied and
// the totals, guide check and trim suggestion recomputed, as core does for one
// focus block. Pick mode plans the day's picks and Fixed mode the first lift, as core's
// selection does (packages/core/src/focus/select.ts); the other modes plan the whole pool.
function buildFocusPlan(workoutNum, today, dayState) {
  const base = {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum,
    today,
    plannedLifts: WORKOUT.lifts.map((l) => l.lift),
    budget: FOCUS_BUDGET,
    dayState,
    groups: [],
    sets: 0,
    seconds: 0,
    over: false,
    suggestion: null,
  };
  if (!state.focus) return base;

  const block = state.focusSubstitute ? focusSubstituteBlock() : FOCUS_BLOCK;
  const trims = dayState.trims[block.id] ?? [];
  const asItem = (entry) => ({
    lift: entry.lift,
    sets: entry.sets,
    entry,
    prescription: { progression: 'double', sets: entry.sets, repsLow: entry.repsLow, repsHigh: entry.repsHigh, weight: entry.weight, lastReps: null, progressed: false },
  });
  // A rule lift whose lift is planned does its substitute, as core's selection does (#2539). Only
  // the fixture's case: a swap-only substitute, so none of core's fallbacks apply. Blocks saved
  // through /focus/* plan in planFromFocusBlocks, which has them.
  const all = block.pool
    .filter((entry) => entry.include !== 'swap')
    .map((entry) => {
      const target = entry.include === 'rule' && base.plannedLifts.includes(entry.ruleLift)
        ? block.pool.find((other) => other.lift === entry.ruleInstead)
        : undefined;
      return target ? { ...asItem(target), insteadOf: entry.lift } : asItem(entry);
    });
  const mode = dayState.modes[block.id] ?? block.selection;
  const picks = dayState.picks[block.id] ?? [];
  // Any lift can be picked (#2702): one outside the pool plans with a new pool lift's prescription.
  // Whether it trains the area is canned for the lifts the specs pick, as the mock has no muscles.
  const offPool = picks
    .filter((lift) => !all.some((item) => item.lift === lift))
    .map((lift) => ({
      ...asItem(block.pool.find((entry) => entry.lift === lift) ?? focusPoolEntry(lift)),
      ...(MOCK_OFF_AREA.has(lift) && { offTarget: true }),
    }));
  const chosen =
    mode === 'pick' ? [...all.filter((item) => picks.includes(item.lift)), ...offPool]
    : mode === 'fixed' ? all.slice(0, 1)
    : all;
  const skipped =
    mode === 'fixed' ? all.slice(1).map((item) => ({ lift: item.lift, reason: 'fixed', detail: all[0].lift })) : [];
  const items = chosen.filter((item) => !trims.includes(item.lift));
  const cost = (sets) => sets * (FOCUS_TIMER.prep + FOCUS_TIMER.set) + Math.max(0, sets - 1) * FOCUS_TIMER.rest + FOCUS_TIMER.rest;
  const sets = items.reduce((n, item) => n + item.sets, 0);
  const seconds = items.reduce((n, item) => n + cost(item.sets), 0);
  const over = sets > FOCUS_BUDGET.sets || seconds / 60 > FOCUS_BUDGET.minutes;
  const last = items[items.length - 1];
  return {
    ...base,
    groups: [
      {
        block: { ...block, status: 'active' },
        mode,
        items,
        skipped,
        suggestions: mode === 'pick' ? block.pool : [],
        overlap: null,
        trimmed: chosen.filter((item) => trims.includes(item.lift)).map((item) => item.lift),
        // The mock has no deload weeks.
        deload: null,
      },
    ],
    sets,
    seconds,
    over,
    suggestion: over && last ? { blockId: block.id, lift: last.lift, sets: sets - last.sets, seconds: seconds - cost(last.sets) } : null,
  };
}

// Sends a Fastify-shaped 400 and returns true when the parsed body was empty/malformed.
function rejectIfInvalidBody(res, body) {
  if (body === INVALID_JSON_BODY) {
    json(res, { statusCode: 400, message: 'Body is not valid JSON' }, 400);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:3004');
  const parts = url.pathname.split('/').filter(Boolean);
  const method = req.method;

  // CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': '*',
      'Access-Control-Allow-Headers': '*',
    });
    res.end();
    return;
  }

  // -------------------------------------------------------------------------
  // Test control: reset state between tests
  // GET /__reset           — reset to defaults
  // GET /__reset?noCurrentMacrocycle=true — reset with no active macrocycle
  // GET /__reset?noTrainingMaxes=true — reset with no training maxes (a brand-new account, #1550)
  // GET /__reset?lifts=A&lifts=B — GET /programs/:p/lifts serves these names (#2117)
  // -------------------------------------------------------------------------
  if (url.pathname === '/__reset') {
    state = createInitialState();
    if (url.searchParams.get('noCurrentMacrocycle') === 'true') {
      state.noCurrentMacrocycle = true;
    }
    if (url.searchParams.get('noTrainingMaxes') === 'true') {
      state.trainingMaxes = [];
    }
    if (url.searchParams.has('lifts')) {
      state.liftCatalog = url.searchParams.getAll('lifts');
    }
    if (url.searchParams.get('withSchedule') === 'true') {
      state.workoutSchedule = { type: 'fixed', days: [0, 2, 4] }; // Mon/Wed/Fri
    }
    if (url.searchParams.get('withCustomProgram') === 'true') {
      state.customPrograms = [CUSTOM_PROGRAM];
    }
    if (url.searchParams.get('withNonStandardColumns') === 'true') {
      state.nonStandardColumns = true;
    }
    if (url.searchParams.get('withAmbiguousLift') === 'true') {
      state.ambiguousLift = true;
    }
    if (url.searchParams.get('withSpellingCollision') === 'true') {
      state.spellingCollision = true;
    }
    if (url.searchParams.get('withGoalSpellingCollision') === 'true') {
      state.goalSpellingCollision = true;
    }
    if (url.searchParams.get('withAssign') === 'true') {
      state.assign = true;
    }
    if (url.searchParams.get('withContinue') === 'true') {
      state.continueOffer = true;
    }
    if (url.searchParams.get('withGoogleSheet') === 'true') {
      state.googleSheet = true;
    }
    if (url.searchParams.get('withPrivateSheet') === 'true') {
      state.privateSheet = true;
    }
    const withFocusBlocks = url.searchParams.get('withFocusBlocks');
    if (withFocusBlocks === 'true') {
      state.focusBlocks = [
        seedFocusBlock('focus-shoulders', 'Shoulders', 1, ['Lateral Raise', 'Face Pull']),
        seedFocusBlock('focus-biceps', 'Biceps', 2, ['Hammer Curl']),
      ];
    } else if (withFocusBlocks) {
      state.focusBlocks = seedFocusBlocks(withFocusBlocks);
    }
    const deloadWorkout = url.searchParams.get('deloadWorkout');
    if (deloadWorkout) {
      state.deloadWorkout = Number(deloadWorkout);
    }
    if (url.searchParams.get('withFocus') === 'true') {
      state.focus = true;
    }
    if (url.searchParams.get('withFocusSubstitute') === 'true') {
      state.focusSubstitute = true;
    }
    if (url.searchParams.get('withFocusError') === 'true') {
      state.focusError = true;
    }
    if (url.searchParams.get('withClearError') === 'true') {
      state.clearError = true;
    }
    if (url.searchParams.get('withNothingDue') === 'true') {
      state.nothingDue = true;
    }
    const googleSheet = url.searchParams.get('googleSheet');
    if (googleSheet === 'linked') state.sheetLink = { ...GOOGLE_SHEET_LINKED };
    if (googleSheet === 'failed') state.sheetLink = { ...GOOGLE_SHEET_LINKED, syncFailed: true };
    if (googleSheet === 'unconfigured') state.sheetLink.configured = false;
    if (url.searchParams.get('withTrainingMaxImport') === 'true') {
      state.trainingMaxImport = {
        batch: { id: 'tm-import-1', program: '5-3-1', createdAt: '2026-11-21T18:04:09.000Z', lifts: ['bench-press'] },
        lift: 'bench-press',
        before: 200,
      };
      state.trainingMaxes.find((m) => m.lift === 'bench-press').weight = 210;
    }
    if (url.searchParams.get('withMissingMax') === 'true') {
      state.missingMaxes = [
        {
          // `lift` as sets store it, `name` to show (#1290).
          lift: 'romanian-deadlift',
          name: 'Romanian Deadlift',
          liftId: 'romanian-deadlift',
          lastLoggedDate: '2025-01-06',
          setCount: 3,
          estimate: { weight: 100, unit: 'lbs', from: { date: '2025-01-06', weight: 100, reps: 5 } },
        },
      ];
    }
    // Workout 1's deadlift, for the Finish workout dialog (#1272): its max is removed, as a lift
    // the real list reports has none.
    if (url.searchParams.get('withWorkoutMissingMax') === 'true') {
      state.trainingMaxes = state.trainingMaxes.filter((m) => m.lift !== 'deadlift');
      state.missingMaxes = [
        {
          lift: 'deadlift',
          name: 'Deadlift',
          liftId: 'deadlift',
          lastLoggedDate: '2025-01-06',
          setCount: 3,
          estimate: { weight: 250, unit: 'lbs', from: { date: '2025-01-06', weight: 250, reps: 5 } },
        },
      ];
    }
    if (url.searchParams.get('withComplex') === 'true') {
      state.complexSlot = true;
      state.barbellComplexes = [{ ...BEAR_COMPLEX }];
    }
    if (url.searchParams.get('withGroups') === 'true') {
      state.keepSets = true;
    }
    if (url.searchParams.get('withJourney') === 'true') {
      state.journey = true;
      state.keepSets = true;
      state.trainingMaxes.push({ ...CHIN_UP_MAX });
    }
    if (url.searchParams.get('withRowGroup') === 'true') {
      state.rowGroup = true;
    }
    const timing = url.searchParams.get('rowGroupTiming')?.split(':');
    if (timing?.[0] === 'cap') state.rowGroupTiming = { kind: 'cap', seconds: Number(timing[1]) };
    if (timing?.[0] === 'every') {
      state.rowGroupTiming = { kind: 'interval', seconds: Number(timing[1]), rounds: Number(timing[2]) };
    }
    if (timing?.[0] === 'workrest') {
      state.rowGroupTiming = {
        kind: 'workrest',
        workSeconds: Number(timing[1]),
        restSeconds: Number(timing[2]),
        rounds: Number(timing[3]),
      };
    }
    if (url.searchParams.get('rowGroupLone') === 'true') state.rowGroupLifts = ['Squat'];
    if (url.searchParams.get('withLegacyHistory') === 'true') {
      state.legacyHistory = true;
    }
    if (url.searchParams.get('withPhysique') === 'true') {
      state.physique = true;
    }
    if (url.searchParams.get('withNonCycleWorkout') === 'true') {
      state.nonCycleRecords = [1, 2, 3].map((setNum) =>
        nonCycleRecord({ workoutNum: 1, date: '2026-11-10', lift: 'Squat', setNum, weight: 225, reps: 5 }),
      );
    }
    json(res, { ok: true });
    return;
  }

  // -------------------------------------------------------------------------
  // API version prefix (#1658). The real API serves every route under /v1/ (ADR-052), and
  // packages/api-client adds it. Everything below matches unprefixed paths, so strip the prefix
  // here, and answer a path without it with a 404, so a caller that skips the prefix fails
  // here rather than in production once the API stops serving unversioned paths (#1709).
  // -------------------------------------------------------------------------
  if (!url.pathname.startsWith(`${API_PATH_PREFIX}/`)) {
    console.warn(`[mock-api] Unversioned: ${method} ${url.pathname}`);
    json(res, { statusCode: 404, message: `Not found: ${method} ${url.pathname} (API paths start with ${API_PATH_PREFIX}/)` }, 404);
    return;
  }
  url.pathname = url.pathname.slice(API_PATH_PREFIX.length);
  parts.shift();

  // -------------------------------------------------------------------------
  // /focus/* — focus blocks and the daily focus guide (#1057)
  // -------------------------------------------------------------------------
  if (parts[0] === 'focus') {
    const today = url.searchParams.get('today');
    // The summary (#1059) takes no `today`, as in the API: its range is the block's own.
    const needsToday = parts[1] === 'blocks' && method !== 'DELETE' && parts[3] !== 'summary';
    if (needsToday && !/^\d{4}-\d{2}-\d{2}$/.test(today ?? '')) {
      json(res, { statusCode: 400, message: 'today is required (YYYY-MM-DD)' }, 400);
      return;
    }

    // GET /focus/blocks — creates due auto-roll successors first, as the API does
    if (method === 'GET' && parts[1] === 'blocks' && parts.length === 2) {
      materializeFocusRollovers(today);
      json(res, state.focusBlocks.map((b) => focusResponse(b, today)));
      return;
    }

    // POST /focus/blocks
    if (method === 'POST' && parts[1] === 'blocks' && parts.length === 2) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      state.focusSeq += 1;
      const id = `focus-${state.focusSeq}`;
      const priority =
        body.priority ??
        state.focusBlocks
          .filter((b) => focusStatus(b, today) !== 'ended')
          .reduce((max, b) => Math.max(max, b.priority), 0) + 1;
      // The API refuses a version on create and starts every block at 1.
      if (body.version !== undefined) {
        json(res, { statusCode: 400, message: ['property version should not exist'], error: 'Bad Request' }, 400);
        return;
      }
      // One block per series and start, as the API's unique index on them keeps.
      if (state.focusBlocks.some((b) => b.series === body.series && b.start === body.start)) {
        json(res, { statusCode: 409, message: `Focus block series '${body.series}' already has a focus block starting ${body.start}`, error: 'Conflict', code: 'focus-block-exists' }, 409);
        return;
      }
      // An omitted deload choice is 'none', as the API's DEFAULT_FOCUS_DELOAD.
      const created = { deload: 'none', ...body, id, series: body.series ?? id, priority, version: 1 };
      // As the API: a block queued in a series keeps the wave of the one it follows, and a wave
      // starts on the block's start when that is later than today.
      const followed = state.focusBlocks
        .filter((b) => b.series === created.series && b.start < created.start)
        .sort((a, b) => b.start.localeCompare(a.start))[0];
      if (created.pool) created.pool = withMockWaveStarts(followed?.pool ?? [], created.pool, created.start > today ? created.start : today);
      state.focusBlocks.push(created);
      json(res, focusResponse(created, today), 201);
      return;
    }

    // PUT /focus/blocks/order — every block not ended, highest priority first
    if (method === 'PUT' && parts[1] === 'blocks' && parts[2] === 'order') {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      materializeFocusRollovers(today);
      const current = state.focusBlocks.filter((b) => focusStatus(b, today) !== 'ended').map((b) => b.id);
      const ids = body.ids ?? [];
      if (ids.length !== current.length || new Set(ids).size !== ids.length || ids.some((id) => !current.includes(id))) {
        json(res, { statusCode: 400, message: 'ids must list every focus block that has not ended, exactly once' }, 400);
        return;
      }
      for (const b of state.focusBlocks) {
        const index = ids.indexOf(b.id);
        if (index >= 0) b.priority = index + 1;
      }
      json(res, state.focusBlocks.map((b) => focusResponse(b, today)));
      return;
    }

    // PATCH /focus/blocks/:id
    if (method === 'PATCH' && parts[1] === 'blocks' && parts.length === 3) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      const existing = state.focusBlocks.find((b) => b.id === decodeURIComponent(parts[2]));
      if (!existing) {
        json(res, { statusCode: 404, message: 'Focus block not found' }, 404);
        return;
      }
      const { series: _series, priority: _priority, id: _id, version, ...patch } = body;
      if (version !== undefined && version !== focusVersion(existing)) {
        json(res, { statusCode: 409, message: 'Focus block changed since it was read', error: 'Conflict', code: 'focus-block-stale' }, 409);
        return;
      }
      const start = patch.start ?? existing.start;
      if (patch.pool) patch.pool = withMockWaveStarts(existing.pool, patch.pool, start > today ? start : today);
      Object.assign(existing, patch, { version: focusVersion(existing) + 1 });
      // As the API: another period drops a macrocycle block's dates (#2672).
      if (existing.period !== 'macrocycle') {
        delete existing.macrocycleStart;
        delete existing.end;
      }
      json(res, focusResponse(existing, today));
      return;
    }

    // DELETE /focus/blocks/:id — also declines an auto-roll the block was covering
    if (method === 'DELETE' && parts[1] === 'blocks' && parts.length === 3) {
      const id = decodeURIComponent(parts[2]);
      const target = state.focusBlocks.find((b) => b.id === id);
      if (!target) {
        json(res, { statusCode: 404, message: 'Focus block not found' }, 404);
        return;
      }
      // Only the predecessors whose roll the deleted block was covering: owed without it,
      // not with it, as the API's owesRoll asks.
      const series = state.focusBlocks.filter((b) => b.series === target.series);
      const remaining = series.filter((b) => b.id !== id);
      for (const b of remaining) {
        if (owesRoll(b, remaining) && !owesRoll(b, series)) b.onEnd = 'prompt';
      }
      state.focusBlocks = state.focusBlocks.filter((b) => b.id !== id);
      noContent(res);
      return;
    }

    // GET /focus/settings
    if (method === 'GET' && parts[1] === 'settings') {
      json(res, state.focusGuide);
      return;
    }

    // PUT /focus/settings
    if (method === 'PUT' && parts[1] === 'settings') {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      state.focusGuide = { sets: body.sets, minutes: body.minutes };
      json(res, state.focusGuide);
      return;
    }
  }

  // -------------------------------------------------------------------------
  // GET /lifts/metadata — every lift the user has stored metadata for (#1211). Empty after a
  // reset, so every lift reads its built-in defaults (#1017) until a PATCH stores a row.
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/lifts/metadata') {
    json(res, Object.values(state.liftMetadata));
    return;
  }

  // -------------------------------------------------------------------------
  // GET /lifts/:lift/metadata — like the real API (lift-metadata.controller.ts), any lift
  // gets a response: empty defaults when none is stored. Never a 404 (#1190).
  // -------------------------------------------------------------------------
  const metadataMatch = /^\/lifts\/([^/]+)\/metadata$/.exec(url.pathname);
  const emptyLiftMetadata = (lift) => ({
    lift,
    muscleGroups: [],
    secondaryMuscleGroups: [],
    substitutions: [],
    foundational: false,
    progression: null,
    progressionIncrement: null,
    repsLow: null,
    repsHigh: null,
    demoUrl: null,
  });
  if (method === 'GET' && metadataMatch) {
    const lift = decodeURIComponent(metadataMatch[1]);
    json(res, state.liftMetadata[lift] ?? emptyLiftMetadata(lift));
    return;
  }

  // PATCH /lifts/:lift/metadata — the import's Assign step saves a progression change (#1212), and
  // Manage Lifts saves the lift's settings with its how-to link (#2293). Stored, so GET reads it
  // back. The link is checked as the API's PatchLiftMetadataDto does: a string, trimmed, https://
  // only, with no character core's parseHttpUrl refuses, at most 500 characters, null to clear.
  if (method === 'PATCH' && metadataMatch) {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const lift = decodeURIComponent(metadataMatch[1]);
    const patch = { ...body };
    if (patch.demoUrl !== undefined && patch.demoUrl !== null) {
      const link = typeof patch.demoUrl === 'string' ? patch.demoUrl.trim() : '';
      patch.demoUrl = link;
      const message = [];
      if (/^https:\/\/.*[\s"<>\\^`{|}]/i.test(link)) {
        message.push('Your how-to video link can\'t contain a space or any of these characters: " < > \\ ^ ` { | }');
      } else if (!/^https:\/\//i.test(link) || !URL.canParse(link)) {
        message.push('Your how-to video link must be a web address starting with https://');
      }
      if (link.length > 500) message.push('Your how-to video link can be at most 500 characters');
      if (message.length > 0) {
        json(res, { statusCode: 400, message, error: 'Bad Request' }, 400);
        return;
      }
    }
    const saved = { ...(state.liftMetadata[lift] ?? emptyLiftMetadata(lift)), ...patch, lift };
    state.liftMetadata[lift] = saved;
    json(res, saved);
    return;
  }

  // -------------------------------------------------------------------------
  // GET /lifts/custom — list the user's custom lifts (#911)
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/lifts/custom') {
    json(res, state.customLifts);
    return;
  }

  // -------------------------------------------------------------------------
  // POST /lifts/custom — create a custom lift; 409 on a duplicate name (#911)
  // -------------------------------------------------------------------------
  if (method === 'POST' && url.pathname === '/lifts/custom') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    if (state.customLifts.some((l) => l.name === body.name)) {
      json(res, { statusCode: 409, message: `A lift named '${body.name}' already exists` }, 409);
      return;
    }
    const created = {
      id: `custom-${state.customLifts.length + 1}`,
      name: body.name,
      classification: body.classification,
      movementProfile: body.movementProfile ?? { patterns: [], jointActions: [], complexity: 'simple' },
      isBodyweightComponent: body.isBodyweightComponent ?? false,
      isCustom: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    state.customLifts.push(created);
    json(res, created, 201);
    return;
  }

  // -------------------------------------------------------------------------
  // GET /lifts/aliases (#1574) — the lifter's lift aliases. The mock's import commit ignores
  // `rememberLifts`, so there are never any.
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/lifts/aliases') {
    json(res, []);
    return;
  }

  // -------------------------------------------------------------------------
  // /lifts/complexes (#1495) — list, create, edit and delete barbell complexes; 409 on a taken
  // name. The mock doesn't check that each component names a lift.
  // -------------------------------------------------------------------------
  // As the API answers: each component with the name to show, a custom lift's for its id.
  const complexResponse = (c) => ({
    ...c,
    components: c.components.map((x) => ({
      ...x,
      name: state.customLifts.find((l) => l.id === x.lift)?.name ?? x.lift,
    })),
  });
  if (method === 'GET' && url.pathname === '/lifts/complexes') {
    // Then the built-in complexes (#1818), as the API lists them after the lifter's own. A copy of
    // core's COMPLEX_CATALOG, since the mock imports no workspace package; mock-api.test.ts checks it.
    json(res, [...state.barbellComplexes, ...BUILT_IN_COMPLEXES].map(complexResponse));
    return;
  }
  if (method === 'POST' && url.pathname === '/lifts/complexes') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    if (state.barbellComplexes.some((c) => c.name === body.name)) {
      json(res, { statusCode: 409, message: `You already have a complex named "${body.name}"` }, 409);
      return;
    }
    // As the API: a complex can't take a saved superset's or circuit's name (#1742).
    if (state.savedGroups.some((g) => g.name === body.name)) {
      json(res, { statusCode: 409, message: `A superset or circuit named '${body.name}' already exists` }, 409);
      return;
    }
    state.complexSeq += 1;
    const created = {
      id: `complex-${state.complexSeq}`,
      name: body.name,
      components: body.components,
      // Interval timing (#1556): `null` when the request sends none. PATCH sets or clears it below.
      interval: body.interval === undefined ? null : body.interval,
      // Its own training max (#1571), the same way.
      trainingMax: body.trainingMax === undefined ? null : body.trainingMax,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    state.barbellComplexes.push(created);
    json(res, complexResponse(created), 201);
    return;
  }
  const complexMatch = url.pathname.match(/^\/lifts\/complexes\/([^/]+)$/);
  if (complexMatch && (method === 'PATCH' || method === 'DELETE')) {
    const id = decodeURIComponent(complexMatch[1]);
    const existing = state.barbellComplexes.find((c) => c.id === id);
    if (!existing) {
      json(res, { statusCode: 404, message: 'Complex not found' }, 404);
      return;
    }
    if (method === 'DELETE') {
      state.barbellComplexes = state.barbellComplexes.filter((c) => c.id !== id);
      noContent(res);
      return;
    }
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    if (body.name !== undefined && state.barbellComplexes.some((c) => c.id !== id && c.name === body.name)) {
      json(res, { statusCode: 409, message: `You already have a complex named "${body.name}"` }, 409);
      return;
    }
    if (body.name !== undefined && state.savedGroups.some((g) => g.name === body.name)) {
      json(res, { statusCode: 409, message: `A superset or circuit named '${body.name}' already exists` }, 409);
      return;
    }
    Object.assign(existing, body);
    json(res, complexResponse(existing));
    return;
  }

  // -------------------------------------------------------------------------
  // /lifts/groups (#1742) — list, create, edit and delete saved groups; 409 on a name a group or
  // a complex has. The mock doesn't check the lifts.
  // -------------------------------------------------------------------------
  const groupResponse = (g) => ({
    ...g,
    lifts: g.lifts.map((lift) => ({ lift, name: state.customLifts.find((l) => l.id === lift)?.name ?? lift })),
  });
  // The API's two messages: a saved group's name, or a complex's (saved-group.controller.ts).
  const groupNameConflict = (name, exceptId) => {
    if (state.savedGroups.some((g) => g.id !== exceptId && g.name === name)) {
      return `A superset or circuit named '${name}' already exists`;
    }
    if (state.barbellComplexes.some((c) => c.name === name)) return `A complex named '${name}' already exists`;
    return null;
  };
  if (method === 'GET' && url.pathname === '/lifts/groups') {
    json(res, state.savedGroups.map(groupResponse));
    return;
  }
  if (method === 'POST' && url.pathname === '/lifts/groups') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const conflict = groupNameConflict(body.name);
    if (conflict) {
      json(res, { statusCode: 409, message: conflict }, 409);
      return;
    }
    state.groupSeq += 1;
    const created = { id: `group-${state.groupSeq}`, name: body.name, lifts: body.lifts, createdAt: '2026-01-01T00:00:00.000Z' };
    state.savedGroups.push(created);
    json(res, groupResponse(created), 201);
    return;
  }
  const groupMatch = url.pathname.match(/^\/lifts\/groups\/([^/]+)$/);
  if (groupMatch && (method === 'PATCH' || method === 'DELETE')) {
    const id = decodeURIComponent(groupMatch[1]);
    const existing = state.savedGroups.find((g) => g.id === id);
    if (!existing) {
      json(res, { statusCode: 404, message: `Group '${id}' not found` }, 404);
      return;
    }
    if (method === 'DELETE') {
      state.savedGroups = state.savedGroups.filter((g) => g.id !== id);
      noContent(res);
      return;
    }
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const conflict = body.name === undefined ? null : groupNameConflict(body.name, id);
    if (conflict) {
      json(res, { statusCode: 409, message: conflict }, 409);
      return;
    }
    Object.assign(existing, body);
    json(res, groupResponse(existing));
    return;
  }

  // -------------------------------------------------------------------------
  // /proposed-additions (#2853, #2854) — list, create, edit and delete, with the API's limits: at
  // most 100 entries, and a day the program has (its offset plus one). The mock takes any lift and
  // names it as given, or a custom lift by its name.
  // -------------------------------------------------------------------------
  const proposedResponse = (e) => ({
    ...e,
    liftName: state.customLifts.find((l) => l.id === e.lift)?.name ?? e.lift,
  });
  const proposedPlaceError = (programId, day) => {
    if (programId === null) return day === null ? null : 'A day needs a program';
    const program = state.customPrograms.find((p) => p.id === programId);
    if (!program) return `'${programId}' is not one of your programs`;
    const specs = state.customProgramSpecs.get(programId) ?? [];
    if (day !== null && !specs.some((r) => r.offset === day - 1)) return `'${program.name}' has no day ${day}`;
    return null;
  };
  if (method === 'GET' && url.pathname === '/proposed-additions') {
    json(res, state.proposedAdditions.map(proposedResponse));
    return;
  }
  if (method === 'POST' && url.pathname === '/proposed-additions') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const programId = body.programId ?? null;
    const day = body.day ?? null;
    const problem =
      state.proposedAdditions.length >= 100 ? 'You can keep up to 100 proposed additions' : proposedPlaceError(programId, day);
    if (problem) {
      json(res, { statusCode: 400, message: problem }, 400);
      return;
    }
    state.proposedSeq += 1;
    const created = {
      id: `proposed-${state.proposedSeq}`,
      lift: body.lift,
      programId,
      day,
      note: body.note || null,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, state.proposedSeq)).toISOString(),
    };
    state.proposedAdditions.push(created);
    json(res, proposedResponse(created), 201);
    return;
  }
  const proposedMatch = url.pathname.match(/^\/proposed-additions\/([^/]+)$/);
  if (proposedMatch && (method === 'PATCH' || method === 'DELETE')) {
    const id = decodeURIComponent(proposedMatch[1]);
    const existing = state.proposedAdditions.find((e) => e.id === id);
    if (method === 'DELETE') {
      state.proposedAdditions = state.proposedAdditions.filter((e) => e.id !== id);
      noContent(res);
      return;
    }
    if (!existing) {
      json(res, { statusCode: 404, message: `Proposed addition '${id}' not found` }, 404);
      return;
    }
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const programId = body.programId === undefined ? existing.programId : body.programId;
    const day = body.day !== undefined ? body.day : body.programId === null ? null : existing.day;
    const problem = proposedPlaceError(programId, day);
    if (problem) {
      json(res, { statusCode: 400, message: problem }, 400);
      return;
    }
    Object.assign(existing, {
      ...(body.lift !== undefined && { lift: body.lift }),
      programId,
      day,
      ...(body.note !== undefined && { note: body.note || null }),
    });
    json(res, proposedResponse(existing));
    return;
  }

  // -------------------------------------------------------------------------
  // /phases (#1563) — list, create, edit and delete phase stretches, with the API's rules
  // (planStretch in packages/core): no overlap within a setting, and a new stretch that starts
  // after an open one's start ends it the day before. The mock doesn't check phase names.
  // -------------------------------------------------------------------------
  const dayBefore = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const stretchEnd = (s) => s.endDate ?? '9999-12-31';
  const phaseClash = (candidate, exceptId) => {
    const others = state.phaseStretches.filter((s) => s.setting === candidate.setting && s.id !== exceptId);
    const open =
      exceptId === undefined ?
        others.find((s) => s.endDate === null && s.startDate < candidate.startDate)
      : undefined;
    const clash = others.find(
      (s) =>
        s !== open && s.startDate <= stretchEnd(candidate) && candidate.startDate <= stretchEnd(s),
    );
    return { open, clash };
  };
  const overlapMessage = (s) =>
    s.endDate === null ?
      `This overlaps the ${s.phase} stretch from ${s.startDate}, which has no end date`
    : `This overlaps the ${s.phase} stretch from ${s.startDate} to ${s.endDate}`;
  if (method === 'GET' && url.pathname === '/phases') {
    json(res, state.phaseStretches);
    return;
  }
  if (method === 'POST' && url.pathname === '/phases') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const candidate = { setting: body.setting, phase: body.phase, startDate: body.startDate, endDate: body.endDate ?? null };
    const { open, clash } = phaseClash(candidate);
    if (clash) {
      json(res, { statusCode: 409, message: overlapMessage(clash) }, 409);
      return;
    }
    if (open) open.endDate = dayBefore(candidate.startDate);
    state.phaseSeq += 1;
    const created = { id: `phase-${state.phaseSeq}`, ...candidate, focusSuggestionDismissed: false, createdAt: '2026-01-01T00:00:00.000Z' };
    state.phaseStretches.push(created);
    json(res, created, 201);
    return;
  }
  const phaseMatch = url.pathname.match(/^\/phases\/([^/]+)$/);
  if (phaseMatch && (method === 'PATCH' || method === 'DELETE')) {
    const id = decodeURIComponent(phaseMatch[1]);
    const existing = state.phaseStretches.find((s) => s.id === id);
    if (!existing) {
      json(res, { statusCode: 404, message: 'Phase stretch not found' }, 404);
      return;
    }
    if (method === 'DELETE') {
      state.phaseStretches = state.phaseStretches.filter((s) => s.id !== id);
      noContent(res);
      return;
    }
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const { ifPhase, ...changes } = body;
    if (ifPhase !== undefined && ifPhase !== existing.phase) {
      json(res, { statusCode: 409, message: `This stretch is now a ${existing.phase} phase` }, 409);
      return;
    }
    const candidate = { ...existing, ...changes };
    const { clash } = phaseClash(candidate, id);
    if (clash) {
      json(res, { statusCode: 409, message: overlapMessage(clash) }, 409);
      return;
    }
    // Another phase suggests another focus block, so the API forgets a dismissal (#2478).
    if (body.phase !== undefined && body.phase !== existing.phase) existing.focusSuggestionDismissed = false;
    Object.assign(existing, changes);
    json(res, existing);
    return;
  }

  // -------------------------------------------------------------------------
  // GET /lifts/modifications?lift= — a lift's modifications, which the logger reads (#1152).
  // The mock doesn't resolve lifts, so every lift lists every modification.
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/lifts/modifications') {
    json(res, state.liftModifications);
    return;
  }

  // GET /lifts/modifications/by-lift?lift=&lift= — every lift's at once, keyed by the name asked
  // (#1242), which is how the logger loads them. Like the single form, each lift lists every one.
  if (method === 'GET' && url.pathname === '/lifts/modifications/by-lift') {
    json(res, Object.fromEntries(url.searchParams.getAll('lift').map((lift) => [lift, state.liftModifications])));
    return;
  }

  // -------------------------------------------------------------------------
  // POST /lifts/modifications — the logger's inline Add; 409 on a duplicate name (#1152)
  // -------------------------------------------------------------------------
  if (method === 'POST' && url.pathname === '/lifts/modifications') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    if (state.liftModifications.some((m) => m.name === body.name)) {
      json(res, { statusCode: 409, message: `${body.lift} already has a modification named '${body.name}'` }, 409);
      return;
    }
    const created = {
      id: `mod-${state.liftModifications.length + 1}`,
      lift: body.lift,
      name: body.name,
      description: body.description ?? '',
      maxMode: body.maxMode ?? 'none',
      takesAmount: body.takesAmount ?? false,
      defaultAmount: body.defaultAmount ?? null,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    state.liftModifications.push(created);
    json(res, created, 201);
    return;
  }

  // -------------------------------------------------------------------------
  // PATCH /lifts/modifications/:id — the lift editor's edit; 409 on a taken name (#1153)
  // -------------------------------------------------------------------------
  if (method === 'PATCH' && parts[0] === 'lifts' && parts[1] === 'modifications' && parts.length === 3) {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const found = state.liftModifications.find((m) => m.id === parts[2]);
    if (!found) {
      json(res, { statusCode: 404, message: 'Lift modification not found' }, 404);
      return;
    }
    if (body.name !== undefined && state.liftModifications.some((m) => m.id !== found.id && m.name === body.name)) {
      json(res, { statusCode: 409, message: `${found.lift} already has a modification named '${body.name}'` }, 409);
      return;
    }
    Object.assign(found, body);
    json(res, found);
    return;
  }

  // -------------------------------------------------------------------------
  // GET /focus/blocks/:id/summary — an ended focus block's totals (#1059)
  // -------------------------------------------------------------------------
  if (method === 'GET' && parts[0] === 'focus' && parts[1] === 'blocks' && parts.length === 4 && parts[3] === 'summary') {
    const block = state.focusBlocks.find((b) => b.id === parts[2]);
    if (!block) {
      json(res, { statusCode: 404, message: 'Focus block not found' }, 404);
      return;
    }
    const { start, end } = focusRange(block);
    json(res, {
      blockId: block.id,
      rangeStart: start,
      rangeEnd: end,
      sessions: 12,
      sets: 68,
      volume: 18340,
      prs: [{ lift: 'Hammer Curl', weight: 40, reps: 12, previousWeight: 35, previousReps: 12 }],
    });
    return;
  }

  // -------------------------------------------------------------------------
  // GET /users/me/export: the end-of-central-directory record alone is a valid empty zip.
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/users/me/export') {
    const emptyZip = Buffer.alloc(22);
    emptyZip.writeUInt32LE(0x06054b50, 0);
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(emptyZip);
    return;
  }

  // -------------------------------------------------------------------------
  // Link a Google Sheet (#1433). Stands in for the API's OAuth routes: `authorize` returns a
  // Google URL for the spec to intercept, and the callback accepts only the code and state that
  // URL carries.
  // -------------------------------------------------------------------------
  if (url.pathname.startsWith('/integrations/google-sheet')) {
    const sheet = url.pathname.slice('/integrations/google-sheet'.length);
    if (method === 'GET' && sheet === '') {
      json(res, state.sheetLink);
      return;
    }
    if (!state.sheetLink.configured) {
      json(res, { statusCode: 503, error: 'google-sheet-unconfigured', message: 'Linking a Google Sheet is not set up here.' }, 503);
      return;
    }
    if (method === 'POST' && sheet === '/authorize') {
      json(res, { url: 'https://accounts.google.test/consent?state=mock-state' });
      return;
    }
    if (method === 'POST' && sheet === '/callback') {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      if (body.code !== 'mock-code' || body.state !== 'mock-state') {
        json(res, { statusCode: 400, error: 'google-sheet-state-invalid', message: 'This link attempt expired or is not yours. Try again.' }, 400);
        return;
      }
      state.sheetLink = { ...GOOGLE_SHEET_LINKED, lastMirroredAt: null };
      json(res, state.sheetLink);
      return;
    }
    if (method === 'DELETE' && sheet === '') {
      state.sheetLink = { configured: true, status: 'unlinked', spreadsheetUrl: null, lastMirroredAt: null, syncFailed: false };
      json(res, { revoked: true });
      return;
    }
    if (method === 'POST' && sheet === '/sync') {
      // The API's 409s name the link's state (#1444).
      if (state.sheetLink.status === 'needs_relink') {
        json(res, { statusCode: 409, error: 'google-sheet-needs-relink', message: 'Google access was removed. Link again.' }, 409);
        return;
      }
      if (state.sheetLink.status === 'sheet_missing') {
        json(res, { statusCode: 409, error: 'google-sheet-missing', message: 'The sheet was deleted or can’t be found.' }, 409);
        return;
      }
      if (state.sheetLink.status !== 'linked') {
        json(res, { statusCode: 409, error: 'google-sheet-not-linked', message: 'No Google Sheet is linked.' }, 409);
        return;
      }
      // The run finishes at once here: the mirror time moves and a failure clears.
      state.sheetLink = { ...state.sheetLink, lastMirroredAt: '2026-11-23T09:00:00.000Z', syncFailed: false };
      json(res, { queued: true }, 202);
      return;
    }
  }

  // -------------------------------------------------------------------------
  // Clear data and its backups (#1310). Clear refuses counts that differ from the stored ones,
  // as the API does, and leaves a 30-day backup.
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/users/me/training-data/counts') {
    json(res, state.trainingDataCounts);
    return;
  }
  if (method === 'POST' && url.pathname === '/users/me/training-data/clear') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    if (state.clearError) {
      json(res, { statusCode: 500, message: 'Couldn’t clear your training data.' }, 500);
      return;
    }
    if (JSON.stringify(body.counts) !== JSON.stringify(state.trainingDataCounts)) {
      json(res, { statusCode: 409, code: 'counts-changed', message: 'Your data has changed.', counts: state.trainingDataCounts }, 409);
      return;
    }
    const now = Date.now();
    const snapshot = {
      id: `snap-${state.snapshots.length + 1}`,
      kind: 'clear',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
      counts: state.trainingDataCounts,
    };
    state.snapshots.unshift(snapshot);
    state.trainingDataCounts = { ...NO_TRAINING_DATA };
    json(res, { snapshot });
    return;
  }
  if (method === 'GET' && url.pathname === '/users/me/snapshots') {
    json(res, state.snapshots);
    return;
  }
  // A backup's restore, delete and sets download (#2742), so a usability run and an e2e test can
  // take them. Restore adds the backup's counts back and removes it, as the API does.
  const snapshotPath = url.pathname.match(/^\/users\/me\/snapshots\/([^/]+)(\/restore|\/lift-records\/parts|\/lift-records)?$/);
  if (snapshotPath) {
    const [, id, action = ''] = snapshotPath;
    const snapshot = state.snapshots.find((s) => s.id === decodeURIComponent(id));
    if (method === 'DELETE' && action === '') {
      state.snapshots = state.snapshots.filter((s) => s !== snapshot);
      noContent(res);
      return;
    }
    if (!snapshot) {
      json(res, { statusCode: 404, message: 'Backup not found.' }, 404);
      return;
    }
    if (method === 'POST' && action === '/restore') {
      state.snapshots = state.snapshots.filter((s) => s !== snapshot);
      state.trainingDataCounts = Object.fromEntries(
        Object.entries(state.trainingDataCounts).map(([key, n]) => [key, n + snapshot.counts[key]]),
      );
      json(res, { restored: snapshot.counts });
      return;
    }
    if (method === 'GET' && action === '/lift-records/parts') {
      const rows = snapshot.counts.liftRecords;
      json(res, { rows, parts: rows > 0 ? [{ part: 1, rows, from: '2026-11-02', to: '2026-12-14' }] : [], split: 'mock-split' });
      return;
    }
    if (method === 'GET' && action === '/lift-records') {
      res.writeHead(200, { 'Content-Type': 'text/csv', 'Access-Control-Allow-Origin': '*' });
      res.end('Date,Lift,Weight,Reps\n2026-12-14,Squat,225,5\n');
      return;
    }
  }

  // -------------------------------------------------------------------------
  // GET /supplements (#1376): a small stack, product names and amounts only
  // -------------------------------------------------------------------------
  const supplementItem = (id, name, over = {}) => ({
    id, name, manufacturer: '', keyCompound: '', purpose: '', timing: '', shortNote: '', longNote: '', status: 'active',
    unverified: false, links: [], category: '', typicalRange: '', ingredients: [], doses: [], ...over,
  });
  const supplementStack = () => ({
    caffeineCutoff: '15:00',
    dayTypes: [
      { id: 'lift', name: 'Lift day', sessionTime: '16:30' },
      { id: 'rest', name: 'Rest day' },
    ],
    items: (state.supplementItems ??= supplementSeed()),
  });
  function supplementSeed() {
    const item = supplementItem;
    return [
      item('pre-x', 'Nutricost Pre-X', {
        keyCompound: '300 mg caffeine', timing: '30–60 min before',
        ingredients: [{ key: 'caffeine', amount: 300, unit: 'mg' }],
        doses: [{ slot: 'pre', amount: '1 scoop', servings: 1, dayTypes: ['lift'] }],
        reference: {
          uses: ['Alertness and focus before a hard session'],
          evidence: { level: 'strong', reason: 'Caffeine reliably improves performance.' },
          cautions: ['Can disturb sleep when taken late'],
          typicalRange: '3-6 mg/kg', sources: ['issn-caffeine'],
        },
      }),
      item('quest', 'Quest protein (vanilla milkshake)', {
        ingredients: [{ key: 'protein', amount: 24, unit: 'g' }],
        doses: [{ slot: 'post', amount: '1 scoop', servings: 1, dayTypes: ['lift'] }],
      }),
      item('glycine', 'Glycine', {
        doses: [{ slot: 'am', amount: '3 g', servings: 1, dayTypes: [] }],
      }),
      item('collagen', 'Hydrolyzed collagen peptides', {
        status: 'pending',
        doses: [{ slot: 'am', amount: '10 g', servings: 1, dayTypes: [] }],
      }),
    ];
  }

  if (method === 'GET' && url.pathname === '/supplements') {
    json(res, supplementStack());
    return;
  }

  // GET /supplements/changes, GET /supplements/as-of/:date and POST /supplements/items/:id/restore
  // (#1378): a change log kept in the mock's state, seeded with the stack's items added on Nov 18.
  // As-of is simplified: the current stack when the date is on or after the first change.
  const supplementChanges = () =>
    (state.supplementChanges ??= supplementSeed().map((item, i) => ({ seq: i + 1, date: '2026-11-18', type: 'added', item })));
  function supplementLog(type, body, date) {
    const log = supplementChanges();
    log.push({ seq: log.length + 1, date: date ?? '2026-11-21', type, ...body });
  }
  if (method === 'GET' && url.pathname === '/supplements/changes') {
    // The latest `limit` changes before `beforeSeq`, oldest first, as the API pages them.
    const beforeSeq = Number(url.searchParams.get('beforeSeq') ?? Infinity);
    const limit = Number(url.searchParams.get('limit') ?? 200);
    const page = supplementChanges().filter((c) => c.seq < beforeSeq);
    json(res, structuredClone(page.slice(Math.max(0, page.length - limit))));
    return;
  }
  const asOfPath = url.pathname.match(/^\/supplements\/as-of\/(\d{4}-\d{2}-\d{2})$/);
  if (method === 'GET' && asOfPath) {
    const first = supplementChanges()[0].date;
    json(res, structuredClone({
      items: asOfPath[1] < first ? [] : supplementStack().items,
      dayTypes: supplementStack().dayTypes,
      firstChangeDate: first,
      anomalies: [],
    }));
    return;
  }
  const restorePath = url.pathname.match(/^\/supplements\/items\/([^/]+)\/restore$/);
  if (method === 'POST' && restorePath) {
    const id = decodeURIComponent(restorePath[1]);
    const stack = supplementStack();
    if (stack.items.some((i) => i.id === id)) {
      json(res, { statusCode: 409, message: `Supplement item ${id} is in the stack` }, 409);
      return;
    }
    const removed = supplementChanges().filter((c) => c.type === 'removed' && c.item.id === id).pop();
    if (!removed) {
      json(res, { statusCode: 404, message: `No removed supplement item ${id}` }, 404);
      return;
    }
    stack.items.push(structuredClone(removed.item));
    supplementLog('restored', { itemId: id }, url.searchParams.get('today'));
    json(res, stack);
    return;
  }

  // Tiers 2 and 3 (#1381). A name with "beetroot" in it matches a product label; any other name the
  // catalog lacks matches none, so the form offers Suggest with AI. The AI answers a name with
  // "tart cherry" in it and is off for every other name.
  if (method === 'POST' && url.pathname === '/supplements/label-lookup') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const name = String(body.name ?? '').toLowerCase();
    json(res, name.includes('beetroot') ? {
      status: 'ready',
      suggestions: [{
        name: 'Beetroot Powder', keyCompound: 'Beetroot', suggestedDose: '1 scoop (10 g)', timing: '', suggestedSlot: 'pre',
        typicalRange: '', ingredients: [{ key: 'beetroot', amount: 10, unit: 'g' }], productType: 'Botanical',
        sources: [{ label: 'NIH Dietary Supplement Label Database', url: 'https://dsld.od.nih.gov/label/1' }],
      }],
    } : { status: 'none' });
    return;
  }
  if (method === 'POST' && url.pathname === '/supplements/ai-suggestion') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const name = String(body.name ?? '').toLowerCase();
    json(res, name.includes('tart cherry') ? {
      status: 'ready',
      provider: 'Mock AI',
      suggestion: {
        name: 'Tart cherry extract', keyCompound: 'Anthocyanins', suggestedDose: '480 mg', timing: 'Evening',
        suggestedSlot: 'pm', typicalRange: '480-1000 mg', ingredients: [{ key: 'tart-cherry', amount: 480, unit: 'mg' }],
        productType: '', sources: [],
      },
    } : { status: 'off' });
    return;
  }

  // POST /supplements/catalog (#1409, #1458): one entry, enough to autofill a name typed as "creatine".
  if (method === 'POST' && url.pathname === '/supplements/catalog') {
    const body = await readBody(req);
    const q = (typeof body?.name === 'string' ? body.name : '').toLowerCase();
    json(res, q !== '' && 'creatine monohydrate'.includes(q) ? [{
      key: 'creatine-monohydrate', name: 'Creatine monohydrate', aliases: ['creatine'], kind: 'compound',
      keyCompound: 'Creatine monohydrate', suggestedDose: '5 g', timing: 'Anytime or pre-workout', suggestedSlot: 'am',
      ingredients: [{ key: 'creatine', amount: 5, unit: 'g' }],
      reference: { uses: ['Strength'], evidence: { level: 'strong', reason: 'Well studied.' }, cautions: [], typicalRange: '3-5 g', sources: [] },
    }] : []);
    return;
  }

  // POST /supplements/items, PATCH and DELETE /supplements/items/:id (#1409): kept in the mock's state.
  if (method === 'POST' && url.pathname === '/supplements/items') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const stack = supplementStack();
    const created = supplementItem(`supp-new-${(state.supplementNextId = (state.supplementNextId ?? 0) + 1)}`, body.name, body);
    stack.items.push(created);
    json(res, { ...stack, id: created.id }, 201);
    return;
  }
  const supplementPath = url.pathname.match(/^\/supplements\/items\/([^/]+)$/);
  if (supplementPath && (method === 'PATCH' || method === 'DELETE')) {
    const stack = supplementStack();
    const index = stack.items.findIndex((i) => i.id === decodeURIComponent(supplementPath[1]));
    if (index < 0) {
      json(res, { statusCode: 404, message: 'No such item' }, 404);
      return;
    }
    if (method === 'DELETE') {
      const [removed] = stack.items.splice(index, 1);
      supplementLog('removed', { item: removed }, url.searchParams.get('today'));
    }
    else {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      Object.assign(stack.items[index], body);
    }
    json(res, stack);
    return;
  }

  // POST /supplements/doses/move (#1410): the doses `doses` names, or the listed items' doses in
  // `from`, go to `to`.
  if (method === 'POST' && url.pathname === '/supplements/doses/move') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const stack = supplementStack();
    for (const item of stack.items.filter((i) => body.itemIds.includes(i.id))) {
      const named = body.doses?.filter((r) => r.itemId === item.id);
      const moves = (d, i) => (named ? named.some((r) => r.index === i && r.slot === d.slot) : d.slot === body.from);
      item.doses = item.doses.map((d, i) => (moves(d, i) ? { ...d, slot: body.to, dayTypes: body.dayTypes ?? d.dayTypes } : d));
    }
    json(res, stack);
    return;
  }

  // POST /supplements/mixes (#1410) and POST /supplements/mixes/:id/parts (#2314): a new mix takes
  // the first item's place and doses; adding to a mix folds each item in, and merges another mix's
  // parts in. Folded items are kept in `state.supplementFolded`, so POST /supplements/mixes/:id/split
  // puts them back in the mix's place.
  const partOf = (i) => ({ itemId: i.id, name: i.name, ingredients: i.ingredients });
  const fold = (items) => {
    state.supplementFolded ??= {};
    for (const i of items) if (!i.parts) state.supplementFolded[i.id] = i;
  };
  const mixSplitPath = url.pathname.match(/^\/supplements\/mixes\/([^/]+)\/split$/);
  if (method === 'POST' && mixSplitPath) {
    const stack = supplementStack();
    const mix = stack.items.find((i) => i.id === decodeURIComponent(mixSplitPath[1]));
    if (!mix?.parts) {
      json(res, { statusCode: 400, message: 'Not a mix' }, 400);
      return;
    }
    const back = mix.parts.map((p) => state.supplementFolded?.[p.itemId]).filter(Boolean);
    state.supplementItems = stack.items.flatMap((i) => (i === mix ? back : [i]));
    json(res, supplementStack());
    return;
  }
  if (method === 'POST' && url.pathname === '/supplements/mixes') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const stack = supplementStack();
    const parts = body.itemIds.map((id) => stack.items.find((i) => i.id === id)).filter(Boolean);
    fold(parts);
    const id = `supp-mix-${(state.supplementNextId = (state.supplementNextId ?? 0) + 1)}`;
    const mix = supplementItem(id, body.name, { status: parts[0].status, doses: parts[0].doses, parts: parts.map(partOf) });
    const at = stack.items.indexOf(parts[0]);
    state.supplementItems = stack.items.flatMap((i, n) => (n === at ? [mix] : parts.includes(i) ? [] : [i]));
    json(res, { ...supplementStack(), id });
    return;
  }
  const mixPartsPath = url.pathname.match(/^\/supplements\/mixes\/([^/]+)\/parts$/);
  if (method === 'POST' && mixPartsPath) {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const stack = supplementStack();
    const mix = stack.items.find((i) => i.id === decodeURIComponent(mixPartsPath[1]));
    if (!mix?.parts) {
      json(res, { statusCode: 400, message: 'Not a mix' }, 400);
      return;
    }
    const added = stack.items.filter((i) => i !== mix && body.itemIds.includes(i.id));
    fold(added);
    mix.parts = [...mix.parts, ...added.flatMap((i) => i.parts ?? [partOf(i)])];
    state.supplementItems = stack.items.filter((i) => !added.includes(i));
    json(res, supplementStack());
    return;
  }

  // POST /supplements/items/remove (#1414): the listed items go in one write, or a 404 removes none.
  if (method === 'POST' && url.pathname === '/supplements/items/remove') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const stack = supplementStack();
    const unknown = body.itemIds.find((id) => !stack.items.some((i) => i.id === id));
    if (unknown !== undefined) {
      json(res, { statusCode: 404, message: `No supplement item ${unknown}` }, 404);
      return;
    }
    // Each one is logged as removed, for History's Restore (#1378).
    for (const item of stack.items.filter((i) => body.itemIds.includes(i.id))) {
      supplementLog('removed', { item }, url.searchParams.get('today'));
    }
    state.supplementItems = stack.items.filter((i) => !body.itemIds.includes(i.id));
    json(res, supplementStack());
    return;
  }

  // POST /supplements/import/google-sheet (#1379): a canned sheet, whatever the link. One tab has no
  // Compound column, as a lifter's workbook often does.
  if (method === 'POST' && url.pathname === '/supplements/import/google-sheet') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const tab = (name, rows) => ({ name, rows, links: rows.map((r) => r.map(() => '')), skipReason: null });
    json(res, {
      tabs: [
        tab('Notes', [['Date', 'Text'], ['11/1/2026', 'Started the stack']]),
        tab('Supplements', [
          ['Compound', 'Amount', 'Timing', 'Purpose', 'Notes'],
          ['Melatonin', '1-10mg', 'bedtime', 'sleep induction', 'more doesn’t induce sleep faster'],
          ['Iron', '18mg', 'anytime', 'red blood cells', ''],
          ['Nitrates', '???', '???', 'exercise agonist', ''],
        ]),
      ],
    });
    return;
  }

  // POST /supplements/import (#1379): the reviewed rows become items in one write, each logged as an
  // `added` change noted "Imported from <source>", as the API does, so History shows where they came from.
  if (method === 'POST' && url.pathname === '/supplements/import') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const stack = supplementStack();
    const dayTypeIds = stack.dayTypes.map((d) => d.id);
    // An update (#2216) sets only the fields it names, logged as the API logs a PATCH: changed
    // details as one edit, doses as a move, status as a start or move to pending. As the API does,
    // an import with nothing in it, two updates for one item, or an unknown id refuses all.
    const updates = body.updates ?? [];
    if (body.rows.length === 0 && updates.length === 0) {
      json(res, { statusCode: 400, message: 'An import needs at least one row or update' }, 400);
      return;
    }
    if (new Set(updates.map((u) => u.itemId)).size !== updates.length) {
      json(res, { statusCode: 400, message: 'An import updates each item at most once' }, 400);
      return;
    }
    if (updates.some((u) => !stack.items.some((i) => i.id === u.itemId))) {
      json(res, { statusCode: 404, message: 'No such item' }, 404);
      return;
    }
    const today = url.searchParams.get('today');
    // Key order doesn't matter, as in the API's `isSameData`.
    const canonical = (v) =>
      JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0))) : x));
    const same = (a, b) => canonical(a) === canonical(b);
    for (const { itemId, doses, status, ...fields } of updates) {
      const item = stack.items.find((i) => i.id === itemId);
      const changes = Object.fromEntries(Object.entries(fields).filter(([k, v]) => !same(v, item[k])));
      if (Object.keys(changes).length > 0) supplementLog('edited', { itemId, changes }, today);
      if (doses !== undefined && !same(doses, item.doses)) supplementLog('moved', { itemId, doses }, today);
      if (status !== undefined && status !== item.status) supplementLog(status === 'active' ? 'started' : 'moved_to_pending', { itemId }, today);
      Object.assign(item, fields, doses === undefined ? {} : { doses }, status === undefined ? {} : { status });
    }
    for (const row of body.rows) {
      // The file's own columns (#2216), as the API keeps them; `purpose` comes with the row's text fields.
      const fromFile = Object.fromEntries(['manufacturer', 'keyCompound', 'category', 'typicalRange', 'ingredients'].filter((k) => row[k] !== undefined).map((k) => [k, row[k]]));
      const created = supplementItem(`supp-new-${(state.supplementNextId = (state.supplementNextId ?? 0) + 1)}`, row.name, {
        ...fromFile,
        timing: row.timing, purpose: row.purpose ?? '', shortNote: row.shortNote, longNote: row.longNote, links: row.links, status: row.status,
        ...(row.catalogKey === undefined ? {} : { catalogKey: row.catalogKey }),
        // A workout-slot dose takes every day type, as the API does.
        doses: row.doses.map((d) => (['pre', 'intra', 'post'].includes(d.slot) && d.dayTypes.length === 0 ? { ...d, dayTypes: dayTypeIds } : d)),
      });
      stack.items.push(created);
      supplementLog('added', { item: structuredClone(created), note: `Imported from ${body.source}` }, url.searchParams.get('today'));
    }
    json(res, supplementStack());
    return;
  }

  // POST /supplements/items/status (#1410, #1411): the listed items' status.
  if (method === 'POST' && url.pathname === '/supplements/items/status') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const stack = supplementStack();
    for (const item of stack.items.filter((i) => body.itemIds.includes(i.id))) item.status = body.status;
    json(res, stack);
    return;
  }

  // -------------------------------------------------------------------------
  // GET /physique?today= (#2276) and GET/PATCH /users/me/settings/physique
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/physique') {
    const today = url.searchParams.get('today');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(today ?? '')) {
      json(res, { statusCode: 400, message: 'today is required (YYYY-MM-DD)' }, 400);
      return;
    }
    json(res, physiqueResponse(today));
    return;
  }
  if (method === 'GET' && url.pathname === '/users/me/settings/physique') {
    json(res, physiqueSettingsResponse());
    return;
  }
  if (method === 'PATCH' && url.pathname === '/users/me/settings/physique') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    // A body with neither would save nothing, so the API refuses it, as it does an age without a date.
    if (body.age === undefined && body.settings === undefined && body.maintenanceRange === undefined) {
      json(res, { statusCode: 400, message: 'Send age, settings, maintenanceRange or a mix of them' }, 400);
      return;
    }
    // The API refuses a range core's findMaintenanceRangeProblem refuses; the form checks the same
    // rule before sending, so the mock only keeps the order check.
    if (body.maintenanceRange && !(body.maintenanceRange.bottom < body.maintenanceRange.top)) {
      json(res, { statusCode: 400, message: 'The bottom must be below the top.' }, 400);
      return;
    }
    const today = url.searchParams.get('today');
    if (body.age !== undefined && body.age !== null && !/^\d{4}-\d{2}-\d{2}$/.test(today ?? '')) {
      json(res, { statusCode: 400, message: 'today is required (YYYY-MM-DD)' }, 400);
      return;
    }
    if (body.age !== undefined) {
      state.physiqueAge = body.age;
      state.physiqueAgeSetOn = body.age === null ? null : today;
    }
    if (body.settings !== undefined) state.physiqueSettings = body.settings;
    if (body.maintenanceRange !== undefined) state.maintenanceRange = body.maintenanceRange;
    json(res, physiqueSettingsResponse());
    return;
  }

  // -------------------------------------------------------------------------
  // GET/PUT /users/me/settings/timer (#2375): stored as sent, where the API also normalizes
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/users/me/settings/timer') {
    json(res, { settings: state.timerSettings });
    return;
  }
  if (method === 'PUT' && url.pathname === '/users/me/settings/timer') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    if (typeof body.settings !== 'object' || body.settings === null) {
      json(res, { statusCode: 400, message: 'settings must be an object' }, 400);
      return;
    }
    state.timerSettings = body.settings;
    json(res, { settings: state.timerSettings });
    return;
  }

  // -------------------------------------------------------------------------
  // GET/PUT /equipment (#2287)
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/equipment') {
    json(res, { equipment: state.equipment });
    return;
  }
  if (method === 'PUT' && url.pathname === '/equipment') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    if (body.equipment !== null && !Array.isArray(body.equipment)) {
      json(res, { statusCode: 400, message: 'equipment must be a list or null' }, 400);
      return;
    }
    state.equipment = body.equipment;
    json(res, { equipment: state.equipment });
    return;
  }

  // -------------------------------------------------------------------------
  // GET /users/me/settings
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/users/me/settings') {
    json(res, {
      activeProgram: state.activeProgram,
      workoutSchedule: state.workoutSchedule,
      defaultWeightIncrement: state.defaultWeightIncrement,
      unit: state.unit,
      lengthUnit: state.lengthUnit ?? (state.unit === 'kg' ? 'cm' : 'in'),
      defaultProgression: state.defaultProgression,
      bodyFatFormula: state.bodyFatFormula,
      midThighDistanceCm: midThighDistanceFor(state),
      phaseSuggestionDays: state.phaseSuggestionDays ?? 14,
      complianceGoal: state.complianceGoal ?? DEFAULT_COMPLIANCE_GOAL,
    });
    return;
  }

  // -------------------------------------------------------------------------
  // GET /compliance?today= (#3339): a fixed quarter, against the saved goal. The skip reasons are
  // two from past macrocycles, so Excessive fatigue recurs, plus a reason on each workout skipped
  // here with one, counted as in a third macrocycle.
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/compliance') {
    const today = url.searchParams.get('today') ?? '2026-12-31';
    const windowStart = new Date(Date.parse(`${today}T00:00:00Z`) - 90 * 86_400_000).toISOString().slice(0, 10);
    if (state.nothingDue) {
      json(res, { windowStart, windowEnd: today, due: 0, done: 0, missed: 0, legitimateMisses: 0, percent: null, goal: state.complianceGoal ?? DEFAULT_COMPLIANCE_GOAL, reasons: [] });
      return;
    }
    const counts = new Map([
      ['excessive_fatigue', { count: 2, macrocycles: 2 }],
      ['travel', { count: 1, macrocycles: 1 }],
    ]);
    // The mock's skips are all in macrocycle 1, so a reason gains one macrocycle however many
    // workouts it skipped there; the API counts distinct macrocycles (rule-333).
    const skippedFor = new Set();
    for (const { reasonCode } of state.skippedWorkouts.values()) {
      if (!reasonCode) continue;
      const entry = counts.get(reasonCode) ?? { count: 0, macrocycles: 0 };
      const macrocycles = entry.macrocycles + (skippedFor.has(reasonCode) ? 0 : 1);
      skippedFor.add(reasonCode);
      counts.set(reasonCode, { count: entry.count + 1, macrocycles });
    }
    const reasons = SKIP_REASONS
      .filter((r) => counts.has(r))
      .map((r) => ({
        reason: r,
        ...counts.get(r),
        recurring: LEGITIMATE_SKIP_REASONS.has(r) && counts.get(r).macrocycles >= RECURRING_MACROCYCLES,
      }));
    // The two misses (#3492): one in the current macrocycle, which opens its workout, and one in
    // another program, which no workout page shows. A workout skipped here joins them, dated
    // today, with its reason, so a reason recorded in either app shows in History's list.
    const skippedHere = [...state.skippedWorkouts.entries()].map(([workoutNum, { reasonCode }]) => ({
      date: today, program: '5-3-1', macrocycleNum: 1, workoutNum, skipReason: reasonCode ?? null, skipped: true, current: true,
    }));
    const missedWorkouts = [
      ...skippedHere,
      { date: '2026-12-22', program: '5-3-1', macrocycleNum: 1, workoutNum: 3, skipReason: null, skipped: false, current: true },
      { date: '2026-11-10', program: 'starting-strength', macrocycleNum: 1, workoutNum: 2, skipReason: 'excessive_fatigue', skipped: true, current: false },
    ].filter((w, i, all) => all.findIndex((o) => o.program === w.program && o.workoutNum === w.workoutNum) === i);
    const missed = missedWorkouts.length;
    const legitimateMisses = missedWorkouts.filter((w) => LEGITIMATE_SKIP_REASONS.has(w.skipReason)).length;
    const due = 12 + missed;
    json(res, { windowStart, windowEnd: today, due, done: 12, missed, legitimateMisses, percent: Math.round((100 * 12) / due), goal: state.complianceGoal ?? DEFAULT_COMPLIANCE_GOAL, reasons, missedWorkouts });
    return;
  }

  // -------------------------------------------------------------------------
  // PATCH /users/me/settings
  // -------------------------------------------------------------------------
  if (method === 'PATCH' && url.pathname === '/users/me/settings') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    if ('workoutSchedule' in body) state.workoutSchedule = body.workoutSchedule;
    if ('defaultWeightIncrement' in body) state.defaultWeightIncrement = body.defaultWeightIncrement;
    if ('unit' in body) state.unit = body.unit;
    if ('lengthUnit' in body) state.lengthUnit = body.lengthUnit;
    if ('bodyFatFormula' in body) state.bodyFatFormula = body.bodyFatFormula;
    if ('midThighDistanceCm' in body) state.midThighDistanceCm = body.midThighDistanceCm;
    if ('phaseSuggestionDays' in body) state.phaseSuggestionDays = body.phaseSuggestionDays;
    // null clears the goal, which is then served as the default 90, as the API's resolveComplianceGoal does.
    if ('complianceGoal' in body) state.complianceGoal = body.complianceGoal;
    // Replaced whole, an omitted increment or range end stored as null, as the real API does (#1210).
    if ('defaultProgression' in body) {
      const d = body.defaultProgression;
      state.defaultProgression = d && {
        type: d.type,
        increment: d.increment ?? null,
        repsLow: d.repsLow ?? null,
        repsHigh: d.repsHigh ?? null,
      };
    }
    json(res, {
      activeProgram: state.activeProgram,
      workoutSchedule: state.workoutSchedule,
      defaultWeightIncrement: state.defaultWeightIncrement,
      unit: state.unit,
      lengthUnit: state.lengthUnit ?? (state.unit === 'kg' ? 'cm' : 'in'),
      defaultProgression: state.defaultProgression,
      bodyFatFormula: state.bodyFatFormula,
      midThighDistanceCm: midThighDistanceFor(state),
      phaseSuggestionDays: state.phaseSuggestionDays ?? 14,
      complianceGoal: state.complianceGoal ?? DEFAULT_COMPLIANCE_GOAL,
    });
    return;
  }

  // -------------------------------------------------------------------------
  // GET /users/me/recorded-programs (#1454, #1304): the programs holding sets. Both hold macrocycles
  // too, so ?macrocycles=true changes nothing here. The fixtures are 5-3-1's, and an Assign commit
  // adds its program. The seeded custom program's id isn't a UUID, so custom programs are left out:
  // the pickers would never read a real custom id as a template.
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/users/me/recorded-programs') {
    const programs = new Set(['5-3-1']);
    if (state.assignedMacrocycles.length > 0) programs.add(state.assignedProgram);
    for (const p of state.customPrograms) programs.delete(p.id);
    json(res, [...programs].sort());
    return;
  }

  // -------------------------------------------------------------------------
  // GET /programs/custom
  // -------------------------------------------------------------------------
  if (method === 'GET' && url.pathname === '/programs/custom') {
    json(res, state.customPrograms);
    return;
  }

  // -------------------------------------------------------------------------
  // POST /programs/custom — create a custom program (echoes the posted specs)
  // -------------------------------------------------------------------------
  if (method === 'POST' && url.pathname === '/programs/custom') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const created = {
      // A UUID, as the API's is: the web app reads a custom program's spec fresh by that, and
      // caches any other program's for an hour (`fetchProgramSpec`).
      id: `00000000-0000-4000-8000-${String(state.customPrograms.length + 1).padStart(12, '0')}`,
      name: body.name ?? 'Custom Program',
      description: body.description ?? null,
      baseTemplate: body.baseTemplate ?? null,
      lengthWeeks: body.lengthWeeks ?? null,
      createdAt: '2026-01-01',
      specs: Array.isArray(body.specs) ? body.specs : [],
    };
    // The list (summary) response has no length, as the real one (#1552).
    const { specs: _specs, lengthWeeks: _lengthWeeks, ...summary } = created;
    state.customPrograms.push(summary);
    state.customProgramLengths.set(created.id, created.lengthWeeks);
    state.customProgramSpecs.set(created.id, created.specs);
    json(res, created, 201);
    return;
  }

  // -------------------------------------------------------------------------
  // GET /programs/custom/:id — a saved custom program with its rows (#2067)
  // -------------------------------------------------------------------------
  if (method === 'GET' && parts[0] === 'programs' && parts[1] === 'custom' && parts.length === 3) {
    const id = decodeURIComponent(parts[2]);
    const summary = state.customPrograms.find((p) => p.id === id);
    // Only a program saved through this mock has rows; a seeded summary with none is a missing
    // fixture, so it 404s loudly rather than opening an empty editor.
    if (!summary || !state.customProgramSpecs.has(id)) {
      json(res, { statusCode: 404, message: 'Custom program not found' }, 404);
      return;
    }
    json(res, {
      ...summary,
      lengthWeeks: state.customProgramLengths.get(id) ?? null,
      specs: state.customProgramSpecs.get(id),
    });
    return;
  }

  // -------------------------------------------------------------------------
  // PUT /programs/custom/:id — update a custom program (echoes the posted specs).
  // Declared before the generic /programs/:program/... block so :program is not
  // matched as "custom".
  // -------------------------------------------------------------------------
  if (method === 'PUT' && parts[0] === 'programs' && parts[1] === 'custom' && parts.length === 3) {
    const id = decodeURIComponent(parts[2]);
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const existing = state.customPrograms.find((p) => p.id === id);
    const updated = {
      id,
      name: body.name ?? 'Custom Program',
      description: body.description ?? null,
      baseTemplate: body.baseTemplate ?? existing?.baseTemplate ?? null,
      // As the real API: left out keeps the stored length, null clears it.
      lengthWeeks: 'lengthWeeks' in body ? body.lengthWeeks : (state.customProgramLengths.get(id) ?? null),
      createdAt: existing?.createdAt ?? '2026-01-01',
      specs: Array.isArray(body.specs) ? body.specs : [],
    };
    // Mirror POST: persist to state so a later GET /programs/custom reflects the
    // edit — an edit-mode e2e asserting a rename would otherwise pass on stale data.
    const { specs: _specs, lengthWeeks: _lengthWeeks, ...summary } = updated;
    state.customProgramLengths.set(id, updated.lengthWeeks);
    state.customProgramSpecs.set(id, updated.specs);
    if (existing) Object.assign(existing, summary);
    else state.customPrograms.push(summary);
    json(res, updated);
    return;
  }

  // -------------------------------------------------------------------------
  // /body-weight — the lifter's weigh-ins (#1627). The list keeps what a spec saves, since a
  // refresh of the History page (a dev-server recompile can trigger one) replaces the Body weight
  // tab's list with it (#1629). `latest` is a 404 until a spec saves a weigh-in.
  // -------------------------------------------------------------------------
  if (parts[0] === 'body-weight') {
    if (method === 'GET' && parts.length === 1) {
      const from = url.searchParams.get('from') ?? '';
      const to = url.searchParams.get('to') ?? '9999-12-31';
      json(
        res,
        [...state.bodyWeights.values()]
          .filter((e) => e.date >= from && e.date <= to)
          .sort((a, b) => a.date.localeCompare(b.date)),
      );
      return;
    }
    // The weigh-in with the latest date, as the API answers it (#2119); 404 before any.
    if (method === 'GET' && parts[1] === 'latest') {
      const [latest] = [...state.bodyWeights.values()].sort((a, b) => b.date.localeCompare(a.date));
      if (latest) json(res, latest);
      else json(res, { statusCode: 404, message: 'No body weight recorded' }, 404);
      return;
    }
    // Weigh-ins found in notes (#1630): one new date, and a date with two weights.
    if (method === 'GET' && parts[1] === 'note-candidates') {
      const source = (note) => [{ lift: 'Chin-up', note }];
      json(res, [
        { date: '2025-12-18', weight: 178.6, unit: 'lbs', sources: source('178.6'), conflict: false },
        { date: '2025-12-20', weight: 179, unit: 'lbs', sources: source('179'), conflict: true },
        { date: '2025-12-20', weight: 180, unit: 'lbs', sources: source('180, felt heavy'), conflict: true },
      ]);
      return;
    }
    if (method === 'POST' && parts[1] === 'batch') {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      for (const e of body.entries) state.bodyWeights.set(e.date, { date: e.date, weight: e.weight, unit: e.unit });
      noContent(res);
      return;
    }
    if (method === 'PUT' && parts.length === 2) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      state.bodyWeights.set(parts[1], { date: parts[1], weight: body.weight, unit: body.unit });
      noContent(res);
      return;
    }
    if (method === 'DELETE' && parts.length === 2) {
      state.bodyWeights.delete(parts[1]);
      noContent(res);
      return;
    }
  }

  // -------------------------------------------------------------------------
  // /measurements — the lifter's body measurements (#1865, #1866). A PUT records each value sent
  // and, as the API does, removes a limb's other form on that date.
  // -------------------------------------------------------------------------
  if (parts[0] === 'measurements') {
    // GET /measurements/body-fat?method= — one method's body-fat history (#2071, #2072). The mock
    // calculates only Relative Fat Mass, from each date's natural waist and the newest height.
    if (method === 'GET' && parts.length === 2 && parts[1] === 'body-fat') {
      const all = [...state.measurements.values()];
      const toCm = (m) => (m.unit === 'in' ? m.value * 2.54 : m.value);
      const readings = all
        .filter((m) => m.kind === 'body_fat')
        .map((m) => ({ date: m.date, method: m.method ?? 'not_recorded', percent: m.value, calculated: false }));
      const heights = all.filter((m) => m.kind === 'height').sort((a, b) => a.date.localeCompare(b.date));
      if (state.bodyFatFormula && heights.length > 0) {
        for (const waist of all.filter((m) => m.kind === 'natural_waist' && m.side === 'none')) {
          const height = heights.filter((h) => h.date <= waist.date).pop() ?? heights[0];
          const percent = 64 - (20 * toCm(height)) / toCm(waist) + (state.bodyFatFormula === 'female' ? 12 : 0);
          readings.push({ date: waist.date, method: 'relative_fat_mass', percent: Math.round(percent * 10) / 10, calculated: true });
        }
      }
      readings.sort((a, b) => a.date.localeCompare(b.date));
      const newestFirst = [...readings].reverse();
      const methods = [...new Set(newestFirst.map((r) => r.method))];
      const chosen = url.searchParams.get('method') ?? methods[0] ?? null;
      json(res, {
        formula: state.bodyFatFormula,
        methods,
        method: chosen,
        readings: readings.filter((r) => r.method === chosen),
      });
      return;
    }
    if (method === 'GET' && parts.length === 1) {
      // `kind` keeps one kind and `excludeKind` leaves one out (#1928), as the API does.
      const kind = url.searchParams.get('kind');
      const excludeKind = url.searchParams.get('excludeKind');
      json(
        res,
        [...state.measurements.values()].filter((m) => (!kind || m.kind === kind) && m.kind !== excludeKind).sort(
          (a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.side.localeCompare(b.side),
        ),
      );
      return;
    }
    if (method === 'PUT' && parts.length === 2) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      const date = parts[1];
      for (const v of body.values) {
        const side = v.side ?? 'none';
        // Body fat is kept per method (#2071), a value without one as not recorded.
        const fatMethod = v.kind === 'body_fat' ? (v.method ?? 'not_recorded') : '';
        const others = side === 'none' ? ['left', 'right'] : ['none'];
        for (const o of others) state.measurements.delete(`${date}|${v.kind}|${o}|`);
        state.measurements.set(`${date}|${v.kind}|${side}|${fatMethod}`, {
          date,
          kind: v.kind,
          side,
          value: v.value,
          unit: v.unit,
          ...(fatMethod && { method: fatMethod }),
        });
      }
      noContent(res);
      return;
    }
    // DELETE /measurements/:date/:kind?side= removes one value; one already gone counts (#1999).
    if (method === 'DELETE' && parts.length === 3) {
      const side = url.searchParams.get('side') ?? 'none';
      const fatMethod = parts[2] === 'body_fat' ? (url.searchParams.get('method') ?? 'not_recorded') : '';
      state.measurements.delete(`${parts[1]}|${parts[2]}|${side}|${fatMethod}`);
      noContent(res);
      return;
    }
  }

  // -------------------------------------------------------------------------
  // /non-cycle-workouts — training outside any program (#1184)
  // -------------------------------------------------------------------------
  if (parts[0] === 'non-cycle-workouts') {
    if (method === 'GET' && parts.length === 1) {
      json(res, state.nonCycleRecords.slice().sort((a, b) => b.date.localeCompare(a.date) || b.workoutNum - a.workoutNum));
      return;
    }
    if (method === 'POST' && parts.length === 1) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      const workoutNum = Math.max(0, ...state.nonCycleRecords.map((r) => r.workoutNum)) + 1;
      const record = nonCycleRecord({ ...body, workoutNum });
      state.nonCycleRecords.push(record);
      json(res, nonCycleWorkout(workoutNum), 201);
      return;
    }
    const workout = parts.length === 2 ? nonCycleWorkout(Number(parts[1])) : null;
    if (!workout) {
      json(res, { statusCode: 404, message: 'Not found' }, 404);
      return;
    }
    if (method === 'GET') {
      json(res, workout);
      return;
    }
    if (method === 'DELETE') {
      state.nonCycleRecords = state.nonCycleRecords.filter((r) => r.workoutNum !== workout.workoutNum);
      noContent(res);
      return;
    }
  }

  if (parts[0] === 'programs' && parts[1] === 'non-cycle' && parts[2] === 'lift-records') {
    // DELETE /programs/non-cycle/lift-records/:id: one set (#1996); the last one takes its workout.
    if (method === 'DELETE' && parts.length === 4) {
      const id = decodeURIComponent(parts[3]);
      if (!state.nonCycleRecords.some((r) => r.id === id)) {
        json(res, { statusCode: 404, message: 'Lift record not found' }, 404);
        return;
      }
      state.nonCycleRecords = state.nonCycleRecords.filter((r) => r.id !== id);
      noContent(res);
      return;
    }
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    if (method === 'POST' && parts.length === 3) {
      const record = nonCycleRecord(body);
      state.nonCycleRecords.push(record);
      json(res, record, 201);
      return;
    }
    const record = state.nonCycleRecords.find((r) => r.id === decodeURIComponent(parts[3] ?? ''));
    if (method === 'PATCH' && record) {
      Object.assign(record, body);
      json(res, record);
      return;
    }
    json(res, { statusCode: 404, message: 'Not found' }, 404);
    return;
  }

  // GET /macrocycles/next?program=&from= (#2316): the maxes the next macrocycle starts from. As in
  // POST /programs/:p/macrocycles below, ending the current macrocycle moves only squat, so the
  // form shows one recalculated max and three stored ones.
  if (method === 'GET' && url.pathname === '/macrocycles/next') {
    const program = url.searchParams.get('program') ?? state.activeProgram;
    const from = url.searchParams.get('from') ?? state.activeProgram;
    const ending = state.noCurrentMacrocycle ? null : { program: from, macrocycleNum: state.macrocycleNum };
    const names = { Squat: 'Squat', 'bench-press': 'Bench Press', deadlift: 'Deadlift', 'overhead-press': 'Overhead Press' };
    const maxes = state.trainingMaxes.map((m) => ({
      lift: m.lift,
      name: names[m.lift] ?? m.lift,
      stored: program === from ? m.weight : null,
      suggested:
        ending && m.lift === 'Squat'
          ? { weight: m.weight + 10, source: { kind: 'recalculated', program: from, macrocycleNum: ending.macrocycleNum } }
          : { weight: m.weight, source: { kind: 'stored', program: from, date: m.dateUpdated } },
      unit: m.unit,
    }));
    json(res, { program, ending, alsoEnding: null, maxes });
    return;
  }

  // POST /macrocycles/next (#2316): ends the active program's current macrocycle and starts the
  // next on `program`, storing the chosen maxes in place of the recalculated ones.
  if (method === 'POST' && url.pathname === '/macrocycles/next') {
    const body = await readBody(req);
    if (rejectIfInvalidBody(res, body)) return;
    const current = state.noCurrentMacrocycle ? undefined : state.macrocycleNum;
    if (body.fromProgram !== state.activeProgram || body.expectedMacrocycleNum !== current) {
      const conflict = { statusCode: 409, message: 'Not the current macrocycle', code: 'macrocycle-not-current' };
      json(res, { ...conflict, macrocycleNum: current ?? null }, 409);
      return;
    }
    if (current !== undefined) {
      state.trainingMaxes = state.trainingMaxes.map((max) =>
        max.lift === 'Squat' ? { ...max, weight: max.weight + 10 } : max,
      );
    }
    for (const chosen of body.trainingMaxes ?? []) {
      const existing = state.trainingMaxes.find((m) => m.lift === chosen.lift);
      if (existing) existing.weight = chosen.weight;
      else state.trainingMaxes.push({ lift: chosen.lift, weight: chosen.weight, unit: 'lbs', dateUpdated: body.macrocycleDate });
    }
    // The macrocycle that ends has workouts left, as the mock's dashboard never lists one as logged,
    // so it closes as `abandoned` on its last set's day, the API's `closingStatus` (#2239).
    if (current !== undefined && state.activeProgram === '5-3-1') {
      state.macrocycles = state.macrocycles.map((m) =>
        m.current ? { ...m, endDate: m.startDate, status: 'abandoned', current: false } : m,
      );
    }
    if (body.program === '5-3-1') {
      const id = `mc-${state.macrocycles.length + 1}`;
      state.macrocycles.push({ ...MACROCYCLES[1], id, startDate: body.macrocycleDate });
    }
    state.dateOverrides = {};
    state.scheduledWeeks = null;
    state.macrocycleNum = body.program === state.activeProgram ? (current ?? 0) + 1 : 1;
    state.activeProgram = body.program;
    state.noCurrentMacrocycle = false;
    state.macrocycleLengthWeeks = body.lengthWeeks;
    const dashboard = {
      ...MACROCYCLE_DASHBOARD,
      program: body.program,
      macrocycleNum: state.macrocycleNum,
      ...(body.lengthWeeks !== undefined && { lengthWeeks: body.lengthWeeks }),
    };
    json(res, { activeProgram: state.activeProgram, dashboard, endedStatus: current === undefined ? null : 'abandoned' }, 201);
    return;
  }

  // -------------------------------------------------------------------------
  // Program-scoped routes: /programs/:program/...
  // -------------------------------------------------------------------------
  if (parts[0] === 'programs' && parts.length >= 3) {
    const rest = parts.slice(2);

    // GET /programs/:p/non-cycle-reference?lift= (#1184): the lift's max, with no previous one.
    if (method === 'GET' && rest[0] === 'non-cycle-reference') {
      const lift = url.searchParams.get('lift') ?? '';
      const max = state.trainingMaxes.find((m) => m.lift.toLowerCase() === lift.toLowerCase());
      json(res, { lift, reference: max ? { trainingMax: max.weight, previous: null } : null });
      return;
    }

    // GET /programs/:p/macrocycles
    if (method === 'GET' && rest[0] === 'macrocycles' && rest.length === 1) {
      // An Assign commit's macrocycles come first by date, and the rest number on after them.
      // Each program lists its own: the fixtures are the active program's (#1300).
      const program = decodeURIComponent(parts[1]);
      const assigned = program === state.assignedProgram ? state.assignedMacrocycles : [];
      const fixtures =
        program !== '5-3-1'
          ? []
          : state.legacyHistory
            ? state.macrocycles.map((m) => (m.origin === 'imported' ? { ...m, origin: 'legacy' } : m))
            : state.macrocycles;
      json(res, [...assigned, ...fixtures].map((m, i) => ({ ...m, macrocycleNum: i + 1 })));
      return;
    }

    // GET /programs/:p/import/batches (#1257): the imports History offers Undo for, or with
    // destination=training-maxes the one Settings offers Undo for (#1405).
    if (method === 'GET' && rest[0] === 'import' && rest[1] === 'batches' && rest.length === 2) {
      if (url.searchParams.get('destination') === 'training-maxes') {
        const tm = state.trainingMaxImport;
        json(res, tm && tm.batch.program === decodeURIComponent(parts[1]) ? [tm.batch] : []);
        return;
      }
      json(res, state.importBatches.filter((b) => b.program === decodeURIComponent(parts[1])));
      return;
    }

    // GET /programs/:p/macrocycles/current
    if (method === 'GET' && rest[0] === 'macrocycles' && rest[1] === 'current') {
      if (state.noCurrentMacrocycle) {
        json(res, { statusCode: 404, message: 'No active macrocycle' }, 404);
      } else {
        // As the API, which reads the dashboard of the program in the route (#3206).
        const dashboard = { ...structuredClone(MACROCYCLE_DASHBOARD), program: decodeURIComponent(parts[1]) };
        if (state.scheduledWeeks) dashboard.weeks = structuredClone(state.scheduledWeeks);
        for (const week of dashboard.weeks) {
          for (const wo of week.workouts) {
            wo.skipped = state.skippedWorkouts.has(wo.workoutNum);
          }
          week.completed = week.workouts.every((wo) => wo.skipped);
        }
        dashboard.skippedWorkoutNums = [...state.skippedWorkouts.keys()];
        dashboard.dateOverrides = { ...state.dateOverrides };
        // As the API: a workout with a set kept for it is logged, on its first set's day (#2464).
        dashboard.completedWorkoutNums = [...new Set(state.keptSets.map((s) => s.workoutNum))].sort((a, b) => a - b);
        for (const workoutNum of dashboard.completedWorkoutNums) dashboard.loggedDates[workoutNum] = keptDate(workoutNum);
        // Finished with Finish workout or End workout, so the reminder banner can tell (#3395).
        dashboard.endedWorkoutNums = [...state.endedWorkouts].sort((a, b) => a - b);
        dashboard.macrocycleNum = state.macrocycleNum;
        if (state.macrocycleLengthWeeks !== undefined) dashboard.lengthWeeks = state.macrocycleLengthWeeks;
        json(res, dashboard);
      }
      return;
    }

    // POST /programs/:p/macrocycles (#1862): ends the current macrocycle, starts the next and
    // recalculates the maxes. Only squat goes up, so the page shows a changed and an unchanged row.
    if (method === 'POST' && rest[0] === 'macrocycles' && rest.length === 1) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      const expected = body.expectedMacrocycleNum;
      if (expected !== undefined && expected !== state.macrocycleNum) {
        const conflict = { statusCode: 409, message: 'Not the current macrocycle', code: 'macrocycle-not-current' };
        json(res, { ...conflict, macrocycleNum: state.macrocycleNum }, 409);
        return;
      }
      state.macrocycleNum += 1;
      state.dateOverrides = {};
      state.trainingMaxes = state.trainingMaxes.map((max) =>
        max.lift === 'Squat' ? { ...max, weight: max.weight + 10 } : max,
      );
      json(res, { ...MACROCYCLE_DASHBOARD, macrocycleNum: state.macrocycleNum }, 201);
      return;
    }

    // POST /programs/:p/macrocycles/initialize
    if (method === 'POST' && rest[0] === 'macrocycles' && rest[1] === 'initialize') {
      // The macrocycle it starts is now current (#1550).
      state.noCurrentMacrocycle = false;
      json(res, MACROCYCLE_DASHBOARD);
      return;
    }

    // POST /programs/:p/macrocycles/:n/length (#2726): changes the current macrocycle's length,
    // or with `dryRun` says what it would do. The mock logs nothing, so nothing is past the end;
    // the last workout is the Monday of the last week, as the mock dashboard dates its last week.
    if (method === 'POST' && rest[0] === 'macrocycles' && rest[2] === 'length' && rest.length === 3) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      if (Number(rest[1]) !== state.macrocycleNum || state.noCurrentMacrocycle) {
        json(res, { statusCode: 409, message: 'Not the current macrocycle', code: 'macrocycle-not-current' }, 409);
        return;
      }
      const weeks = body.lengthWeeks;
      if (!Number.isInteger(weeks) || weeks < 3 || weeks > 51 || weeks % 3 !== 0) {
        json(res, { statusCode: 400, message: 'A macrocycle of this program runs 3 to 51 weeks.' }, 400);
        return;
      }
      const last = new Date(`${MACROCYCLE_DASHBOARD.macrocycleStartDate.slice(0, 10)}T00:00:00Z`);
      last.setUTCDate(last.getUTCDate() + (weeks - 1) * 7);
      if (!body.dryRun) state.macrocycleLengthWeeks = weeks === 12 ? undefined : weeks;
      json(res, {
        macrocycleNum: state.macrocycleNum,
        lengthWeeks: weeks,
        workouts: weeks * 4,
        lastDate: last.toISOString().slice(0, 10),
        loggedPastEnd: [],
        shortestHoldingWeeks: null,
        canMove: false,
        moved: [],
        dropped: 0,
        applied: !body.dryRun,
      });
      return;
    }

    // POST /programs/:p/macrocycles/current/redate (#1032): re-dates the current macrocycle by
    // the saved schedule from the lifter's `today`, or unschedules it when none is saved.
    if (method === 'POST' && rest[0] === 'macrocycles' && rest[1] === 'current' && rest[2] === 'redate') {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      if (typeof body.today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.today)) {
        json(res, { statusCode: 400, message: 'date must be a calendar date in YYYY-MM-DD format' }, 400);
        return;
      }
      if (state.noCurrentMacrocycle) {
        json(res, { macrocycleNum: null, scheduled: false, redated: 0, firstDate: null, kept: 0 });
        return;
      }
      const scheduled = state.workoutSchedule !== null;
      // A custom program saved here is re-dated, so the dashboard shows the new days (#2239); any
      // other program gets the canned count.
      state.scheduledWeeks = scheduledWeeksFor(decodeURIComponent(parts[1]), body.today);
      json(res, {
        macrocycleNum: 1,
        scheduled,
        redated: state.scheduledWeeks?.flatMap((w) => w.workouts).length ?? (scheduled ? 5 : 0),
        firstDate: state.scheduledWeeks?.[0]?.workouts[0]?.date ?? (scheduled ? body.today : null),
        kept: 0,
      });
      return;
    }

    // GET /programs/:p/workouts/:workoutNum/focus?today=YYYY-MM-DD (#1058)
    if (method === 'GET' && rest[0] === 'workouts' && rest[2] === 'focus' && rest.length === 3) {
      const today = url.searchParams.get('today');
      if (!today || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
        json(res, { statusCode: 400, message: 'today must be an ISO date (YYYY-MM-DD)' }, 400);
        return;
      }
      if (state.focusError) {
        json(res, { statusCode: 500, message: 'Internal server error' }, 500);
        return;
      }
      const workoutNum = Number(rest[1]);
      // The workout's own date, which a wave lift plans its week for (#2581); today without it.
      const date = url.searchParams.get('date') ?? today;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        json(res, { statusCode: 400, message: 'date must be an ISO date (YYYY-MM-DD)' }, 400);
        return;
      }
      // Focus blocks created through /focus/* (#1057) plan from those blocks; otherwise the
      // canned workout-details plan (#1058).
      json(
        res,
        state.focusBlocks.length > 0 ?
          planFromFocusBlocks(parts[1], workoutNum, today, date)
        : buildFocusPlan(workoutNum, today, state.focusDayStates.get(workoutNum) ?? emptyFocusDayState()),
      );
      return;
    }

    // GET /programs/:p/workouts/:workoutNum/focus-state (#1058)
    if (method === 'GET' && rest[0] === 'workouts' && rest[2] === 'focus-state' && rest.length === 3) {
      json(res, state.focusDayStates.get(Number(rest[1])) ?? emptyFocusDayState());
      return;
    }

    // PUT /programs/:p/workouts/:workoutNum/focus-state (#1058)
    if (method === 'PUT' && rest[0] === 'workouts' && rest[2] === 'focus-state' && rest.length === 3) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      if (!isFocusDayState(body)) {
        json(res, { statusCode: 400, message: 'Invalid focus day state' }, 400);
        return;
      }
      state.focusDayStates.set(Number(rest[1]), body);
      json(res, body);
      return;
    }

    // GET /programs/:p/workouts/:workoutNum
    if (method === 'GET' && rest[0] === 'workouts' && rest.length === 2) {
      const workoutNum = Number(rest[1]);
      const rows = state.journey ? [...WORKOUT.lifts, { lift: 'chin-up', planned: true, sets: [] }] : WORKOUT.lifts;
      const planned = groupedLifts(standingSwapped(rows.map((l) => keptLift(l, workoutNum))), workoutNum);
      // Under withJourney, each workout is on its dashboard day, so a weigh-in is for one workout.
      const day = MACROCYCLE_DASHBOARD.weeks[0].workouts.find((w) => w.workoutNum === workoutNum)?.date;
      // As the API: a rescheduled workout carries its new day as `overrideDate`, and `date` is its
      // logged sets' day, which the reschedule moved, or else the day it was planned for.
      const overrideDate = state.dateOverrides[workoutNum];
      const moved = overrideDate !== undefined && planned.some((l) => !l.planned);
      const date = keptDate(workoutNum) ?? (moved ? overrideDate : state.journey && day ? day : WORKOUT.date);
      // A lift or complex added to the workout is planned for it, as the API plans an `add`.
      const added = (state.addedLifts[workoutNum] ?? []).map((lift) => ({ lift, planned: true, sets: [] }));
      // A lift a `remove` took off the workout is left out, as the API leaves it out (#2669).
      const removed = state.removedLifts[workoutNum] ?? [];
      const kept = planned.filter((l) => !removed.includes(l.lift));
      const lifts = state.complexSlot
        ? [...kept, { lift: COMPLEX_SLOT, planned: true, sets: state.complexSets }, ...added]
        : [...kept, ...added];
      json(res, {
        ...WORKOUT,
        // As the API: the macrocycle's stable id, which a write to the workout sends (#1198), and
        // without which the page offers no move of a logged workout into it (#2790).
        macrocycleId: 'mc-2',
        workoutNum,
        date,
        ...(overrideDate !== undefined && { overrideDate }),
        lifts,
        skipped: state.skippedWorkouts.has(workoutNum),
        ...(state.skippedWorkouts.get(workoutNum)?.reason && { skipReason: state.skippedWorkouts.get(workoutNum).reason }),
        ...(state.skippedWorkouts.get(workoutNum)?.reasonCode && {
          skipReasonCode: state.skippedWorkouts.get(workoutNum).reasonCode,
        }),
        // As the API (#2850): a workout with sets and no mark reads as partly logged (#2851).
        ended: state.endedWorkouts.has(workoutNum),
      });
      return;
    }

    // PUT and DELETE /programs/:p/macrocycles/:macrocycleNum/workouts/:workoutNum/end (#2850)
    if (rest[0] === 'macrocycles' && rest[2] === 'workouts' && rest[4] === 'end' && (method === 'PUT' || method === 'DELETE')) {
      const workoutNum = Number(rest[3]);
      if (method === 'PUT') state.endedWorkouts.add(workoutNum);
      else state.endedWorkouts.delete(workoutNum);
      noContent(res);
      return;
    }

    // GET /programs/:p/macrocycles/:macrocycleNum/attachable-workouts (#2790): the mock holds
    // logged workouts only as non-cycle ones, so it offers those, newest first, without the
    // real API's start-date filter.
    if (method === 'GET' && rest[0] === 'macrocycles' && rest[2] === 'attachable-workouts') {
      const byWorkout = new Map();
      for (const r of state.nonCycleRecords) byWorkout.set(r.workoutNum, [...(byWorkout.get(r.workoutNum) ?? []), r]);
      json(
        res,
        [...byWorkout]
          .map(([workoutNum, sets]) => ({
            macrocycleId: NON_CYCLE_MACROCYCLE_ID,
            program: 'non-cycle',
            macrocycleNum: 1,
            workoutNum,
            date: sets[0].date,
            sets: sets.length,
          }))
          .sort((a, b) => b.date.localeCompare(a.date) || b.workoutNum - a.workoutNum),
      );
      return;
    }

    // POST /programs/:p/macrocycles/:macrocycleNum/workouts/:workoutNum/attach (#2790): moves a
    // logged workout's sets into the workout, which the dashboard then counts as logged. The mock
    // holds logged workouts only as non-cycle ones, so another source is a 404.
    if (method === 'POST' && rest[0] === 'macrocycles' && rest[2] === 'workouts' && rest[4] === 'attach') {
      const workoutNum = Number(rest[3]);
      const { sourceMacrocycleId, sourceWorkoutNum } = await readBody(req);
      const moving =
        sourceMacrocycleId === NON_CYCLE_MACROCYCLE_ID ? state.nonCycleRecords.filter((r) => r.workoutNum === sourceWorkoutNum) : [];
      if (moving.length === 0) {
        json(res, { statusCode: 404, message: `Workout ${sourceWorkoutNum} not found` }, 404);
        return;
      }
      if (state.keptSets.some((s) => s.workoutNum === workoutNum)) {
        json(res, { statusCode: 409, code: 'workout-has-sets', message: `Workout ${workoutNum} already has sets logged.` }, 409);
        return;
      }
      state.nonCycleRecords = state.nonCycleRecords.filter((r) => r.workoutNum !== sourceWorkoutNum);
      for (const r of moving) {
        state.keptSets.push({ ...r, id: `r-${nextLiftRecordId++}`, program: decodeURIComponent(parts[1]), macrocycleNum: Number(rest[1]), workoutNum });
      }
      state.skippedWorkouts.delete(workoutNum);
      noContent(res);
      return;
    }

    // POST /programs/:p/macrocycles/:macrocycleNum/workouts/:workoutNum/skip
    if (method === 'POST' && rest[0] === 'macrocycles' && rest[2] === 'workouts' && rest[4] === 'skip') {
      const workoutNum = Number(rest[3]);
      const { reason, reasonCode } = await readBody(req);
      state.skippedWorkouts.set(workoutNum, { reason, reasonCode });
      noContent(res);
      return;
    }

    // PATCH /programs/:p/macrocycles/:macrocycleNum/workouts/:workoutNum/reschedule: the API moves
    // the workout's logged sets with it (#1997), so History lists them on the new date, and the
    // dashboard dates the workout by it.
    if (method === 'PATCH' && rest[0] === 'macrocycles' && rest[2] === 'workouts' && rest[4] === 'reschedule') {
      const { newDate } = await readBody(req);
      const macrocycleNum = Number(rest[1]);
      const workoutNum = Number(rest[3]);
      state.dateOverrides[workoutNum] = newDate;
      for (const s of state.keptSets) if (s.workoutNum === workoutNum) s.date = newDate;
      state.liftRecords = state.liftRecords.map((r) =>
        r.macrocycleNum === macrocycleNum && r.workoutNum === workoutNum ? { ...r, date: newDate } : r,
      );
      noContent(res);
      return;
    }

    // DELETE /programs/:p/macrocycles/:macrocycleNum/workouts/:workoutNum/skip
    if (method === 'DELETE' && rest[0] === 'macrocycles' && rest[2] === 'workouts' && rest[4] === 'skip') {
      const workoutNum = Number(rest[3]);
      state.skippedWorkouts.delete(workoutNum);
      noContent(res);
      return;
    }

    // GET /programs/:p/spec
    if (method === 'GET' && rest[0] === 'spec') {
      // The same rows whatever /__reset was asked for: the web app caches a built-in program's spec
      // for an hour (`fetchProgramSpec`), so a spec that changed between tests reached a later test
      // stale. A row for a lift a workout doesn't plan is ignored. A custom program's is read fresh,
      // so one saved here gets its own rows, its length on each as the API sends it (#1552).
      const program = decodeURIComponent(parts[1]);
      const own = state.customProgramSpecs.get(program);
      if (own) {
        const lengthWeeks = state.customProgramLengths.get(program);
        json(res, lengthWeeks == null ? own : own.map((row) => ({ ...row, lengthWeeks })));
        return;
      }
      json(res, [...PROGRAM_SPEC, COMPLEX_SPEC_ROW, CHIN_UP_SPEC_ROW]);
      return;
    }

    // GET /programs/:p/modification-maxes — own maxes, which the logger re-plans from (#1153)
    // Like the API, only for modifications whose mode is own now.
    if (method === 'GET' && rest[0] === 'modification-maxes' && rest.length === 1) {
      const own = new Set(state.liftModifications.filter((m) => m.maxMode === 'own').map((m) => m.id));
      json(res, state.modificationMaxes.filter((m) => own.has(m.modificationId)));
      return;
    }

    // PUT /programs/:p/modification-maxes/:id — the lift editor sets an own max (#1153)
    if (method === 'PUT' && rest[0] === 'modification-maxes' && rest.length === 2) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      const max = { modificationId: rest[1], weight: body.weight, unit: 'lbs', dateUpdated: '2026-01-01T00:00:00.000Z' };
      state.modificationMaxes = [...state.modificationMaxes.filter((m) => m.modificationId !== rest[1]), max];
      json(res, max);
      return;
    }

    // GET /programs/:p/training-maxes
    if (method === 'GET' && rest[0] === 'training-maxes' && rest.length === 1) {
      json(res, state.trainingMaxes);
      return;
    }

    // PATCH /programs/:p/training-maxes
    if (method === 'PATCH' && rest[0] === 'training-maxes' && rest.length === 1) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      if (Array.isArray(body.maxes)) {
        const today = isoDay(new Date());
        for (const update of body.maxes) {
          const existing = state.trainingMaxes.find((m) => m.lift === update.lift);
          if (existing) {
            existing.weight = update.weight;
            existing.unit = update.unit ?? existing.unit;
            existing.dateUpdated = today;
          } else {
            state.trainingMaxes.push({ lift: update.lift, weight: update.weight, unit: update.unit ?? 'lbs', dateUpdated: today });
          }
          // A lift with a max is no longer missing one (#1246).
          state.missingMaxes = state.missingMaxes.filter((m) => m.lift !== update.lift && m.liftId !== update.lift);
        }
      }
      json(res, state.trainingMaxes);
      return;
    }

    // GET /programs/:p/training-maxes/missing — lifts with sets and no max (#1246). `lifts`
    // narrows it by display name or id. As the real list does, it never reports a lift with a
    // max; the PATCH above also drops the entry once one is set.
    if (method === 'GET' && rest[0] === 'training-maxes' && rest[1] === 'missing' && rest.length === 2) {
      const wanted = url.searchParams.getAll('lifts');
      const missing = state.missingMaxes
        .filter((m) => !state.trainingMaxes.some((t) => t.lift === m.lift || t.lift === m.liftId))
        .filter((m) => wanted.length === 0 || wanted.includes(m.lift) || wanted.includes(m.liftId))
        .map((m) => ({ ...m, dismissed: state.missingMaxDismissals.has(m.liftId) }));
      json(res, missing);
      return;
    }

    // PUT / DELETE /programs/:p/training-maxes/missing/:liftId/dismissal (#1246)
    if (
      (method === 'PUT' || method === 'DELETE') &&
      rest[0] === 'training-maxes' &&
      rest[1] === 'missing' &&
      rest[3] === 'dismissal' &&
      rest.length === 4
    ) {
      const liftId = decodeURIComponent(rest[2]);
      if (method === 'PUT') state.missingMaxDismissals.add(liftId);
      else state.missingMaxDismissals.delete(liftId);
      noContent(res);
      return;
    }

    // GET /programs/:p/training-maxes/history
    if (method === 'GET' && rest[0] === 'training-maxes' && rest[1] === 'history') {
      json(res, TM_HISTORY);
      return;
    }

    // GET /programs/:p/lift-records
    if (method === 'GET' && rest[0] === 'lift-records' && rest.length === 1) {
      json(res, state.liftRecords);
      return;
    }

    // POST /programs/:p/lift-records
    if (method === 'POST' && rest[0] === 'lift-records' && rest.length === 1) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      const idempotencyKey = req.headers['idempotency-key'];
      const replayed = typeof idempotencyKey === 'string' ? state.idempotentSets.get(idempotencyKey) : undefined;
      if (replayed) {
        json(res, replayed, 201);
        return;
      }
      // A set names its modifications as { id, name }, as the API's response does (#1152).
      // An amount rides on its entry as `amount` (#2157).
      const { modifications, modificationAmounts, ...fields } = body;
      const named = (modifications ?? []).map((id) => ({
        id,
        name: state.liftModifications.find((m) => m.id === id)?.name ?? id,
        ...(modificationAmounts?.[id] !== undefined && { amount: modificationAmounts[id] }),
      }));
      // The API always sends notes and the set's date, which a request may leave out (#1695).
      const record = {
        id: `r-${nextLiftRecordId++}`,
        notes: '',
        date: new Date().toISOString().slice(0, 10),
        ...fields,
        ...(named.length > 0 && { modifications: named }),
      };
      // A complex's set is kept, as the workout lists it under the slot with its lift (#1496).
      if (state.complexSlot && body.complex !== undefined) {
        record.id = `r-complex-${body.occurrence}-${body.setNum}`;
        const { id, setNum, weight, reps, lift, complexRound } = record;
        state.complexSets = [
          ...state.complexSets.filter((x) => x.id !== id),
          { id, setNum, weight, reps, amrap: false, notes: '', lift, complex: body.complex, complexRound },
        ];
      } else if (state.keepSets && body.complex === undefined) {
        // Under withGroups (#1744), a set of a lift is kept with its group, as the workout lists it.
        state.keptSets.push(record);
      }
      // Under withJourney (#2119), History lists it too.
      if (state.journey) state.liftRecords.push(record);
      state.loggedRecords.set(record.id, { ...record });
      if (typeof idempotencyKey === 'string') state.idempotentSets.set(idempotencyKey, { ...record });
      json(res, record, 201);
      return;
    }

    // PATCH /programs/:p/lift-records/:id: Finish workout's max reset holds a lift's sets (#1580),
    // and Ungroup clears a set's group (#1744). A kept set is changed, and a cleared `setGroup` left
    // out, as the API leaves it out; otherwise the mock echoes the change.
    if (method === 'PATCH' && rest[0] === 'lift-records' && rest.length === 2) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      const id = decodeURIComponent(rest[1]);
      const kept = state.keptSets.find((s) => s.id === id);
      if (kept) {
        Object.assign(kept, body);
        if (kept.setGroup === null) delete kept.setGroup;
        json(res, kept);
        return;
      }
      // A listed set, as History's edit changes it (#1995).
      const listed = state.liftRecords.find((r) => r.id === id);
      if (listed) {
        Object.assign(listed, body);
        json(res, listed);
        return;
      }
      // A set the mock doesn't keep, as Finish workout's holds are: the set as logged with the
      // change, or for an id it never saw a whole stand-in record, so the answer passes the API
      // client's response check (#2262).
      const logged = state.loggedRecords.get(id);
      if (logged) {
        Object.assign(logged, body);
        json(res, logged);
        return;
      }
      json(res, {
        id,
        program: decodeURIComponent(parts[1]),
        macrocycleNum: 1,
        workoutNum: 1,
        date: new Date().toISOString().slice(0, 10),
        lift: 'Squat',
        setNum: 1,
        weight: 0,
        reps: 0,
        notes: '',
        ...body,
      });
      return;
    }

    // GET/POST /programs/:p/day-groups and DELETE /programs/:p/day-groups/:id (#1743, #1744).
    if (method === 'GET' && rest[0] === 'day-groups' && rest.length === 1) {
      json(res, state.dayGroups);
      return;
    }
    if (method === 'POST' && rest[0] === 'day-groups' && rest.length === 1) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      // As the API: a day the program doesn't have is a 400, and a lift in another group of the
      // same day is a 409 (`program-day-group-overlap`).
      const offsets = new Set([...PROGRAM_SPEC, COMPLEX_SPEC_ROW].map((row) => row.offset));
      if (!offsets.has(body.offset)) {
        json(res, { statusCode: 400, message: `Program '${decodeURIComponent(parts[1])}' has no day at offset ${body.offset}`, error: 'Bad Request' }, 400);
        return;
      }
      const memberKey = (m) => `${m.occurrence ?? 0}:${m.lift}`;
      const taken = state.dayGroups.filter((g) => g.offset === body.offset).flatMap((g) => g.lifts.map(memberKey));
      const overlap = body.lifts.find((m) => taken.includes(memberKey(m)));
      if (overlap) {
        json(res, { statusCode: 409, message: `${overlap.lift} is already in a group on this day`, error: 'Conflict', code: 'program-day-group-overlap' }, 409);
        return;
      }
      const group = {
        id: `dg-${++state.dayGroupSeq}`,
        program: decodeURIComponent(parts[1]),
        offset: body.offset,
        lifts: body.lifts.map((m) => ({ ...m, name: m.lift })),
        createdAt: '2026-12-03T00:00:00.000Z',
      };
      state.dayGroups.push(group);
      json(res, group, 201);
      return;
    }
    if (method === 'DELETE' && rest[0] === 'day-groups' && rest.length === 2) {
      const id = decodeURIComponent(rest[1]);
      if (!state.dayGroups.some((g) => g.id === id)) {
        json(res, { statusCode: 404, message: 'Program-day group not found' }, 404);
        return;
      }
      state.dayGroups = state.dayGroups.filter((g) => g.id !== id);
      noContent(res);
      return;
    }

    // POST /programs/:p/macrocycles/:m/workouts/:w/lift-overrides (#1579, #1744): an `ungroup`
    // takes a program-day group apart for the workout, and an `add` of a lift or a complex slot plans
    // it in the workout (#2555), and a `remove` takes a lift off it (#2669). The mock applies no
    // other override.
    if (method === 'POST' && rest[0] === 'macrocycles' && rest[2] === 'workouts' && rest[4] === 'lift-overrides' && rest.length === 5) {
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      const workoutNum = Number(rest[3]);
      if (body.action === 'ungroup') {
        // As the API: the group must exist (404) and be for this workout's day (400); an opt-out
        // is stored once.
        // A row group's opt-out names `row-group:` and its letter (#1846).
        const rowGroup = state.rowGroup && body.lift === 'row-group:A';
        const group = rowGroup ? { offset: WORKOUT.offset } : state.dayGroups.find((g) => g.id === body.lift);
        if (!group) {
          json(res, { statusCode: 404, message: `Program-day group '${body.lift}' not found`, error: 'Not Found', code: 'program-day-group-not-found' }, 404);
          return;
        }
        if (group.offset !== WORKOUT.offset) {
          json(res, { statusCode: 400, message: `Group '${body.lift}' is for another day of the program`, error: 'Bad Request' }, 400);
          return;
        }
        const out = state.ungrouped[workoutNum] ?? [];
        if (!out.includes(body.lift)) state.ungrouped[workoutNum] = [...out, body.lift];
      }
      if (body.action === 'add' && typeof body.lift === 'string') {
        state.addedLifts[workoutNum] = [...(state.addedLifts[workoutNum] ?? []), body.lift];
      }
      if (body.action === 'remove' && typeof body.lift === 'string') {
        state.removedLifts[workoutNum] = [...(state.removedLifts[workoutNum] ?? []), body.lift];
      }
      json(res, body, 201);
      return;
    }

    // DELETE /programs/:p/lift-records/:id (#1496): a complex set the mock keeps, or a listed set,
    // as History's Edit set deletes it (#2158).
    if (method === 'DELETE' && rest[0] === 'lift-records' && rest.length === 2) {
      const id = decodeURIComponent(rest[1]);
      const known = [state.complexSets, state.liftRecords, state.keptSets].some((list) => list.some((r) => r.id === id));
      if (!known) {
        json(res, { statusCode: 404, message: 'Lift record not found' }, 404);
        return;
      }
      state.complexSets = state.complexSets.filter((x) => x.id !== id);
      state.liftRecords = state.liftRecords.filter((r) => r.id !== id);
      // A set the workout lists (keepSets, #2878's offline delete) leaves the workout too.
      state.keptSets = state.keptSets.filter((r) => r.id !== id);
      noContent(res);
      return;
    }

    // GET /programs/:p/strength-goals
    if (method === 'GET' && rest[0] === 'strength-goals' && rest.length === 1) {
      json(res, state.strengthGoals);
      return;
    }

    // PUT /programs/:p/strength-goals/:lift
    if (method === 'PUT' && rest[0] === 'strength-goals' && rest.length === 2) {
      const lift = decodeURIComponent(rest[1]);
      const body = await readBody(req);
      if (rejectIfInvalidBody(res, body)) return;
      const goal = { lift, ...body, updatedAt: new Date().toISOString() };
      const idx = state.strengthGoals.findIndex((g) => g.lift === lift);
      if (idx >= 0) {
        state.strengthGoals[idx] = goal;
      } else {
        state.strengthGoals.push(goal);
      }
      json(res, goal);
      return;
    }

    // DELETE /programs/:p/strength-goals/:lift
    if (method === 'DELETE' && rest[0] === 'strength-goals' && rest.length === 2) {
      const lift = decodeURIComponent(rest[1]);
      state.strengthGoals = state.strengthGoals.filter((g) => g.lift !== lift);
      noContent(res);
      return;
    }

    // POST /programs/:p/switch
    if (method === 'POST' && rest[0] === 'switch') {
      state.activeProgram = decodeURIComponent(parts[1]);
      // The program switched to is on its own Macrocycle 1, whichever the last one was on (#2239).
      state.macrocycleNum = 1;
      state.dateOverrides = {};
      state.scheduledWeeks = null;
      json(res, { activeProgram: state.activeProgram, macrocycleNum: state.macrocycleNum });
      return;
    }

    // GET /programs/:p/lifts
    if (method === 'GET' && rest[0] === 'lifts' && rest.length === 1) {
      json(res, state.liftCatalog);
      return;
    }

    // POST /programs/:p/import?mode=preview|commit|dry-run[&destination=]
    // Canned Smart Import response (#477) — classifies any upload as training-maxes,
    // unless withAmbiguousLift opted the mock into the #911 lift-records remap flow.
    if (method === 'POST' && rest[0] === 'import' && rest.length === 1) {
      const mode = url.searchParams.get('mode') ?? 'preview';
      const destination = url.searchParams.get('destination') ?? 'training-maxes';

      if (state.goalSpellingCollision) {
        // A form field, so the Playwright keep flow proves the client sends it where the real
        // API reads it: on the preview that moves the row, and on the commit that stores it.
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const form = await new Response(Buffer.concat(chunks), {
          headers: { 'content-type': req.headers['content-type'] },
        }).formData();
        const kept = JSON.parse(form.get('liftOverrides') ?? '{}')['1'];
        if (mode === 'commit' || mode === 'dry-run') {
          json(res, { destination: 'strength-goals', created: kept ? 2 : 1, updated: 0, skipped: kept ? 0 : 1, errors: [], batchId: 'batch-1' });
          return;
        }
        json(res, {
          classification: { type: 'strength-goals', confidence: 0.95, bucket: 'high', reasons: ['Matched the goal tiers'], alternatives: [] },
          destination: 'strength-goals',
          preview: {
            creates: 2,
            updates: 0,
            skips: 0,
            unresolved: 0,
            deltas: [
              kept
                ? { key: kept, label: state.customLifts.find((l) => l.id === kept)?.name ?? kept, kind: 'create', after: '350 lbs', rowIndex: 1 }
                : { key: 'back-squat', label: 'Back Squat', kind: 'create', after: '350 lbs', rowIndex: 1 },
              { key: 'Back Squat', label: 'Back Squat', kind: 'create', after: '400 lbs', rowIndex: 2 },
            ],
            ...(kept
              ? {}
              : {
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
                }),
          },
          errors: [],
        });
        return;
      }

      if (state.ambiguousLift && destination === 'lift-records') {
        if (mode === 'commit' || mode === 'dry-run') {
          // A form field since #1121, so the Playwright remap flow proves the client
          // sends it where the real API reads it.
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const form = await new Response(Buffer.concat(chunks), {
            headers: { 'content-type': req.headers['content-type'] },
          }).formData();
          const liftOverridesField = form.get('liftOverrides');
          const liftOverrides = liftOverridesField ? JSON.parse(liftOverridesField) : {};
          // Derived from AMBIGUOUS_LIFT_ROWS (the same list the preview branch
          // below returns), not a hardcoded row count — growing that fixture no
          // longer requires a matching hand-edit here (#911 review). Mirrors the
          // real strict validator's all-or-nothing semantics: resolves only once
          // every ambiguous row has a remap.
          const allResolved = AMBIGUOUS_LIFT_ROWS.every(
            (row) => liftOverrides[String(row.rowIndex)],
          );
          const created = allResolved ? AMBIGUOUS_LIFT_ROWS.length : 0;
          // The lifts the commit wrote (#1273). A committed one has sets and no max, so the
          // missing list reports it, as the real one would: `lift` as its sets store it (a custom
          // lift's id) and `name` to show (#1290).
          const lifts = mode === 'commit' && created > 0 ? [...new Set(Object.values(liftOverrides))] : [];
          for (const liftId of lifts) {
            if (state.missingMaxes.some((m) => m.liftId === liftId)) continue;
            state.missingMaxes.push({
              lift: liftId,
              name: state.customLifts.find((l) => l.id === liftId)?.name ?? liftId,
              liftId,
              lastLoggedDate: '2026-01-01',
              setCount: AMBIGUOUS_LIFT_ROWS.filter((row) => liftOverrides[String(row.rowIndex)] === liftId).length,
              // core's estimate from the best set, 90 × 10: Brzycki's 120, then 90% floored to 2.5.
              estimate: { weight: 107.5, unit: 'lbs', from: { date: '2026-01-01', weight: 90, reps: 10 } },
            });
          }
          json(res, {
            destination,
            created,
            updated: 0,
            skipped: 0,
            errors: [],
            batchId: created > 0 ? 'batch-ambiguous-lift' : null,
            ...(mode === 'commit' && { lifts }),
          });
        } else {
          // The user explicitly picked "Lift History" from the manual destination
          // picker (handlePickDestination) — return the real lift-records preview,
          // with two ambiguous rows sharing one unrecognized name (#911's own
          // motivating scenario: one recurring name, many set rows).
          json(res, {
            classification: {
              type: 'lift-records',
              confidence: 0.45,
              bucket: 'low',
              reasons: [],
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
              skips: 0,
              unresolved: AMBIGUOUS_LIFT_ROWS.length,
              deltas: AMBIGUOUS_LIFT_ROWS.map((row) => ({
                key: `__ambiguous_${row.rowIndex}`,
                label: `Row ${row.rowIndex}: ${row.originalLift}`,
                kind: 'create',
                status: 'ambiguous',
                rowIndex: row.rowIndex,
                originalLift: row.originalLift,
              })),
            },
            errors: [],
          });
        }
        return;
      }
      if (state.ambiguousLift && mode === 'preview' && !url.searchParams.get('destination')) {
        // Initial classify pass (no destination override yet): low-confidence, so the
        // frontend renders the manual destination picker (mirrors the block above).
        json(res, {
          classification: {
            type: null,
            confidence: 0.4,
            bucket: 'low',
            reasons: [],
            alternatives: [{ type: 'lift-records', confidence: 0.45, closeCall: false }],
          },
          destination: null,
          columnMappings: null,
          preview: null,
          errors: [],
        });
        return;
      }

      // A Google Sheets lift-history tab is previewed with an explicit destination (#1111).
      if (state.googleSheet && mode === 'preview' && url.searchParams.get('destination') === 'lift-records') {
        json(res, {
          classification: { type: 'lift-records', confidence: 0.95, bucket: 'high', reasons: [], alternatives: [] },
          destination: 'lift-records',
          columnMappings: SHEET_LIFT_RECORD_MAPPINGS,
          preview: {
            creates: 2,
            updates: 0,
            skips: 0,
            unresolved: 0,
            deltas: [
              { key: '38:1:20251229:bench-press:1', label: 'bench-press', kind: 'create', after: '180 × 8' },
              { key: '38:1:20251229:bench-press:2', label: 'bench-press', kind: 'create', after: '170 × 7' },
            ],
          },
          errors: [],
        });
        return;
      }

      if (state.assign && mode === 'assign') {
        json(res, state.continueOffer ? { ...ASSIGN_RESPONSE, continue: CONTINUE_OFFER } : ASSIGN_RESPONSE);
        return;
      }
      if (state.assign && mode === 'preview') {
        json(res, ASSIGN_PREVIEW);
        return;
      }
      // An Assign commit stores the first two stretches as macrocycles, under one batch (#1257).
      if (state.assign && mode === 'commit') {
        state.assignedProgram = decodeURIComponent(parts[1]);
        state.assignedMacrocycles = ASSIGN_RESPONSE.stretches.slice(0, 2).map((s, i) => ({
          id: `mc-assigned-${i + 1}`,
          macrocycleNum: 0,
          startDate: s.startDate,
          endDate: s.endDate,
          status: 'completed',
          origin: 'imported',
          current: false,
          unmatched: false,
        }));
        state.importBatches = [
          {
            id: 'batch-assign',
            program: decodeURIComponent(parts[1]),
            createdAt: new Date().toISOString(),
            macrocycleIds: state.assignedMacrocycles.map((m) => m.id),
          },
        ];
        json(res, { destination: 'lift-records', created: 36, updated: 0, skipped: 0, errors: [], batchId: 'batch-assign' });
        return;
      }

      if (mode === 'commit' || mode === 'dry-run') {
        // batchId enables the Phase 3 undo flow.
        json(res, { destination, created: 2, updated: 1, skipped: 0, errors: [], batchId: 'batch-1' });
      } else {
        json(res, {
          classification: {
            type: 'training-maxes',
            confidence: 0.95,
            bucket: 'high',
            reasons: ['Matched 4/4 expected columns (Date Updated, Lift, Weight)'],
            alternatives: [{ type: 'lift-records', confidence: 0.42, closeCall: false }],
          },
          destination: 'training-maxes',
          // When nonStandardColumns is set, include fuzzy column mappings with one
          // required field unmapped so the MAP_COLUMNS override flow can be tested.
          // Omitted in the standard case (not empty array) to preserve the mock
          // contract the existing first import test relies on.
          ...(state.nonStandardColumns
            ? {
                columnMappings: [
                  { sourceHeader: 'Date', destinationField: 'dateUpdated', confidence: 0.65, required: true, transformationNote: null },
                  // `fuzzyColumnMapper` never marks an unmatched source column required: it
                  // reports the field the file lacks as a row of its own, which is where the
                  // wizard asks which column holds it (#1442).
                  { sourceHeader: 'Exercise', destinationField: '', confidence: 0.0, required: false, transformationNote: 'No matching field found' },
                  { sourceHeader: 'Max Weight', destinationField: 'weight', confidence: 0.72, required: true, transformationNote: null },
                  { sourceHeader: '', destinationField: 'lift', confidence: 0, required: true, transformationNote: 'Required field not found in CSV' },
                ],
              }
            : {}),
          preview: {
            creates: 2,
            updates: state.spellingCollision ? 0 : 1,
            skips: 0,
            unresolved: 0,
            deltas: state.spellingCollision
              ? [
                  // `Squat` stores as back-squat, and the slot map leaves `Back Squat` as written.
                  { key: 'back-squat', label: 'Back Squat', kind: 'create', after: '300' },
                  { key: 'Back Squat', label: 'Back Squat', kind: 'create', after: '320' },
                ]
              : [
                  { key: 'squat', label: 'squat', kind: 'create', after: '300' },
                  { key: 'bench-press', label: 'bench-press', kind: 'update', before: '200', after: '210' },
                ],
            ...(state.spellingCollision
              ? {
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
                }
              : {}),
          },
          errors: [],
        });
      }
      return;
    }
    // POST /programs/:p/import/google-sheet — canned two-tab workbook (#1111).
    // Mirrors the real endpoint's failures: 400 for a link that is not a Google
    // Sheet, 422 (with withPrivateSheet) for a sheet that is not link-shared.
    if (method === 'POST' && rest[0] === 'import' && rest[1] === 'google-sheet' && rest.length === 2) {
      const body = await readBody(req);
      if (!String(body?.url ?? '').includes('docs.google.com/spreadsheets/d/')) {
        json(res, { statusCode: 400, message: 'Only Google Sheets links (docs.google.com) can be imported.', error: 'Bad Request' }, 400);
        return;
      }
      if (state.privateSheet) {
        json(
          res,
          {
            statusCode: 422,
            message:
              'This sheet is not shared. In Google Sheets, click Share and set General access to "Anyone with the link" (Viewer), then try again.',
            error: 'Unprocessable Entity',
          },
          422,
        );
        return;
      }
      json(res, {
        tabs: [
          {
            name: 'TOC',
            rowCount: 3,
            classification: { type: null, confidence: 0.1, bucket: 'low', reasons: [], alternatives: [] },
            suggestedKind: null,
            csv: null,
            skipReason: 'Not recognized as lift history, training maxes, strength goals or a program.',
          },
          {
            name: 'LIFT_RECORDS',
            rowCount: 3,
            classification: { type: 'lift-records', confidence: 0.95, bucket: 'high', reasons: [], alternatives: [] },
            suggestedKind: 'lift-records',
            csv: 'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes\nRPT,38,1,12/29/2025,Bench P.,1,180,8,\nRPT,38,1,12/29/2025,Bench P.,2,170,7,',
            skipReason: null,
          },
          {
            name: 'TRAINING_MAXES',
            rowCount: 3,
            classification: { type: 'training-maxes', confidence: 0.95, bucket: 'high', reasons: [], alternatives: [] },
            suggestedKind: 'training-maxes',
            csv: 'Date Updated,Lift,Weight\n9/25/2026,Squat,300\n9/25/2026,Bench P.,210',
            skipReason: null,
          },
        ],
      });
      return;
    }
    // POST /programs/:p/import/:batchId/undo — Phase 3 undo
    if (method === 'POST' && rest[0] === 'import' && rest.length === 3 && rest[2] === 'undo') {
      // Undoing the seeded training-maxes import puts back the max it raised (#1405).
      const tm = state.trainingMaxImport;
      if (tm && tm.batch.id === rest[1]) {
        state.trainingMaxes.find((m) => m.lift === tm.lift).weight = tm.before;
        state.trainingMaxImport = null;
        json(res, { batchId: rest[1], restored: 1, removed: 0, skipped: 0, flagged: [] });
        return;
      }
      // Undoing a recorded batch removes its macrocycles (#1257).
      const batch = state.importBatches.find((b) => b.id === rest[1]);
      if (batch) {
        state.assignedMacrocycles = state.assignedMacrocycles.filter((m) => !batch.macrocycleIds.includes(m.id));
        state.importBatches = state.importBatches.filter((b) => b !== batch);
      }
      // Both rows were ones the import created, so the undo removed them (#3460).
      json(res, { batchId: rest[1], restored: 2, removed: 2, skipped: 0, flagged: [] });
      return;
    }
  }

  // 404 fallback
  console.warn(`[mock-api] Unhandled: ${method} ${url.pathname}`);
  json(res, { statusCode: 404, message: `Not found: ${method} ${url.pathname}` }, 404);
});

// Port defaults to 3004 (what playwright.config expects); overridable via MOCK_API_PORT so a
// unit test can spawn an isolated instance without colliding with a running Playwright/dev mock.
// MOCK_API_PORT=0 takes a free port from the OS; the log line below reports the one bound (#1671).
const PORT = process.env.MOCK_API_PORT ? Number(process.env.MOCK_API_PORT) : 3004;
// Bind explicitly to 127.0.0.1 (IPv4 loopback) rather than the default all-interfaces
// address: on Windows the default bind is non-deterministic (sometimes ::1-only), so a
// client dialing 127.0.0.1 can get ECONNREFUSED. Pinning the bind and every client to
// 127.0.0.1 keeps them in agreement on every platform. See CLAUDE.md / issue #741.
// Never close an idle keep-alive socket (#2374). Playwright's request fixture and Next's fetches
// pool their sockets. With Node's default 5 s timeout, a mock stalled by a loaded machine could
// let that timer fire after a client had sent a request on the socket but before the mock read it:
// the socket closed with the request unread, and the client got `read ECONNRESET` at random.
server.keepAliveTimeout = 0;
server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-api] Listening on http://127.0.0.1:${server.address().port}`);
});
