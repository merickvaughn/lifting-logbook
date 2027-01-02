import type { ImportBreakdown, ImportClassification } from '@lifting-logbook/types';
import type { SpreadsheetCell } from '@lifting-logbook/core';
import { IMPORT_LIST_LIMIT } from '@lifting-logbook/types/values';
import { parseCsvText } from '@lifting-logbook/core/csv';
import { InMemoryRepositoryFactory } from '../../adapters/factory/in-memory-repository-factory';
import { GoogleSheetFetchError } from '../../adapters/google-sheets/google-sheet-export.client';
import { RepositoryBundle } from '../../ports/factory';
import { InvalidRequestError, RecordNotFoundError } from '../../ports/errors';
import { BreakdownMismatchError } from '../import-breakdown';
import { toHttpException } from '../import-error.filter';
import { assignImport } from './assign-import';
import { commitImport } from './commit-import';
import { dryRunImport } from './dry-run-import';
import { GoogleSheetWorkbookError, readGoogleSheetWorkbook, suggestedKindFor } from './google-sheet-workbook';
import { ImportFileRejectedError } from './import-rows';
import { ImportWriteInput } from './import-write';
import { listLiftRecordImportBatches, listTrainingMaxImportBatches } from './list-import-batches';
import { previewImport } from './preview-import';
import { undoImport } from './undo-import';

// The import use cases (#1665), run on the in-memory repositories without Nest. The HTTP contract
// they serve is covered by import.e2e.spec.ts and the DB e2e specs.

const PROGRAM = 'use-case-program';
const USER = { id: 'import-use-cases', email: 'u@example.com', provider: 'dev' };
const TODAY = new Date().toISOString().slice(0, 10);

const table = (...lines: string[]): SpreadsheetCell[][] => parseCsvText(lines.join('\n'));
const TM_FILE = table('Date Updated,Lift,Weight', '12/29/2025,Bench P.,182.5');
const LIFT_HEADER = 'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes';
const LIFT_FILE = table(
  LIFT_HEADER,
  '5-3-1,1,1,2026-01-01,Bench P.,1,180,5,',
  '5-3-1,1,1,2026-01-01,Bench P.,2,190,3,',
);

const repositories = (): Promise<RepositoryBundle> => new InMemoryRepositoryFactory().forUser(USER);

/** A commit's batch id, which only a commit through the Assign step that wrote nothing lacks. */
const batchOf = ({ batchId }: { batchId: string | null }): string => {
  if (batchId === null) throw new Error('The commit saved no batch');
  return batchId;
};

/**
 * Checks that `promise` rejects with an error of `type` and `message`. Jest's `toThrow(error)`
 * compares only the message, and the class is what picks the response's status.
 */
