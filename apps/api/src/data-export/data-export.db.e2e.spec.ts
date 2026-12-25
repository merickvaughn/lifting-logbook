// Real-Postgres E2E for Download My Data (#947). As in lift-modification.db.e2e.spec.ts, `app`
// boots against the restricted lifting_app role, so these requests run through RlsInterceptor and
// forced row-level security, and `prisma` is the owner connection, used only to seed and clean up
// across synthetic users. The in-memory suite covers auth, the empty account and logging.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Prisma, PrismaClient } from '@prisma/client';
import { strFromU8, unzipSync } from 'fflate';
import { parseCsvText } from '@lifting-logbook/core/csv';
import type { ImportCommitResponse, ImportKind, ImportPreviewResponse } from '@lifting-logbook/types';
import { PrismaService } from '../adapters/prisma/prisma.service';
import { UserDataRows } from '../ports/IUserDataExportRepository';
import { createTestApp } from '../testing/create-test-app';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_OWNER = 'db-e2e-export';
const USER_OTHER = 'db-e2e-export-other';
const USER_IMPORT = 'db-e2e-export-import';
const USERS = [USER_OWNER, USER_OTHER, USER_IMPORT];
const ACTIVE_PROGRAM = '5-3-1';
const SECOND_PROGRAM = 'rpt';
const OWNER_PROGRAM_ID = '0e947000-0000-4000-8000-000000000001';
const OTHER_PROGRAM_ID = '0e947000-0000-4000-8000-000000000002';
const IMPORT_PROGRAM_ID = '0e947000-0000-4000-8000-000000000003';
// In most rows seeded for USER_OTHER, so a leak of those shows up in the archive's text. The exact
// row counts below catch a leak from the tables with no text column to carry it.
const OTHER_MARK = 'other-user-marker';

/**
 * Each user-scoped model, and where `logbook.json` keeps it. Read against the live schema below,
 * so a new table fails this suite until the export covers it. A model listed here but seeded with
 * no rows fails too.
 */
const LOGBOOK_KEYS: Record<string, keyof UserDataRows | 'customProgramSpecs'> = {
  LiftRecord: 'liftRecords',
  TrainingMax: 'trainingMaxes',
  Macrocycle: 'macrocycles',
  MacrocycleDashboard: 'macrocycleDashboards',
  TrainingMaxHistory: 'trainingMaxHistory',
  // Weigh-ins are body measurements of kind weight (#1864) and export as bodyWeights; the other
  // kinds export as bodyMeasurements (#1865). The two together hold every row, checked below.
  BodyMeasurement: 'bodyMeasurements',
  StrengthGoal: 'strengthGoals',
  WorkoutDateOverride: 'workoutDateOverrides',
  WorkoutSkipOverride: 'workoutSkipOverrides',
  WorkoutEndMark: 'workoutEndMarks',
  WorkoutLiftOverride: 'workoutLiftOverrides',
  LiftMetadata: 'liftMetadata',
  CustomLift: 'customLifts',
  BarbellComplex: 'barbellComplexes',
  SavedGroup: 'savedGroups',
  ProgramDayGroup: 'programDayGroups',
  PhaseStretch: 'phaseStretches',
  ProposedAddition: 'proposedAdditions',
  LiftAlias: 'liftAliases',
  LiftModification: 'liftModifications',
  LiftModificationMax: 'liftModificationMaxes',
  MissingMaxDismissal: 'missingMaxDismissals',
  UserSettings: 'userSettings',
  FocusBlock: 'focusBlocks',
  FocusDayState: 'focusDayStates',
  SupplementDayType: 'supplementDayTypes',
  SupplementItem: 'supplementItems',
  SupplementDose: 'supplementDoses',
  SupplementMixPart: 'supplementMixParts',
  SupplementChange: 'supplementChanges',
  GoogleSheetLink: 'googleSheetLinks',
  MacrocycleScheduledWorkout: 'macrocycleScheduledWorkouts',
  CustomProgram: 'customPrograms',
  CustomProgramSpec: 'customProgramSpecs',
};
// Internal undo state for an import, and the hourly count of import suggestion requests (#1174):
// not the user's data. A Clear data snapshot (#1309) holds rows the lifter cleared, and its sets
// download from the snapshot itself.
// A pending Google link attempt (#1432) holds only a state hash and a PKCE verifier. An idempotency
// key (#1662) holds a write's response, so a retry gets it again.
const NOT_EXPORTED = [
  'DataSnapshot',
  'GoogleOauthRequest',
  'IdempotencyKey',
  'ImportBatch',
  'ImportSuggestionUsage',
  'SupplementSuggestionUsage',
];

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallbacks never run (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

const DAY = new Date('2026-01-05T00:00:00.000Z');

async function cleanUsers(prisma: PrismaClient): Promise<void> {
  const where = { userId: { in: USERS } };
  await prisma.liftRecord.deleteMany({ where });
  await prisma.trainingMax.deleteMany({ where });
  await prisma.macrocycle.deleteMany({ where });
  await prisma.macrocycleDashboard.deleteMany({ where });
  await prisma.trainingMaxHistory.deleteMany({ where });
  await prisma.bodyMeasurement.deleteMany({ where });
  await prisma.strengthGoal.deleteMany({ where });
  await prisma.workoutDateOverride.deleteMany({ where });
  await prisma.workoutSkipOverride.deleteMany({ where });
  await prisma.workoutLiftOverride.deleteMany({ where });
  await prisma.workoutEndMark.deleteMany({ where });
  await prisma.liftMetadata.deleteMany({ where });
  await prisma.customLift.deleteMany({ where });
  await prisma.barbellComplex.deleteMany({ where });
  await prisma.savedGroup.deleteMany({ where });
  await prisma.programDayGroup.deleteMany({ where });
  await prisma.phaseStretch.deleteMany({ where });
  await prisma.proposedAddition.deleteMany({ where });
  await prisma.liftAlias.deleteMany({ where });
  await prisma.liftModification.deleteMany({ where });
  await prisma.missingMaxDismissal.deleteMany({ where });
  await prisma.userSettings.deleteMany({ where });
  await prisma.focusBlock.deleteMany({ where });
  await prisma.focusDayState.deleteMany({ where });
  await prisma.supplementItem.deleteMany({ where }); // Doses and mix parts cascade.
  await prisma.supplementDayType.deleteMany({ where });
  await prisma.supplementChange.deleteMany({ where });
  await prisma.googleSheetLink.deleteMany({ where });
  await prisma.macrocycleScheduledWorkout.deleteMany({ where });
  await prisma.customProgram.deleteMany({ where });
  await prisma.importBatch.deleteMany({ where });
  await prisma.importSuggestionUsage.deleteMany({ where });
  await prisma.supplementSuggestionUsage.deleteMany({ where });
  await prisma.idempotencyKey.deleteMany({ where });
}

/** At least one row in every user-scoped table. `mark` lands in a text column of most. */
async function seedUser(
  prisma: PrismaClient,
  userId: string,
  mark: string,
  customProgramId: string,
): Promise<void> {
  const program = ACTIVE_PROGRAM;
  const workout = { userId, program, macrocycleNum: 1, workoutNum: 1 };
  const sets = (lift: string, weight: number) => ({
    ...workout,
    date: DAY,
    lift,
    setNum: 1,
    weight,
    reps: 5,
    notes: mark,
  });
  await prisma.liftRecord.createMany({
    data: [
      sets('Squat', 200),
      sets('Bench Press', 150),
      { ...sets('Bench Press', 140), occurrence: 1 },
      { ...sets('Squat', 180), program: SECOND_PROGRAM },
    ],
  });
  await prisma.trainingMax.createMany({
    data: [
      { userId, program, lift: 'Squat', weight: 300, dateUpdated: DAY },
      { userId, program, lift: 'Bench Press', weight: 200, dateUpdated: DAY },
      { userId, program: SECOND_PROGRAM, lift: 'Squat', weight: 280, dateUpdated: DAY },
    ],
  });
  await prisma.macrocycleDashboard.create({
    data: {
      userId,
      program,
      macrocycleUnit: 'month',
      macrocycleNum: 1,
      macrocycleDate: DAY,
      sheetName: mark,
      macrocycleStartWeekday: 'Monday',
    },
  });
  await prisma.macrocycle.create({
    data: { userId, program, macrocycleNum: 1, startDate: DAY, status: 'in-progress', origin: 'live' },
  });
  await prisma.trainingMaxHistory.create({
    data: { userId, program, lift: mark, weight: 300, date: DAY, source: 'test' },
  });
  // Two weigh-ins, the later date first, so the export's date order is visible (#1627).
  // Stored as body measurements of kind weight since #1864; the export still lists them as weigh-ins.
  const weighIn = { userId, kind: 'weight', side: 'none', unit: 'lbs' };
  await prisma.bodyMeasurement.create({ data: { ...weighIn, date: new Date('2026-01-06T00:00:00.000Z'), value: 181 } });
  await prisma.bodyMeasurement.create({ data: { ...weighIn, date: DAY, value: 180 } });
  await prisma.bodyMeasurement.createMany({
    data: [
      { userId, date: DAY, kind: 'upper_arm', side: 'right', value: 15.5, unit: 'in' },
      // A skinfold, stored in mm (#2272).
      { userId, date: DAY, kind: 'skinfold_triceps', side: 'none', value: 12.5, unit: 'mm' },
      // Two methods of body fat on one date (#2071).
      { userId, date: DAY, kind: 'body_fat', side: 'none', method: 'dexa', value: 18.5, unit: '%' },
      { userId, date: DAY, kind: 'body_fat', side: 'none', method: 'calipers', value: 20.5, unit: '%' },
      { userId, date: new Date('2026-01-06T00:00:00.000Z'), kind: 'chest', side: 'none', value: 104, unit: 'cm' },
    ],
  });
  await prisma.strengthGoal.createMany({
    data: [
      { userId, program, lift: 'Squat', goalType: 'absolute', target: 400, unit: 'lbs' },
      { userId, program, lift: 'Bench Press', goalType: 'relative', ratio: 1.5, unit: 'kg' },
    ],
  });
  await prisma.workoutDateOverride.create({ data: { ...workout, newDate: DAY } });
  await prisma.workoutSkipOverride.create({ data: { ...workout, reason: mark } });
  await prisma.workoutLiftOverride.create({ data: { ...workout, lift: 'Squat', action: mark } });
  await prisma.workoutEndMark.create({ data: workout });
  // With the lifter's own how-to link (#2293), which Download My Data carries with the rest.
  await prisma.liftMetadata.create({
    data: { userId, lift: 'Squat', muscleGroups: [mark], substitutions: [], demoUrl: `https://example.com/${mark}-squat` },
  });
  const customLift = await prisma.customLift.create({
    data: {
      userId,
      name: `${mark} press`,
      classification: 'compound',
      patterns: ['push', 'vertical'],
      jointActions: ['extension'],
      complexity: 'compound',
      isBodyweightComponent: true,
    },
  });
  // A set of the custom lift, stored by its id, which an import must resolve by name (#1531).
  await prisma.liftRecord.create({ data: sets(customLift.id, 95) });
  // A custom lift component is stored by its id (#1291), which the import must resolve by name.
  const complex = await prisma.barbellComplex.create({
    data: {
      userId,
      name: `${mark} complex`,
      components: [
        { lift: 'Romanian Deadlift', reps: 6 },
        { lift: customLift.id, reps: 3 },
      ],
      // Interval timing and an own max, which complexes.csv carries to the importing account (#1558).
      workSeconds: 45,
      restSeconds: 15,
      rounds: 8,
      trainingMax: 152.5,
    },
  });
  // A custom lift in a saved group is stored by its id too (#1742).
  await prisma.savedGroup.create({ data: { userId, name: `${mark} group`, lifts: ['Bench Press', customLift.id] } });
  // A program-day group, in logbook.json only (#1743).
  await prisma.programDayGroup.create({
    data: { userId, program: mark, offset: 0, lifts: [{ lift: 'Bench Press' }, { lift: customLift.id, occurrence: 1 }] },
  });
  // A training phase stretch with its focus block turned down (#2478), in logbook.json only (#1562).
  await prisma.phaseStretch.create({
    data: { userId, setting: 'training', phase: 'power', startDate: DAY, endDate: null, focusSuggestionDismissed: true },
  });
  // A proposed addition (#2853), in logbook.json only: no import reads them.
  await prisma.proposedAddition.create({ data: { userId, lift: customLift.id, note: mark } });
  await prisma.liftAlias.create({ data: { userId, name: `${mark} squat`, liftId: 'back-squat' } });
  const modification = await prisma.liftModification.create({ data: { userId, lift: 'bench-press', name: mark } });
  await prisma.liftModificationMax.create({
    data: { userId, program: mark, modificationId: modification.id, weight: 185, dateUpdated: DAY },
  });
  await prisma.missingMaxDismissal.create({ data: { userId, program: mark, liftId: 'romanian-deadlift' } });
  await prisma.userSettings.create({
    data: {
      userId,
      activeProgram: program,
      bodyFatFormula: 'female',
      midThighDistanceCm: 18,
      phaseSuggestionDays: 30,
      // The age and Physique settings are the lifter's data too (#2275).
      age: 38,
      ageSetOn: DAY,
      // Their equipment too (#2287).
      equipment: ['barbell', 'rack'],
      physiqueSettings: { leftRight: { thresholdPercent: 4 }, change: { enabled: false } },
      // And their maintenance range, as entered (#2874).
      maintenanceRangeBottom: 160,
      maintenanceRangeTop: 175.5,
      maintenanceRangeUnit: 'lbs',
    },
  });
  await prisma.focusBlock.create({
    data: {
      userId,
      series: mark,
      // A strength quality is the block's area like any other (#2306).
      area: 'Power',
      period: 'monthly',
      align: 'calendar',
      start: DAY,
      selection: 'rules',
      overlap: 'swap',
      progression: 'double',
      priority: 1,
      timer: {},
      onEnd: 'prompt',
      pool: [],
    },
  });
  await prisma.focusDayState.create({ data: { ...workout, state: { mark } } });
  await prisma.supplementDayType.create({ data: { userId, id: 'lift', name: mark, position: 0 } });
  const supplement = {
    userId,
    name: mark,
    keyCompound: '',
    timing: '',
    shortNote: '',
    longNote: '',
    status: 'active',
    unverified: false,
    links: [],
    ingredients: [],
    isMix: true,
    position: 0,
  };
  await prisma.supplementItem.create({ data: { ...supplement, id: `${mark}-mix` } });
  await prisma.supplementDose.create({
    data: { userId, itemId: `${mark}-mix`, position: 0, slot: 'pre', amount: '1 scoop', servings: 1, dayTypes: ['lift'] },
  });
  await prisma.supplementMixPart.create({
    data: { userId, mixId: `${mark}-mix`, position: 0, partItemId: `${mark}-part`, name: mark, ingredients: [] },
  });
  await prisma.supplementChange.create({ data: { userId, seq: 1, date: DAY, type: 'mix_split', payload: { mixId: mark } } });
  await prisma.googleSheetLink.create({
    data: {
      userId,
      status: 'linked',
      spreadsheetId: `${mark}-spreadsheet-id`,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${mark}/edit`,
      grantedScope: 'https://www.googleapis.com/auth/drive.file',
      refreshTokenCiphertext: Buffer.from(`${mark}-ciphertext`),
      refreshTokenDekCiphertext: Buffer.from(`${mark}-wrapped-key`),
      refreshTokenNonce: Buffer.alloc(12, 7),
    },
  });
  await prisma.macrocycleScheduledWorkout.create({ data: { ...workout, weekNum: 1, scheduledDate: DAY } });
  await prisma.customProgram.create({
    data: {
      id: customProgramId,
      userId,
      name: `${mark} plan`,
      specs: {
        create: [
          {
            week: 1,
            lift: 'Squat',
            increment: 5,
            order: 1,
            sets: 3,
            reps: 5,
            warmUpPct: '.5',
            wtDecrementPct: 0,
            activation: mark,
            // A slot that starts with a modification on (#1155), which the export carries (#1539).
            modifications: [modification.id],
          },
          // A row that plans the complex (#1514).
          {
            week: 1,
            lift: `complex:${complex.id}`,
            increment: 5,
            order: 2,
            sets: 3,
            reps: 1,
            warmUpPct: '',
            wtDecrementPct: 0,
            activation: '',
          },
        ],
      },
    },
  });
}

describeOrSkip('Download My Data HTTP (e2e, PrismaRepositoryFactory)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaClient;
  let files: Record<string, string>;
  let logbook: { schemaVersion: number; exportedAt: string; tables: Record<string, unknown> };

  const upload = (
    user: string,
    program: string,
    mode: 'preview' | 'commit',
    csv: string,
    destination: ImportKind,
  ) => {
    const boundary = '----DataExportBoundary';
    const query = mode === 'commit' ? `?mode=commit&destination=${destination}` : '?mode=preview';
    return app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: 'POST',
        url: `/programs/${program}/import${query}`,
        headers: {
          authorization: `Bearer ${user}`,
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: [
          `--${boundary}`,
          'Content-Disposition: form-data; name="file"; filename="upload.csv"',
          'Content-Type: text/csv',
          '',
          csv,
          `--${boundary}--`,
          '',
        ].join('\r\n'),
      });
  };

  beforeAll(async () => {
    // Allowed by jest.env.setup.js Proxy because value === LIFTING_TC_DATABASE_URL.
    process.env.DATABASE_URL = APP_ROLE_URL;
    prisma = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await cleanUsers(prisma);
    await seedUser(prisma, USER_OWNER, 'owner-marker', OWNER_PROGRAM_ID);
    await prisma.customLift.create({
      data: { userId: USER_OWNER, name: 'owner-marker row', classification: 'compound', patterns: ['pull'], jointActions: [] },
    });
    await seedUser(prisma, USER_OTHER, OTHER_MARK, OTHER_PROGRAM_ID);
    // `logbook.json` holds one settings row, so only the value can show whose it is.
    await prisma.userSettings.update({
      where: { userId: USER_OTHER },
      data: { activeProgram: OTHER_PROGRAM_ID },
    });
    await prisma.customProgram.create({
      data: { id: IMPORT_PROGRAM_ID, userId: USER_IMPORT, name: 'import target' },
    });
    // Non-empty, as the acceptance criterion asks: the importing account already has its own rows.
    await prisma.liftRecord.create({
      data: {
        userId: USER_IMPORT,
        program: ACTIVE_PROGRAM,
        macrocycleNum: 9,
        workoutNum: 1,
        date: DAY,
        lift: 'Deadlift',
        setNum: 1,
        weight: 300,
        reps: 3,
      },
    });
    await prisma.trainingMax.create({
      data: { userId: USER_IMPORT, program: ACTIVE_PROGRAM, lift: 'Deadlift', weight: 350, dateUpdated: DAY },
    });
    // A custom lift of the importing account's own, which custom-lifts.csv names in another case.
    await prisma.customLift.create({
      data: { userId: USER_IMPORT, name: 'OWNER-MARKER ROW', classification: 'accessory', patterns: [], jointActions: [] },
    });

    app = await createTestApp();

    const res = await app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: 'GET', url: '/users/me/export', headers: { authorization: `Bearer ${USER_OWNER}` } });
    expect(res.statusCode).toBe(200);
    files = Object.fromEntries(
      Object.entries(unzipSync(new Uint8Array(res.rawPayload))).map(([path, bytes]) => [path, strFromU8(bytes)]),
    );
    logbook = JSON.parse(files['logbook.json']!);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await cleanUsers(prisma).catch(() => undefined);
    await prisma?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('runs as the restricted role, not the owner', async () => {
    const rows = await app.get(PrismaService, { strict: false }).$queryRaw<
      Array<{ role: string; rolsuper: boolean; rolbypassrls: boolean }>
    >`SELECT current_user::text AS role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(rows).toEqual([{ role: 'lifting_app', rolsuper: false, rolbypassrls: false }]);
  });

  // #1510: on the database every worker shared, another suite's ALTER TABLE deadlocked this
  // suite's program-spec preview into a 500.
  it("runs on this Jest worker's own database", async () => {
    const [{ db }] = await prisma.$queryRaw<[{ db: string }]>`SELECT current_database() AS db`;
    expect(db).toMatch(new RegExp(`_w${process.env.JEST_WORKER_ID ?? '1'}$`));
  });

  it('accounts for every model in the schema', () => {
    const models = Prisma.dmmf.datamodel.models.map((model) => model.name).sort();
    expect(models).toEqual([...Object.keys(LOGBOOK_KEYS), ...NOT_EXPORTED].sort());
  });

  it.each(Object.entries(LOGBOOK_KEYS))('keeps %s in logbook.json as %s', (_model, key) => {
    const table =
      key === 'customProgramSpecs'
        ? (logbook.tables['customPrograms'] as { specs: unknown[] }[])[0]?.specs
        : logbook.tables[key];
    const rows = Array.isArray(table) ? table : [table];
    expect(rows.filter(Boolean).length).toBeGreaterThan(0);
  });

  // USER_OTHER has rows in every table too, so a leak from any of them changes the count.
  // BodyMeasurement's rows are split between two keys; its own test follows.
  it.each(Object.entries(LOGBOOK_KEYS).filter(([model]) => model !== 'CustomProgramSpec' && model !== 'BodyMeasurement'))(
    "holds exactly the owner's %s rows in %s",
    async (model, key) => {
      const delegates = prisma as unknown as Record<
        string,
        { count(args: { where: { userId: string } }): Promise<number> }
      >;
      const stored = await delegates[model.charAt(0).toLowerCase() + model.slice(1)]!.count({
        where: { userId: USER_OWNER },
      });
      const table = logbook.tables[key];
      expect(stored).toBeGreaterThan(0);
      expect(Array.isArray(table) ? table.length : 1).toBe(stored);
    },
  );

  // spec: requirement-250
  it("holds the owner's settings, not another user's", () => {
    // The body-fat formula (#2071), the age and the Physique settings (#2275) are the lifter's data too.
    expect(logbook.tables['userSettings']).toMatchObject({
      activeProgram: ACTIVE_PROGRAM,
      bodyFatFormula: 'female',
      midThighDistanceCm: 18,
      phaseSuggestionDays: 30,
      age: 38,
      ageSetOn: '2026-01-05T00:00:00.000Z',
      equipment: ['barbell', 'rack'],
      physiqueSettings: { leftRight: { thresholdPercent: 4 }, change: { enabled: false } },
      maintenanceRangeBottom: 160,
      maintenanceRangeTop: 175.5,
      maintenanceRangeUnit: 'lbs',
    });
  });

  it("keeps the owner's complex with its components in order (#1506)", async () => {
    const press = await prisma.customLift.findFirstOrThrow({ where: { userId: USER_OWNER, name: 'owner-marker press' } });
    expect(logbook.tables['barbellComplexes']).toEqual([
      expect.objectContaining({
        name: 'owner-marker complex',
        components: [
          { lift: 'Romanian Deadlift', reps: 6 },
          { lift: press.id, reps: 3 },
        ],
      }),
    ]);
  });

  it('writes complexes.csv and the row planning a complex by name, not id (#1514)', () => {
    expect(parseCsvText(files['complexes.csv']!)).toEqual([
      ['Complex', 'Component', 'Lift', 'Reps', 'Work Seconds', 'Rest Seconds', 'Rounds', 'Training Max'],
      ['owner-marker complex', '1', 'Romanian Deadlift', '6', '45', '15', '8', '152.5'],
      ['owner-marker complex', '2', 'owner-marker press', '3', '45', '15', '8', '152.5'],
    ]);
    expect(files[`other-programs/owner-marker-plan-${OWNER_PROGRAM_ID.slice(0, 8)}/program-spec.csv`]).toContain(
      'complex:owner-marker complex',
    );
  });

  it('never shows another user, in any file', () => {
    const paths = Object.keys(files);
    expect(paths.length).toBeGreaterThanOrEqual(5);
    for (const path of paths) {
      expect(files[path]).not.toContain(OTHER_MARK);
      expect(files[path]).not.toContain(OTHER_PROGRAM_ID);
      expect(files[path]).not.toContain(USER_OTHER);
    }
    expect(files['logbook.json']).toContain('owner-marker');
  });

  // The filtered sets download (#1308) reads through the same forced row-level security.
  describe('filtered sets download', () => {
    const get = (url: string, user = USER_OWNER) =>
      app.getHttpAdapter().getInstance().inject({ method: 'GET', url, headers: { authorization: `Bearer ${user}` } });

    it("holds only the owner's sets, under every filter, with no status the lifter didn't choose", async () => {
      for (const filter of ['', `?program=${ACTIVE_PROGRAM}`, '?from=2026-01-01&to=2026-01-31']) {
        const res = await get(`/users/me/export/lift-records${filter}`);
        expect(res.statusCode).toBe(200);
        expect(res.body).not.toContain(OTHER_MARK);
        expect(res.body).toContain('owner-marker');
      }
      const owned = await prisma.liftRecord.count({ where: { userId: USER_OWNER } });
      const parts = (await get('/users/me/export/lift-records/parts')).json<{ rows: number }>();
      expect(parts.rows).toBe(owned);
      // The live run's `in-progress` was never chosen, so it isn't written: re-uploaded, it would
      // come back locked on an imported macrocycle (decision 22).
      const [header = [], ...active] = parseCsvText(
        (await get(`/users/me/export/lift-records?program=${ACTIVE_PROGRAM}`)).body,
      );
      const status = header.indexOf('Status');
      expect(status).toBeGreaterThan(-1);
      expect(active.length).toBeGreaterThan(0);
      expect(active.map((row) => String(row[status] ?? ''))).toEqual(active.map(() => ''));
    });

    it("404s another user's macrocycle, which row-level security hides", async () => {
      const theirs = await prisma.macrocycle.findFirstOrThrow({ where: { userId: USER_OTHER } });
      expect((await get(`/users/me/export/lift-records?macrocycle=${theirs.id}`)).statusCode).toBe(404);
      const mine = await prisma.macrocycle.findFirstOrThrow({ where: { userId: USER_OWNER, program: ACTIVE_PROGRAM } });
      const res = await get(`/users/me/export/lift-records?macrocycle=${mine.id}`);
      expect(res.statusCode).toBe(200);
      expect(res.body.split('\n').slice(1).filter((line) => line.trim() !== '')).toHaveLength(
        await prisma.liftRecord.count({ where: { userId: USER_OWNER, program: ACTIVE_PROGRAM, macrocycleNum: mine.macrocycleNum } }),
      );
    });
  });

  // ADR-047: the link's status, sheet URL, last mirror and creation time, never a token column.
  it('exports the Google Sheet link without its ciphertext or spreadsheet ID', () => {
    const [row, ...rest] = logbook.tables['googleSheetLinks'] as Record<string, unknown>[];
    expect(rest).toEqual([]);
    expect(Object.keys(row!).sort()).toEqual(['createdAt', 'lastMirroredAt', 'spreadsheetUrl', 'status']);
    expect(files['logbook.json']).not.toMatch(/refreshToken|owner-marker-ciphertext|owner-marker-spreadsheet-id/);
  });

  it("exports the owner's lift metadata with the lifter's how-to link (#2293)", () => {
    expect(logbook.tables['liftMetadata']).toEqual([
      expect.objectContaining({ lift: 'Squat', muscleGroups: ['owner-marker'], demoUrl: 'https://example.com/owner-marker-squat' }),
    ]);
  });

  it('carries a turned-down focus block suggestion with its phase (#2478)', () => {
    expect(logbook.tables['phaseStretches']).toEqual([
      expect.objectContaining({ setting: 'training', phase: 'power', focusSuggestionDismissed: true }),
    ]);
  });

  it('leaves the user id out of logbook.json', () => {
    expect(files['logbook.json']).not.toContain(USER_OWNER);
    expect(files['logbook.json']).not.toContain('"userId"');
  });

  it('exports weigh-ins in date order, without userId or program (#1627)', () => {
    const rows = logbook.tables['bodyWeights'] as Record<string, unknown>[];
    expect(rows.map((row) => [row['date'], row['weight']])).toEqual([
      ['2026-01-05T00:00:00.000Z', 180],
      ['2026-01-06T00:00:00.000Z', 181],
    ]);
    for (const row of rows) {
      expect(row).not.toHaveProperty('userId');
      expect(row).not.toHaveProperty('program');
    }
  });

  it('exports the other body measurements in date order, without userId, and every row once across the two keys (#1865)', async () => {
    const rows = logbook.tables['bodyMeasurements'] as Record<string, unknown>[];
    expect(rows.map((row) => [row['kind'], row['side'], row['method'], row['value'], row['unit']])).toEqual([
      ['body_fat', 'none', 'calipers', 20.5, '%'],
      ['body_fat', 'none', 'dexa', 18.5, '%'],
      ['skinfold_triceps', 'none', 'none', 12.5, 'mm'],
      ['upper_arm', 'right', 'none', 15.5, 'in'],
      ['chest', 'none', 'none', 104, 'cm'],
    ]);
    for (const row of rows) expect(row).not.toHaveProperty('userId');
    const stored = await prisma.bodyMeasurement.count({ where: { userId: USER_OWNER } });
    expect(rows.length + (logbook.tables['bodyWeights'] as unknown[]).length).toBe(stored);
  });

  it('writes the second program and the custom program to their own folders', () => {
    expect(files[`other-programs/${SECOND_PROGRAM}/training-maxes.csv`]).toContain('280');
    expect(files[`other-programs/owner-marker-plan-${OWNER_PROGRAM_ID.slice(0, 8)}/program-spec.csv`]).toContain(
      'Squat',
    );
  });

  describe.each<[string, ImportKind, () => string, string]>([
    // First: the files after it name these lifts (#1531).
    ['custom-lifts.csv', 'custom-lifts', () => files['custom-lifts.csv']!, ACTIVE_PROGRAM],
    ['lift-records.csv', 'lift-records', () => files['lift-records.csv']!, ACTIVE_PROGRAM],
    ['training-maxes.csv', 'training-maxes', () => files['training-maxes.csv']!, ACTIVE_PROGRAM],
    ['strength-goals.csv', 'strength-goals', () => files['strength-goals.csv']!, ACTIVE_PROGRAM],
    // Before the program spec, which names its complex (#1514).
    ['complexes.csv', 'complexes', () => files['complexes.csv']!, ACTIVE_PROGRAM],
    ['groups.csv', 'groups', () => files['groups.csv'] ?? '', ACTIVE_PROGRAM],
    ['equipment.csv', 'equipment', () => files['equipment.csv'] ?? '', ACTIVE_PROGRAM],
    [
      'program-spec.csv',
      'program-spec',
      () => files[`other-programs/owner-marker-plan-${OWNER_PROGRAM_ID.slice(0, 8)}/program-spec.csv`]!,
      IMPORT_PROGRAM_ID,
    ],
  ])('%s on a non-empty account', (_file, kind, csv, program) => {
    it('classifies itself and validates with no errors', async () => {
      const res = await upload(USER_IMPORT, program, 'preview', csv(), kind);
      expect(res.statusCode).toBe(200);
      const preview = res.json() as ImportPreviewResponse;
      // `type` is only set when the classifier clears its auto-accept threshold.
      expect(preview.classification.type).toBe(kind);
      expect(preview.destination).toBe(kind);
      expect(preview.errors).toEqual([]);
      // `errors` can't catch a lift it doesn't recognize: that row is only marked for a decision.
      expect(preview.preview?.unresolved).toBe(0);
    });

    it('commits, and writes its rows', async () => {
      const res = await upload(USER_IMPORT, program, 'commit', csv(), kind);
      expect(res.statusCode).toBe(200);
      expect((res.json() as ImportCommitResponse).created).toBeGreaterThan(0);
    });
  });

  it('writes custom-lifts.csv with each lift by name and its definition (#1531)', () => {
    expect(parseCsvText(files['custom-lifts.csv']!)).toEqual([
      ['Custom Lift', 'Classification', 'Patterns', 'Joint Actions', 'Complexity', 'Bodyweight'],
      ['owner-marker press', 'compound', 'push; vertical', 'extension', 'compound', 'TRUE'],
      ['owner-marker row', 'compound', 'pull', '', 'simple', 'FALSE'],
    ]);
  });

  // The imports above ran in file order, custom-lifts.csv first.
  it("recreates the owner's custom lifts, keeps the importing account's own, and the sets name the new lift (#1531)", async () => {
    const imported = await prisma.customLift.findMany({ where: { userId: USER_IMPORT }, orderBy: { name: 'asc' } });
    expect(imported.map(({ name, classification, patterns, jointActions, complexity, isBodyweightComponent }) => ({
      name, classification, patterns, jointActions, complexity, isBodyweightComponent,
    }))).toEqual([
      // The account's own lift of the same name, in another case: kept as it was, not duplicated.
      { name: 'OWNER-MARKER ROW', classification: 'accessory', patterns: [], jointActions: [], complexity: 'simple', isBodyweightComponent: false },
      {
        name: 'owner-marker press',
        classification: 'compound',
        patterns: ['push', 'vertical'],
        jointActions: ['extension'],
        complexity: 'compound',
        isBodyweightComponent: true,
      },
    ]);
    const press = await prisma.customLift.findFirstOrThrow({ where: { userId: USER_IMPORT, name: 'owner-marker press' } });
    const owners = await prisma.customLift.findFirstOrThrow({ where: { userId: USER_OWNER, name: 'owner-marker press' } });
    expect(press.id).not.toBe(owners.id);
    expect(await prisma.liftRecord.findFirst({ where: { userId: USER_IMPORT, lift: press.id } })).toMatchObject({
      program: ACTIVE_PROGRAM,
      weight: 95,
      reps: 5,
    });
    expect(await prisma.liftRecord.count({ where: { userId: USER_IMPORT, lift: owners.id } })).toBe(0);
  });

  // complexes.csv ran before the custom program's spec.
  it("restores the complex on the importing account's lifts, and the spec row plans it (#1514)", async () => {
    const press = await prisma.customLift.findFirstOrThrow({ where: { userId: USER_IMPORT, name: 'owner-marker press' } });
    const restored = await prisma.barbellComplex.findFirstOrThrow({
      where: { userId: USER_IMPORT, name: 'owner-marker complex' },
    });
    expect(restored.components).toEqual([
      { lift: 'Romanian Deadlift', reps: 6 },
      { lift: press.id, reps: 3 },
    ]);
    expect(restored).toMatchObject({ workSeconds: 45, restSeconds: 15, rounds: 8, trainingMax: 152.5 });
    const row = await prisma.customProgramSpec.findFirstOrThrow({ where: { programId: IMPORT_PROGRAM_ID, order: 2 } });
    expect(row.lift).toBe(`complex:${restored.id}`);
  });

  // The program spec's import ran above. The ids are the exporting account's, as a restore into the
  // same account needs; the logger drops any id another account doesn't list.
  it("keeps each slot's start-on modifications through the export and import (#1539)", async () => {
    const modification = await prisma.liftModification.findFirstOrThrow({ where: { userId: USER_OWNER } });
    const spec = files[`other-programs/owner-marker-plan-${OWNER_PROGRAM_ID.slice(0, 8)}/program-spec.csv`]!;
    const [header = [], squat = []] = parseCsvText(spec);
    expect(squat[header.indexOf('Modifications')]).toBe(modification.id);
    const rows = await prisma.customProgramSpec.findMany({ where: { programId: IMPORT_PROGRAM_ID }, orderBy: { order: 'asc' } });
    expect(rows.map((r) => [r.order, r.modifications])).toEqual([
      [1, [modification.id]],
      [2, []],
    ]);
  });

  it("writes groups.csv with each lift by name, and restores the group on the importing account's lifts (#1742)", async () => {
    expect(parseCsvText(files['groups.csv'] ?? '')).toEqual([
      ['Saved Group', 'Position', 'Lift'],
      ['owner-marker group', '1', 'Bench Press'],
      ['owner-marker group', '2', 'owner-marker press'],
    ]);
    const press = await prisma.customLift.findFirstOrThrow({ where: { userId: USER_IMPORT, name: 'owner-marker press' } });
    const restored = await prisma.savedGroup.findFirstOrThrow({ where: { userId: USER_IMPORT, name: 'owner-marker group' } });
    expect(restored.lifts).toEqual(['Bench Press', press.id]);
  });

  it("restores the owner's equipment list (#2287)", async () => {
    const restored = await prisma.userSettings.findUnique({ where: { userId: USER_IMPORT } });
    expect(restored?.equipment).toEqual(['barbell', 'rack']);
  });

  it('restores the relative goal and the goal in kg as they were', async () => {
    const committed = await upload(USER_IMPORT, ACTIVE_PROGRAM, 'commit', files['strength-goals.csv']!, 'strength-goals');
    expect(committed.statusCode).toBe(200);

    // The import stores a built-in lift under its catalog id, whatever the file spelled it.
    const goal = await prisma.strengthGoal.findUnique({
      where: { userId_program_lift: { userId: USER_IMPORT, program: ACTIVE_PROGRAM, lift: 'bench-press' } },
    });
    expect(goal).toMatchObject({ goalType: 'relative', ratio: 1.5, unit: 'kg' });
  });

  it('skips a set already logged under another spelling of the lift', async () => {
    const macrocycleNum = 77;
    await prisma.liftRecord.create({
      data: {
        userId: USER_IMPORT,
        program: ACTIVE_PROGRAM,
        macrocycleNum,
        workoutNum: 1,
        date: new Date('2026-03-01T00:00:00.000Z'),
        lift: 'calf-raise',
        setNum: 1,
        weight: 100,
        reps: 10,
        notes: '',
      },
    });

    const res = await upload(
      USER_IMPORT,
      ACTIVE_PROGRAM,
      'commit',
      `Program,Macrocycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes\n${ACTIVE_PROGRAM},${macrocycleNum},1,2026-03-01,Calf Raises,1,100,10,\n`,
      'lift-records',
    );

    expect(res.statusCode).toBe(200);
    expect((res.json() as ImportCommitResponse).created).toBe(0);
    expect(await prisma.liftRecord.count({ where: { userId: USER_IMPORT, macrocycleNum } })).toBe(1);
  });
});