const expectRejection = async (promise: Promise<unknown>, type: new (...args: never[]) => Error, message: string) => {
  const err = await promise.then(
    () => new Error('Expected a rejection'),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(type);
  expect(err).toHaveProperty('message', message);
};

const writeInput = (fields: Partial<ImportWriteInput> = {}): ImportWriteInput => ({
  program: PROGRAM,
  destination: 'training-maxes',
  table: TM_FILE,
  assignEnabled: false,
  excludeKeys: new Set(),
  liftOverrides: {},
  splitDest: false,
  breakdown: null,
  reviewLiftNames: {},
  today: undefined,
  ...fields,
});

describe('previewImport', () => {
  it('classifies a training-max file and previews its rows without writing', async () => {
    const repos = await repositories();
    const result = await previewImport(repos, {
      program: PROGRAM,
      table: TM_FILE,
      destination: null,
      columnOverrides: null,
      assignEnabled: false,
      liftOverridesField: undefined,
      today: undefined,
    });
    expect(result.destination).toBe('training-maxes');
    expect(result.errors).toEqual([]);
    expect(result.preview?.creates).toBe(1);
    expect(await repos.trainingMax.getTrainingMaxes(PROGRAM)).toEqual([]);
  });

  it('returns no preview for a file it can’t classify, without parsing the lift overrides', async () => {
    const result = await previewImport(await repositories(), {
      program: PROGRAM,
      table: table('Colour,Size', 'red,4'),
      destination: null,
      columnOverrides: null,
      assignEnabled: true,
      liftOverridesField: 'not json',
      today: undefined,
    });
    expect(result).toMatchObject({ destination: null, preview: null, errors: [], assignEnabled: true });
  });

  it('refuses malformed lift overrides once the file has a kind', async () => {
    const preview = previewImport(await repositories(), {
      program: PROGRAM,
      table: TM_FILE,
      destination: null,
      columnOverrides: null,
      assignEnabled: false,
      liftOverridesField: 'not json',
      today: undefined,
    });
    await expectRejection(preview, InvalidRequestError, 'Invalid JSON in form field: liftOverrides');
  });

  it('previews lift records with soft validation', async () => {
    const result = await previewImport(await repositories(), {
      program: PROGRAM,
      table: LIFT_FILE,
      destination: 'lift-records',
      columnOverrides: null,
      assignEnabled: false,
      liftOverridesField: undefined,
      today: undefined,
    });
    expect(result.errors).toEqual([]);
    expect(result.preview?.creates).toBe(2);
  });
});

describe('previewImport errors (#928)', () => {
  it('sends the first errors with how many there were', async () => {
    const rows = Array.from({ length: IMPORT_LIST_LIMIT + 2 }, (_, i) => `Zorblax ${i + 1},not-a-class,,,simple,no`);
    const result = await previewImport(await repositories(), {
      program: PROGRAM,
      table: table('Custom Lift,Classification,Patterns,Joint Actions,Complexity,Bodyweight', ...rows),
      destination: 'custom-lifts',
      columnOverrides: null,
      assignEnabled: false,
      liftOverridesField: undefined,
      today: undefined,
    });
    expect(result.preview).toBeNull();
    expect(result.errors).toHaveLength(IMPORT_LIST_LIMIT);
    expect(result.errorTotal).toBe(IMPORT_LIST_LIMIT + 2);
    expect(result.errorCodes).toEqual([result.errors[0]?.code]);
  });
});

describe('dryRunImport', () => {
  it('counts what the commit would write, and writes nothing', async () => {
    const repos = await repositories();
    const result = await dryRunImport(repos, writeInput());
    expect(result).toMatchObject({ destination: 'training-maxes', created: 1, updated: 0, skipped: 0 });
    expect(await repos.trainingMax.getTrainingMaxes(PROGRAM)).toEqual([]);
  });

  it('refuses a breakdown with the Assign step off', async () => {
    const breakdown: ImportBreakdown = { stretches: [], excludedDates: [], nonCycleDates: [] };
    await expectRejection(
      dryRunImport(await repositories(), writeInput({ breakdown })),
      InvalidRequestError,
      'A breakdown needs the Assign step, which is off',
    );
  });

  it('refuses a breakdown for anything but lift records', async () => {
    const breakdown: ImportBreakdown = { stretches: [], excludedDates: [], nonCycleDates: [] };
    await expect(
      dryRunImport(await repositories(), writeInput({ breakdown, assignEnabled: true })),
    ).rejects.toBeInstanceOf(InvalidRequestError);
  });

  it('rejects a file it can’t parse with only a message as the body', async () => {
    const bad = table('Date Updated,Lift,Weight', '12/29/2025,Bench P.,heavy');
    const err = await dryRunImport(await repositories(), writeInput({ table: bad })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImportFileRejectedError);
    expect((err as ImportFileRejectedError).body).toEqual({ message: expect.stringMatching(/^Could not parse file: /) });
  });

  it('rejects a file with an invalid row with the rows’ errors as the whole body', async () => {
    const bad = table(LIFT_HEADER, '5-3-1,1,1,2026-01-01,Zorblax Press,1,180,5,');
    const err = await dryRunImport(
      await repositories(),
      writeInput({ destination: 'lift-records', table: bad }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImportFileRejectedError);
    const { body } = err as ImportFileRejectedError;
    expect(body.message).toBe('Validation failed');
    expect(body.errors?.[0]?.row).toBe(1);
    expect(Object.keys(body).sort()).toEqual(['errorCodes', 'errorTotal', 'errors', 'message']);
  });

  // #928: a 5,000-row file can have an error on every row.
  it('sends the first errors, how many there were and the codes of all of them', async () => {
    const rows = Array.from({ length: IMPORT_LIST_LIMIT + 3 }, (_, i) => `5-3-1,1,1,2026-01-01,Zorblax Press,${i + 1},180,5,`);
    const bad = table(LIFT_HEADER, ...rows, '5-3-1,1,1,2026-01-01,Bench P.,1,heavy,5,');
    const err = await dryRunImport(
      await repositories(),
      writeInput({ destination: 'lift-records', table: bad }),
    ).catch((e: unknown) => e);
    const { body } = err as ImportFileRejectedError;
    expect(body.errors).toHaveLength(IMPORT_LIST_LIMIT);
    expect(body.errorTotal).toBe(IMPORT_LIST_LIMIT + 4);
    // The weight error is on the last row, past the errors sent.
    expect(body.errors?.map((e) => e.code)).not.toContain('weight-invalid');
    expect(body.errorCodes).toEqual(expect.arrayContaining(['unrecognized-lift', 'weight-invalid']));
  });

  it('numbers an error by the file’s row after an excluded row', async () => {
    const bad = table(
      LIFT_HEADER,
      '5-3-1,1,1,2026-01-01,Zorblax Press,1,180,5,',
      '5-3-1,1,1,2026-01-01,Zorblax Press,2,180,5,',
    );
    const err = await dryRunImport(
      await repositories(),
      writeInput({ destination: 'lift-records', table: bad, excludeKeys: new Set(['__row_1']) }),
    ).catch((e: unknown) => e);
    expect((err as ImportFileRejectedError).body.errors?.[0]?.row).toBe(2);
  });
});

describe('commitImport and undoImport', () => {
  it('writes the rows, saves a batch, and undoes them', async () => {
    const repos = await repositories();
    const committed = await commitImport(repos, { ...writeInput(), userId: USER.id, rememberLifts: {} });
    expect(committed).toMatchObject({ destination: 'training-maxes', created: 1 });
    expect(await repos.trainingMax.getTrainingMaxes(PROGRAM)).toHaveLength(1);
    expect(await listTrainingMaxImportBatches(repos, PROGRAM)).toEqual([
      expect.objectContaining({ id: committed.batchId, program: PROGRAM }),
    ]);

    const undone = await undoImport(repos, { program: PROGRAM, batchId: batchOf(committed), userId: USER.id, today: undefined });
    expect(undone).toEqual({ batchId: committed.batchId, restored: 1, removed: 1, skipped: 0, flagged: [] });
    expect(await repos.trainingMax.getTrainingMaxes(PROGRAM)).toEqual([]);
    expect(await listTrainingMaxImportBatches(repos, PROGRAM)).toEqual([]);
  });

  // #928: a re-upload of a file already imported skips every row.
  it('sends the first skipped rows of a lift-records commit with how many there were', async () => {
    const repos = await repositories();
    const rows = Array.from({ length: IMPORT_LIST_LIMIT + 5 }, (_, i) => `5-3-1,1,1,2026-01-01,Bench P.,${i + 1},180,5,`);
    const input = { ...writeInput({ destination: 'lift-records', table: table(LIFT_HEADER, ...rows) }), userId: USER.id, rememberLifts: {} };
    await commitImport(repos, input);

    const again = await commitImport(repos, input);
    expect(again.skipped).toBe(IMPORT_LIST_LIMIT + 5);
    expect(again.skippedDetail).toHaveLength(IMPORT_LIST_LIMIT);
    expect(again.skippedDetailTotal).toBe(IMPORT_LIST_LIMIT + 5);
  });

  it('undoes a lift-records import and lists it until then', async () => {
    const repos = await repositories();
    const committed = await commitImport(repos, {
      ...writeInput({ destination: 'lift-records', table: LIFT_FILE }),
      userId: USER.id,
      rememberLifts: {},
    });
    expect(committed.created).toBe(2);
    expect(await listLiftRecordImportBatches(repos, PROGRAM)).toEqual([
      expect.objectContaining({ id: committed.batchId, program: PROGRAM }),
    ]);

    const undone = await undoImport(repos, { program: PROGRAM, batchId: batchOf(committed), userId: USER.id, today: undefined });
    // Both sets were created by the import, so the undo removed them (#3460).
    expect(undone).toMatchObject({ restored: 2, removed: 2, skipped: 0 });
    expect(await listLiftRecordImportBatches(repos, PROGRAM)).toEqual([]);
  });

  it('refuses to undo a batch of another program as not found', async () => {
    const repos = await repositories();
    const committed = await commitImport(repos, { ...writeInput(), userId: USER.id, rememberLifts: {} });
    const undoing = undoImport(repos, { program: 'other-program', batchId: batchOf(committed), userId: USER.id, today: undefined });
    await expectRejection(undoing, RecordNotFoundError, `Import batch ${committed.batchId} not found`);
    // Clients read this code as "already gone" (#3460).
    await expect(undoing).rejects.toMatchObject({ code: 'import-batch-not-found' });
  });

  it('undoes a strength-goals import', async () => {
    const repos = await repositories();
    const goals = table(
      'Weight,175,,,',
      'Start Date,10/24/2022,,,',
      "Today's Date,6/9/2026,,,",
      'Lift,Current TM,Intermediate,Advanced,Elite',
      'Squat,250,280,350,420',
    );
    const committed = await commitImport(repos, {
      ...writeInput({ destination: 'strength-goals', table: goals }),
      userId: USER.id,
      rememberLifts: {},
    });
    expect(committed.created).toBe(1);
    expect(await repos.strengthGoal.getGoals(PROGRAM)).toHaveLength(1);

    await undoImport(repos, { program: PROGRAM, batchId: batchOf(committed), userId: USER.id, today: undefined });
    expect(await repos.strengthGoal.getGoals(PROGRAM)).toEqual([]);
  });

  it('saves the spellings Review asked it to remember', async () => {
    const repos = await repositories();
    await commitImport(repos, {
      ...writeInput({ destination: 'lift-records', table: LIFT_FILE }),
      userId: USER.id,
      rememberLifts: { 'Bnch Prss': 'Bench Press' },
    });
    expect(await repos.liftAlias.list()).toEqual([expect.objectContaining({ name: 'Bnch Prss' })]);
  });
});

describe('importBreakdown, through dryRunImport and commitImport', () => {
  const DAY_MS = 86_400_000;
  const START = Math.floor(Date.now() / DAY_MS) * DAY_MS - 200 * DAY_MS;
  const day = (n: number) => new Date(START + n * DAY_MS).toISOString().slice(0, 10);
  // Bench Press on days 0 and 2 for RPT, Squat on days 10 and 12 for 5/3/1: no number columns.
  const FILE = table(
    'Date,Lift,Set #,Weight,Reps,Notes',
    `${day(0)},Bench Press,1,100,5,`,
    `${day(2)},Bench Press,1,100,5,`,
    `${day(10)},Squat,1,100,5,`,
    `${day(12)},Squat,1,100,5,`,
  );
  const stretch = (program: string, dates: string[]) => ({ program, dates, status: 'completed' as const, statusChosen: false });
  const BREAKDOWN: ImportBreakdown = {
    stretches: [stretch('rpt', [day(0), day(2)]), stretch('5-3-1', [day(10), day(12)])],
    excludedDates: [],
    nonCycleDates: [],
  };
  const input = (breakdown: ImportBreakdown = BREAKDOWN): ImportWriteInput =>
    writeInput({ program: 'rpt', destination: 'lift-records', table: FILE, assignEnabled: true, breakdown, today: TODAY });

  it('counts a dry run without writing anything', async () => {
    const repos = await repositories();
    const result = await dryRunImport(repos, input());
    expect(result.created).toBe(4);
    expect(result.assigned).toMatchObject({ macrocycles: 2 });
    expect(await repos.macrocycle.list('rpt')).toEqual([]);
    expect(await repos.macrocycle.list('5-3-1')).toEqual([]);
    expect(await repos.importBatch.listSummaries('rpt', 'lift-records')).toEqual([]);
  });

  it('commits one macrocycle per stretch as one import, undone only through its Source batch', async () => {
    const repos = await repositories();
    const committed = await commitImport(repos, { ...input(), userId: USER.id, rememberLifts: {} });
    expect(committed.created).toBe(4);
    expect(await repos.macrocycle.list('rpt')).toHaveLength(1);
    expect(await repos.macrocycle.list('5-3-1')).toHaveLength(1);

    const [part] = await repos.importBatch.listSummaries('5-3-1', 'lift-records');
    if (!part) throw new Error('The commit saved no 5/3/1 batch');
    expect(part.id).not.toBe(committed.batchId);
    await expectRejection(
      undoImport(repos, { program: '5-3-1', batchId: part.id, userId: USER.id, today: undefined }),
      InvalidRequestError,
      `Import batch ${part.id} is part of import ${committed.batchId}. Undo that one.`,
    );

    await undoImport(repos, { program: 'rpt', batchId: batchOf(committed), userId: USER.id, today: undefined });
    expect(await repos.macrocycle.list('rpt')).toEqual([]);
    expect(await repos.macrocycle.list('5-3-1')).toEqual([]);
  });

  it('refuses a breakdown that leaves a session out, writing nothing', async () => {
    const repos = await repositories();
    const partial: ImportBreakdown = { ...BREAKDOWN, stretches: [stretch('rpt', [day(0), day(2)])] };
    const err = await commitImport(repos, { ...input(partial), userId: USER.id, rememberLifts: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BreakdownMismatchError);
    expect(err).toMatchObject({ reason: 'sessions-left-out' });
    expect(await repos.macrocycle.list('rpt')).toEqual([]);
  });
});

describe('assignImport', () => {
  it('groups the file into suggested macrocycles and writes nothing', async () => {
    const repos = await repositories();
    const result = await assignImport(repos, {
      program: PROGRAM,
      table: LIFT_FILE,
      choices: { excludeKeys: new Set(), liftOverrides: {}, splitDest: false, today: TODAY },
      suggestionsProvider: null,
    });
    expect(result.undatedRows).toBe(0);
    expect(result.suggestions).toBeNull();
    expect(result.stretches.length + result.lone.length + result.nonCycle.length + result.unnumbered.length).toBeGreaterThan(0);
    expect(await repos.macrocycle.list(PROGRAM)).toEqual([]);
    expect(await repos.importBatch.listSummaries(PROGRAM, 'lift-records')).toEqual([]);
  });
});

// #928: the commit and the Assign step refuse a file with bad rows through the same capped body.
describe('a refused commit or Assign step (#928)', () => {
  const rows = Array.from({ length: IMPORT_LIST_LIMIT + 3 }, (_, i) => `5-3-1,1,1,2026-01-01,Zorblax Press,${i + 1},180,5,`);
  const bad = table(LIFT_HEADER, ...rows, '5-3-1,1,1,2026-01-01,Bench P.,1,heavy,5,');
  const expectCapped = (err: unknown) => {
    expect(err).toBeInstanceOf(ImportFileRejectedError);
    const { body } = err as ImportFileRejectedError;
    expect(body.errors).toHaveLength(IMPORT_LIST_LIMIT);
    expect(body.errorTotal).toBe(IMPORT_LIST_LIMIT + 4);
    expect(body.errorCodes).toEqual(expect.arrayContaining(['unrecognized-lift', 'weight-invalid']));
  };

  it('commit sends the first errors, how many there were and their codes, and writes nothing', async () => {
    const repos = await repositories();
    const input = { ...writeInput({ destination: 'lift-records', table: bad }), userId: USER.id, rememberLifts: {} };
    expectCapped(await commitImport(repos, input).catch((e: unknown) => e));
    expect(await repos.importBatch.listSummaries(PROGRAM, 'lift-records')).toEqual([]);
  });

  it('Assign sends the first errors, how many there were and their codes', async () => {
    const err = await assignImport(await repositories(), {
      program: PROGRAM,
      table: bad,
      choices: { excludeKeys: new Set(), liftOverrides: {}, splitDest: false, today: TODAY },
      suggestionsProvider: null,
    }).catch((e: unknown) => e);
    expectCapped(err);
  });
});

describe('readGoogleSheetWorkbook', () => {
  const URL = 'https://docs.google.com/spreadsheets/d/abcdefghijklmnopqrstuvwxyz0123456789ABCD/edit';

  it('refuses a link that isn’t a Google Sheet', async () => {
    const download = jest.fn();
    await expect(readGoogleSheetWorkbook('https://example.com/sheet', download)).rejects.toBeInstanceOf(InvalidRequestError);
    expect(download).not.toHaveBeenCalled();
  });

  it.each([
    ['not-shared', 'not-shared'],
    ['not-found', 'not-found'],
    ['too-large', 'too-large'],
    ['timeout', 'unavailable'],
    ['upstream', 'unavailable'],
  ] as const)('reports a %s download as %s', async (code, kind) => {
    const download = () => Promise.reject(new GoogleSheetFetchError(code, `failed: ${code}`));
    const err = await readGoogleSheetWorkbook(URL, download).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleSheetWorkbookError);
    expect(err).toMatchObject({ kind, message: `failed: ${code}` });
  });

  it('reports bytes that aren’t a workbook as unavailable', async () => {
    const err = await readGoogleSheetWorkbook(URL, () => Promise.resolve(Buffer.from('not a zip'))).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'unavailable', message: 'Google Sheets returned a workbook that could not be read.' });
  });

  it('offers a tab the classifier missed as the one kind its alternatives leave out', () => {
    const others = (['lift-records', 'training-maxes', 'program-spec'] as const).map((type) => ({
      type,
      confidence: 0.4,
      closeCall: false,
    }));
    const missed: ImportClassification = { type: null, confidence: 0.6, bucket: 'medium', reasons: [], alternatives: others };
    expect(suggestedKindFor(missed)).toBe('strength-goals');
    expect(suggestedKindFor({ ...missed, bucket: 'low' })).toBeNull();
    expect(suggestedKindFor({ ...missed, alternatives: [], type: 'training-maxes' })).toBe('training-maxes');
  });
});

describe('toHttpException', () => {
  it('sends a rejected file’s body as it is, with no status fields added', () => {
    const exception = toHttpException(new ImportFileRejectedError({ message: 'Could not parse file: x' }));
    expect(exception.getStatus()).toBe(400);
    expect(exception.getResponse()).toEqual({ message: 'Could not parse file: x' });
  });

  it.each([
    ['not-shared', 422],
    ['not-found', 404],
    ['too-large', 413],
    ['unavailable', 502],
  ] as const)('sends a %s workbook as a %i', (kind, status) => {
    const exception = toHttpException(new GoogleSheetWorkbookError(kind, 'why'));
    expect(exception.getStatus()).toBe(status);
    expect(exception.getResponse()).toMatchObject({ statusCode: status, message: 'why' });
  });
});
