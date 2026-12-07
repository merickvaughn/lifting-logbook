import {
  BadGatewayException,
  BadRequestException,
  Body,
  Get,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  GoogleSheetTab,
  GoogleSheetWorkbookResponse,
  IMPORT_ERROR_FIELD_LIFT,
  ImportAssignResponse,
  ImportClassification,
  ImportCommitResponse,
  ImportDryRunResponse,
  ImportBatchSummary,
  ImportBreakdown,
  ImportError,
  ImportKind,
  ImportOverwriteCountsResponse,
  ImportOverwriteRangeCountsResponse,
  ImportPreview,
  ImportPreviewResponse,
  ImportSuggestionsResponse,
  ImportUndoResponse,
  ImportWriteResult,
  NON_CYCLE_PROGRAM,
  TrainingMaxImportBatchSummary,
} from '@lifting-logbook/types';
import {
  BUILT_IN_KNOWN_PROGRAMS,
  KnownProgram,
  buildSkippedDetail,
  liftRecordLabel,
  LiftRecord,
  LiftingProgramSpec,
  TrainingMax,
  StrengthGoalEntry,
  classifyImport,
  fuzzyColumnMapper,
  parseGoogleSheetUrl,
  applyColumnOverrides,
  splitLiftRecordsByDestination,
  validateLiftImportSoft,
  validateLiftImport,
  validateTrainingMaxImport,
  validateStrengthGoalImport,
  buildLiftRecordsPreviewSoft,
  buildTrainingMaxPreview,
  buildTrainingMaxPreImage,
  type PreImageEntry,
  type StrengthGoalSpellingCollision,
  type TrainingMaxSpellingCollision,
  liftRecordNaturalKey,
  programSpecNaturalKey,
  singletonGroups,
  complexImportKey,
  type ComplexImportRow,
  type CustomLiftImportRow,
  withImportProgram,
  parseLiftRecords,
  segmentLiftHistory,
  fileMacrocycleKeys,
  toLiftHistoryRecord,
  isLiftRecordExport,
} from '@lifting-logbook/core';
import { stringifyCsv } from '@lifting-logbook/core/csv';
import type { LiftImportOptions, SpreadsheetCell } from '@lifting-logbook/core';
import { FastifyRequest } from 'fastify';
import { randomUUID } from 'crypto';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { RepositoryBundle, IRepositoryFactory } from '../ports/factory';
import { keepSetModifications } from '../lifts/lift-modification.util';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { BatchMacrocycles, preImageKeyNumber } from '../ports/IImportBatchRepository';
import { MacrocycleRow } from '../ports/IMacrocycleRepository';
import { StoredSnapshot } from '../ports/IDataSnapshotRepository';
import { RequestConflictError, RequestError, RequestUnavailableError } from '../ports/errors';
import { requestErrorStatus } from '../common/filters/request-error.filter';
import { RlsTxTimeout, SkipRlsTransaction } from '../adapters/prisma/rls-context';
import { IMPORT_REPLACE_TX_TIMEOUT_MS } from '../adapters/prisma/prisma-tx.util';
import { ImportSuggestionsService } from '../import-suggestions/import-suggestions.service';
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  parseJsonField,
  parseStringRecordField,
  parseUploadedCsv,
  readImportForm,
} from './import-file.util';
import { complexIdsInUse, complexUndoBlocker } from './complex-import';
import { customLiftIdsInUse, customLiftImportKey, customLiftUndoBlocker } from './custom-lift-import';
import { IMPORT_HANDLERS, liftsOf } from './import-handlers';
import {
  assignImportDate,
  assignLifts,
  assignProgramOptions,
  assignResponse,
  importAssignEnabled,
  planSplitMaxes,
  splitMaxCounts,
} from './import-assign';
import { placeSuggestedStretches, recomputeMacrocycles, releaseStatusChoices } from './import-stored';
import {
  ContinuePlan,
  ContinueRefusedError,
  ContinueRun,
  ContinuedUndoRefusedError,
  applyContinue,
  continueOffer,
  continuedRunToUndo,
  liveMacrocycle,
  planContinue,
  recreateRemovedLive,
  releaseContinuedRun,
  removableId,
  removeLive,
  restoreAroundContinuedRun,
} from './import-continue';
import {
  BreakdownBatch,
  BreakdownMismatchError,
  PlacedBreakdown,
  parseBreakdown,
  placeBreakdown,
  planBreakdown,
  programCovering,
  writeBreakdown,
} from './import-breakdown';
import {
  lockForAssignedImport,
  lockForImport,
  removeEmptyLegacyRows,
  splitLegacyRowKeys,
  splitNonCycleKeys,
} from './macrocycle-history.util';
import { renumberProgram } from './macrocycle-renumbering';
import {
  OverwriteUndoRefusedError,
  overwriteCounts,
  rangeOverwriteCounts,
  overwriteToUndo,
  parseOverwriteRange,
  replaceStoredHistory,
  restoreOverwrite,
} from './import-overwrite';
import { describeFailure } from '../observability/describe-failure';
import { storedGroupErrors } from '../custom-programs/custom-program-rows';
import { liftNamesFor, liftNamesOf, effectiveSlotMapFor, progressionSettingsFor } from './effective-slot-map.util';
import { liftAliasesToSave, parseRememberLifts } from '../lifts/lift-alias.util';
import {
  LiftNameContext,
  isLiftNameKind,
  liftNameContext,
  liftOf,
  mappedGoalClashes,
  parseLiftNames,
  unknownLiftErrors,
  unknownLiftsOf,
  withAliasedProgramLifts,
  withLiftNames,
} from './unknown-lifts';
import { GoogleSheetImportDto } from './google-sheet-import.dto';
import {
  GoogleSheetFetchError,
  downloadGoogleSheetXlsx,
} from '../adapters/google-sheets/google-sheet-export.client';
import {
  MAX_TABLE_COLUMNS,
  WorkbookTable,
  XlsxReadError,
  xlsxToTables,
} from '../adapters/google-sheets/xlsx-to-tables';

/**
 * Unified Smart Import endpoint (#477, #615).
 *
 * `mode=preview` classifies the file and returns a per-kind before→after preview
 * without writing. `mode=commit` re-parses the uploaded file server-side and writes
 * idempotently. `mode=dry-run` takes the commit's inputs and reports the counts that
 * commit would return, also without writing (#1123). Phase 3 adds column overrides,
 * row exclusion, lift remapping for ambiguous rows, 1RM split routing, and undo.
 */
@Controller('programs/:program')
export class ImportController {
  private readonly logger = new Logger(ImportController.name);

  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
    private readonly suggestions: ImportSuggestionsService,
  ) {}

  @Post('import')
  @HttpCode(HttpStatus.OK)
  @RlsTxTimeout(IMPORT_REPLACE_TX_TIMEOUT_MS)
  async import(
    @Param('program') program: string,
    @Req() req: FastifyRequest,
    @CurrentUser() user: AuthUser,
    @Query('mode') mode = 'preview',
    @Query('destination') destinationParam?: string,
    @Query('overrides') overridesParam?: string,
    @Query('excludeKeys') legacyExcludeKeys?: string,
    @Query('liftOverrides') legacyLiftOverrides?: string,
    @Query('splitDest') splitDestParam?: string,
  ): Promise<ImportPreviewResponse | ImportCommitResponse | ImportDryRunResponse | ImportAssignResponse> {
    const { csvText, fields } = await readImportForm(req);
    const assignEnabled = importAssignEnabled();
    let table = parseUploadedCsv(csvText);

    const override = destinationParam && (Object.keys(IMPORT_HANDLERS) as ImportKind[]).includes(
      destinationParam as ImportKind,
    ) ? (destinationParam as ImportKind) : null;

    const columnOverrides = parseJsonParam<Record<string, string>>(overridesParam);

    if (mode === 'assign') {
      // With the flag off the Assign step doesn't exist (proposal Rollout step 2).
      if (!assignEnabled) throw new NotFoundException();
      if (override !== 'lift-records') {
        throw new BadRequestException('mode=assign groups lift records: send destination=lift-records');
      }
      if (columnOverrides) table = applyColumnOverrides(table, columnOverrides, override);
      const repos = await this.factory.forUser(user);
      return this.assign(program, table, repos, user.id, {
        excludeKeys: parseExcludeKeys(fields.get('excludeKeys')),
        liftOverrides: parseLiftOverrides(fields.get('liftOverrides')),
        splitDest: splitDestParam === '1',
        today: fields.get('today'),
      });
    }

    if (mode === 'commit' || mode === 'dry-run') {
      if (!override) {
        throw new BadRequestException('A valid `destination` is required to commit');
      }
      // These moved to the request body (#1121). A tab opened before that still sends
      // them in the URL, and ignoring its exclusions would commit the excluded rows.
      if (legacyExcludeKeys !== undefined || legacyLiftOverrides !== undefined) {
        throw new BadRequestException({
          message: 'Stale client',
          errors: [
            {
              row: 0,
              code: 'unexpected-error',
              message: 'This page is out of date. Reload it and try the import again.',
            },
          ],
        });
      }
      if (columnOverrides) {
        table = applyColumnOverrides(table, columnOverrides, override);
      }
      const excludeKeys = parseExcludeKeys(fields.get('excludeKeys'));
      const liftOverrides = parseLiftOverrides(fields.get('liftOverrides'));
      // With the Assign step on, an export isn't split: its sets are sets, whatever their notes
      // say (decision 22), as `mode=assign` and the preview already treat it.
      const exported = assignEnabled && override === 'lift-records' && isLiftRecordExport(table[0] ?? []);
      const splitDest = splitDestParam === '1' && !exported;
      const repos = await this.factory.forUser(user);
      // Parsed before anything is written, and saved once the commit succeeds (#1574).
      const remember = mode === 'commit' ? parseRememberLifts(fields.get('rememberLifts')) : {};
      const breakdown = parseBreakdown(fields.get('breakdown'));
      if (breakdown) {
        if (!assignEnabled) throw new BadRequestException('A breakdown needs the Assign step, which is off');
        if (override !== 'lift-records') {
          throw new BadRequestException('A breakdown groups lift records: send destination=lift-records');
        }
        const result = await this.importBreakdown(mode, program, table, repos, user.id, {
          breakdown,
          excludeKeys,
          liftOverrides,
          splitDest,
          exported,
          importDate: assignImportDate(fields.get('today')),
        });
        await this.rememberLifts(repos, remember);
        return result;
      }
      // With the flag on, read blank numbers as the preview does, so the strict validator
      // rejects them rather than storing `Number('')`'s 0 that Review never showed (#1253).
      const rows = await this.resolveCommitRows(override, table, repos, excludeKeys, liftOverrides, splitDest, {
        readBlanks: assignEnabled,
        program,
        reviewLiftNames: parseLiftNames(fields.get('liftNames')),
        // The lifter's day bounds a lift record's date, not the server's (#1427).
        ...(override === 'lift-records' ? { importDate: assignImportDate(fields.get('today')) } : {}),
      });
      if (mode !== 'commit') return this.dryRun(program, override, rows, repos);
      const result = await this.commit(program, override, rows, repos, user.id);
      await this.rememberLifts(repos, remember);
      return result;
    }

    // Preview path
    const classification = classifyImport(table);
    const destination = override ?? classification.type;
    if (!destination) {
      return { classification, destination: null, columnMappings: null, preview: null, errors: [], assignEnabled };
    }

    if (columnOverrides) {
      table = applyColumnOverrides(table, columnOverrides, destination);
    }

    const assign = assignEnabled && destination === 'lift-records';
    const columnMappings = fuzzyColumnMapper(table[0] ?? [], destination, { assign });
    const repos = await this.factory.forUser(user);
    // Only a strength-goal preview applies these (#1169).
    const liftOverrides = parseLiftOverrides(fields.get('liftOverrides'));

    // For lift-records, use soft validation so incomplete/ambiguous rows appear in REVIEW
    if (destination === 'lift-records') {
      return {
        ...(await this.previewLiftRecords(program, classification, destination, table, columnMappings, repos, {
          assign,
          importDate: assignImportDate(fields.get('today')),
        })),
        assignEnabled,
      };
    }

    const { errors, preview } = await this.preview(program, destination, table, repos, liftOverrides);
    return {
      classification,
      destination,
      columnMappings,
      preview: errors.length ? null : preview,
      errors,
      assignEnabled,
    };
  }

  /**
   * The Assign step's optional LLM suggestions (#1174, proposal decisions 11 and 12). It takes the
   * same file and Review choices as `mode=assign`, plus `notes=1` when the lifter opts to send
   * their notes, and asks the configured provider about the rules' grouping. The wizard sends it
   * only after the lifter says yes, and never waits on it for the grouping itself.
   *
   * `@SkipRlsTransaction()`: no connection is held during the upload or the model call (#518,
   * #925). The service reads the file's grouping and counts the request in short transactions of
   * their own, before the call.
   */
  @Post('import/suggestions')
  @HttpCode(HttpStatus.OK)
  @SkipRlsTransaction()
  async suggest(
    @Param('program') program: string,
    @Req() req: FastifyRequest,
    @CurrentUser() user: AuthUser,
    @Query('overrides') overridesParam?: string,
    @Query('splitDest') splitDestParam?: string,
  ): Promise<ImportSuggestionsResponse> {
    // Suggestions are part of the Assign step, which doesn't exist with the flag off.
    if (!importAssignEnabled()) throw new NotFoundException();
    const { csvText, fields } = await readImportForm(req);
    let table = parseUploadedCsv(csvText);
    const columnOverrides = parseJsonParam<Record<string, string>>(overridesParam);
    if (columnOverrides) table = applyColumnOverrides(table, columnOverrides, 'lift-records');
    const choices = {
      excludeKeys: parseExcludeKeys(fields.get('excludeKeys')),
      liftOverrides: parseLiftOverrides(fields.get('liftOverrides')),
      splitDest: splitDestParam === '1',
      today: fields.get('today'),
    };

    // The lifter left the step, so the wizard dropped the request: stop the model too.
    const left = new AbortController();
    const socket = req.raw.socket as NodeJS.EventEmitter | undefined;
    const onClose = () => left.abort();
    socket?.once?.('close', onClose);
    try {
      return await this.suggestions.suggest({
        userId: user.id,
        notes: fields.get('notes') === '1',
        signal: left.signal,
        load: async () => {
          const repos = await this.factory.forUser(user);
          const { segmented, importDate, exported, customPrograms } = await this.segmentForAssign(
            program,
            table,
            repos,
            user.id,
            choices,
          );
          return {
            segmented,
            importDate,
            exported,
            programs: assignProgramOptions(customPrograms),
            liftNames: await liftNamesFor(repos),
          };
        },
      });
    } finally {
      socket?.removeListener?.('close', onClose);
    }
  }

  /**
   * Fetches a link-shared Google Sheets workbook and classifies each tab (#1111).
   *
   * Returns importable tabs as CSV text; the wizard then sends each chosen tab
   * through the regular `POST import` preview/commit flow as a file, so column
   * mapping, review, commit and undo are identical to a CSV upload. Nothing is
   * written here. It sits under `programs/:program` with the rest of Smart Import
   * because the wizard always picks the program first, though it reads no program data.
   *
   * `@SkipRlsTransaction()`: the handler does no DB work, and without it the
   * per-request RLS transaction would hold a pooled connection for the whole
   * Google download and parse, which can outlast the transaction's own timeout.
   */
  @Post('import/google-sheet')
  @HttpCode(HttpStatus.OK)
  @SkipRlsTransaction()
  async fetchGoogleSheet(@Body() body: GoogleSheetImportDto): Promise<GoogleSheetWorkbookResponse> {
    const parsed = parseGoogleSheetUrl(body.url);
    if (!parsed.ok) throw new BadRequestException(parsed.message);

    const started = Date.now();
    let buffer: Buffer;
    try {
      buffer = await downloadGoogleSheetXlsx(parsed.spreadsheetId);
    } catch (err) {
      // downloadGoogleSheetXlsx wraps every failure in GoogleSheetFetchError.
      if (!(err instanceof GoogleSheetFetchError)) throw err;
      this.logger.warn({ code: err.code, durationMs: Date.now() - started }, 'Google Sheet fetch failed (#1111)');
      switch (err.code) {
        case 'not-shared':
          throw new UnprocessableEntityException(err.message);
        case 'not-found':
          throw new NotFoundException(err.message);
        case 'too-large':
          throw new PayloadTooLargeException(err.message);
        default:
          throw new BadGatewayException(err.message);
      }
    }

    const parseStarted = Date.now();
    let tables: WorkbookTable[];
    try {
      // +1 for the header row.
      tables = xlsxToTables(buffer, { maxRows: MAX_IMPORT_ROWS + 1 });
    } catch (err) {
      if (!(err instanceof XlsxReadError)) throw err;
      this.logger.warn({ code: err.code, bytes: buffer.length }, 'Google Sheet workbook could not be read (#1111)');
      if (err.code === 'too-large') throw new PayloadTooLargeException(err.message);
      throw new BadGatewayException('Google Sheets returned a workbook that could not be read.');
    }
    const parseMs = Date.now() - parseStarted;

    const tabs = tables.map(({ name, rows, overflow }): GoogleSheetTab => {
      const classification = classifyImport(rows);
      const suggestedKind = suggestedKindFor(classification);
      const tab = { name, rowCount: rows.length, classification, suggestedKind };
      if (overflow === 'rows') {
        return { ...tab, csv: null, skipReason: `More than ${MAX_IMPORT_ROWS} rows, the per-import limit.` };
      }
      if (overflow === 'columns') {
        return { ...tab, csv: null, skipReason: `Has data past column ${MAX_TABLE_COLUMNS}, too wide to import.` };
      }
      if (rows.length < 2) {
        return { ...tab, csv: null, skipReason: 'Has no data rows.' };
      }
      if (suggestedKind === null) {
        return { ...tab, csv: null, skipReason: 'Not recognized as lift history, training maxes, strength goals or a program.' };
      }
      const csv = stringifyCsv(rows);
      // The tab is later uploaded as a file, which the multipart limit would reject.
      if (Buffer.byteLength(csv) > MAX_IMPORT_FILE_BYTES) {
        return { ...tab, csv: null, skipReason: 'Larger than the 5 MB import file limit.' };
      }
      return { ...tab, csv, skipReason: null };
    });

    // Counts and detected kinds only — tab names and cell contents are user data.
    this.logger.log(
      {
        bytes: buffer.length,
        tabCount: tabs.length,
        importableKinds: tabs.filter((t) => t.csv !== null).map((t) => t.suggestedKind),
        // Importable tabs offered on a best guess rather than an auto-accepted classification.
        bestGuessTabs: tabs.filter((t) => t.csv !== null && t.classification.type === null).length,
        parseMs,
        durationMs: Date.now() - started,
      },
      'Google Sheet workbook fetched (#1111)',
    );
    return { tabs };
  }

  /**
   * The lifter's lift-records imports that touched this program's past macrocycles, newest first,
   * so an import can be undone from the past-macrocycles list once the wizard is gone (#1257). One
   * through the Assign step that wrote to several programs is named by its Source program's batch,
   * which undoes it as a whole.
   *
   * With `destination=training-maxes`, the program's training-maxes imports instead, newest first,
   * so one can be undone once the wizard is gone (#1405).
   */
  @Get('import/batches')
  async listImportBatches(
    @Param('program') program: string,
    @CurrentUser() user: AuthUser,
    @Query('destination') destination = 'lift-records',
  ): Promise<ImportBatchSummary[] | TrainingMaxImportBatchSummary[]> {
    if (destination !== 'lift-records' && destination !== 'training-maxes') {
      throw new BadRequestException('destination must be lift-records or training-maxes');
    }
    const repos = await this.factory.forUser(user);
    if (destination === 'training-maxes') {
      const batches = await repos.importBatch.listSummaries(program, 'training-maxes');
      return batches.map((b) => ({ id: b.id, program: b.program, createdAt: b.createdAt.toISOString() }));
    }
    const [batches, rows] = await Promise.all([
      repos.importBatch.listSummaries(program, 'lift-records'),
      repos.macrocycle.list(program),
    ]);
    return batches.flatMap((batch) => {
      const nums = touchedMacrocycleNums(batch.createdNums, batch.macrocycles, rows);
      // The rows undo can remove or read again: a `live` macrocycle keeps what it holds.
      // A run the import continued as current (#1180) goes with it, though it's `live`.
      const continuedId = batch.macrocycles?.continued?.id;
      const macrocycleIds = rows
        .filter((m) => ((m.origin === 'imported' || m.origin === 'legacy') && nums.has(m.macrocycleNum)) || m.id === continuedId)
        .map((m) => m.id);
      // An overwrite stays listed, since undoing it restores what it replaced (#1182).
      if (macrocycleIds.length === 0 && !batch.macrocycles?.overwrite) return [];
      // A Source batch that's gone leaves its part to be undone on its own, as undo does.
      const source = batch.source ?? batch;
      return [{ id: source.id, program: source.program, createdAt: source.createdAt.toISOString(), macrocycleIds }];
    });
  }

  /**
   * What replacing stored history would remove (#1182, decision 16): in all and all imported
   * history, or, when `from` and `to` are given, in that date range alone. Assign reads these when
   * the lifter picks Replace and as they edit the range, so loading the grouping reads no history
   * for a lifter adding to it, and editing a range loses no edits. Nothing is written.
   */
  @Get('import/overwrite-counts')
  async importOverwriteCounts(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<ImportOverwriteCountsResponse | ImportOverwriteRangeCountsResponse> {
    // With the flag off the Assign step, and so Replace, doesn't exist.
    if (!importAssignEnabled()) throw new NotFoundException();
    const repos = await this.factory.forUser(user);
    if (from === undefined && to === undefined) return overwriteCounts(repos);
    return rangeOverwriteCounts(repos, parseOverwriteRange(from, to));
  }

  @Post('import/:batchId/undo')
  @HttpCode(HttpStatus.OK)
  @RlsTxTimeout(IMPORT_REPLACE_TX_TIMEOUT_MS)
  async undoImport(
    @Param('program') program: string,
    @Param('batchId') batchId: string,
    @CurrentUser() user: AuthUser,
    // The lifter's day, as the commit takes it, for the statuses undo reads again (#1255).
    @Query('today') today?: string,
  ): Promise<ImportUndoResponse> {
    const started = Date.now();
    const repos = await this.factory.forUser(user);
    const batch = await repos.importBatch.findById(batchId, user.id);
    if (!batch || batch.program !== program) {
      throw new NotFoundException(`Import batch ${batchId} not found`);
    }
    // A grouped batch is undone with its Source batch. One whose Source batch is gone (undone by
    // an API from before #1254, which knew no groups) is undone on its own.
    if (batch.groupId && (await repos.importBatch.findById(batch.groupId, user.id))) {
      throw new BadRequestException(`Import batch ${batchId} is part of import ${batch.groupId}. Undo that one.`);
    }

    let restored = 0;
    let skipped = 0;
    const flagged: Array<{ key: string; reason: string }> = [];
    let specRowsDeleted = false;

    const undoTrainingMaxes = async (entries: Array<[string, PreImageEntry]>, maxesProgram = program) => {
      if (entries.length === 0) return;
      // One read for every entry, rather than one per key.
      const allMaxes = await repos.trainingMax.getTrainingMaxes(maxesProgram);
      for (const [lift, entry] of entries) {
        const reason = await this.undoTrainingMax(repos, maxesProgram, allMaxes, lift, entry);
        if (reason === null) {
          restored++;
        } else {
          skipped++;
          flagged.push({ key: lift, reason });
        }
      }
    };

    // Hoist destination-specific reads before the loop to avoid N+1 per-key round-trips
    const allGoals = batch.destination === 'strength-goals'
      ? await repos.strengthGoal.getGoals(program)
      : [];
    const allComplexes = batch.destination === 'complexes' ? await repos.barbellComplex.list() : [];
    const allCustomLifts = batch.destination === 'custom-lifts' ? await repos.customLift.list() : [];
    // Which of the lifts or complexes it created the account's data now names, read once (#1531, #1547).
    const createdInUse =
      batch.destination === 'custom-lifts'
        ? customLiftIdsInUse(await repos.userDataExport.readAll(), Object.keys(batch.preImage))
        : batch.destination === 'complexes'
          ? complexIdsInUse(await repos.userDataExport.readAll(), Object.keys(batch.preImage))
          : new Set<string>();

    if (batch.destination === 'lift-records') {
      const asOf = assignImportDate(today);
      // The undo removes macrocycle rows, so it holds the lock exclusively, as the import did. An
      // overwrite's undo restores its backup too, so it also takes the import lock, as a restore
      // does (#1182).
      if (batch.macrocycles?.overwrite) await lockForAssignedImport(repos);
      else await lockForImport(repos, 'undo');
      // Read again under the lock: an undo of the same import that held it first has deleted the
      // batch, and its keys predate that undo's renumbering (#1257).
      const current = await repos.importBatch.findById(batchId, user.id);
      if (!current) throw new NotFoundException(`Import batch ${batchId} not found`);
      // What an overwrite replaced comes back once its rows are gone, so undo is refused, before
      // anything changes, when that can't happen (#1182).
      const overwriteOf = current.macrocycles?.overwrite;
      let replaced: StoredSnapshot | null = null;
      if (overwriteOf) {
        try {
          replaced = await overwriteToUndo(repos, current, overwriteOf.snapshotId, new Date());
        } catch (err) {
          if (err instanceof OverwriteUndoRefusedError) {
            this.logger.warn({ reason: err.reason }, 'Import undo refused: overwrite (#1182)');
          }
          throw err;
        }
      }
      const notFound = (missing: number) => {
        if (missing <= 0) return;
        skipped += missing;
        flagged.push({ key: '*', reason: `${missing} row(s) not found (already deleted?)` });
      };
      const deleteCreated = async (from: string, keys: string[]) => {
        if (keys.length === 0) return;
        const deleted = await repos.liftRecord.deleteLiftRecordsByNaturalKeys(from, keys);
        restored += deleted;
        notFound(keys.length - deleted);
      };
      // An import through the Assign step saved one batch per program it wrote to, grouped under
      // this one (#1254). Each one's keys are read under its own program.
      const parts = [current, ...(await repos.importBatch.listGroup(current.id))];
      // A run the import continued as current (#1180) is checked before anything changes: undo is
      // refused once another macrocycle is current or the run is gone.
      const continuedRuns = new Map<string, MacrocycleRow>();
      for (const part of parts) {
        const continued = part.macrocycles?.continued;
        if (!continued) continue;
        try {
          continuedRuns.set(part.id, await continuedRunToUndo(repos, part.id, part.program, continued));
        } catch (err) {
          if (err instanceof ContinuedUndoRefusedError) {
            this.logger.warn({ parts: parts.length, reason: err.reason }, 'Import undo refused: continued run (#1180)');
          }
          throw err;
        }
      }
      let movedToNonCycle = 0;
      // Every part's rows go, and its emptied macrocycles with them, before any macrocycle left is
      // read again: what follows a macrocycle can be one another part is about to remove (#1255).
      const touched: Array<{ program: string; nums: number[]; ids: string[] }> = [];
      for (const part of parts) {
        // A 1RM split's training maxes share this batch, keyed by lift id (#1148). Every set and
        // `legacy` row key starts with a macrocycle number, and a lift id (a kebab-case name or a
        // custom lift's UUID) never does.
        // A non-cycle set's key, `non-cycle:<natural key>`, holds no number either, so it's
        // split off first: it's neither a training max nor a set of `program` (#1184).
        const { nonCycleKeys, otherKeys } = splitNonCycleKeys(Object.keys(part.preImage));
        const kept = new Set(otherKeys);
        const entries = Object.entries(part.preImage).filter(([k]) => kept.has(k));
        await undoTrainingMaxes(
          entries.filter(([k]) => preImageKeyNumber(k) === null),
          part.program,
        );
        // Collect all created keys and delete in a single query to avoid N+1 round-trips
        const created = entries
          .filter(([k, entry]) => preImageKeyNumber(k) !== null && entry.kind === 'created')
          .map(([k]) => k);
        let { setKeys: createdKeys } = splitLegacyRowKeys(created);
        // Read by number before anything is renumbered.
        const rows = await repos.macrocycle.list(part.program);
        const nums = touchedMacrocycleNums(created.flatMap((k) => preImageKeyNumber(k) ?? []), part.macrocycles, rows);
        // Only `imported` macrocycles are read again: a `live` or `legacy` row keeps what it holds.
        const ids = new Set(rows.filter((m) => m.origin === 'imported' && nums.has(m.macrocycleNum)).map((m) => m.id));
        // The statuses the batch chose are released before anything is read again.
        await releaseStatusChoices(repos, part, part.macrocycles?.chosen ?? [], new Map(rows.map((m) => [m.id, m])));
        const continuedRun = continuedRuns.get(part.id);
        if (continuedRun) {
          const released = await releaseContinuedRun(repos, part.program, continuedRun, createdKeys);
          createdKeys = released.keysLeft;
          restored += released.removed;
          notFound(released.missing);
          movedToNonCycle += released.moved;
        }
        await deleteCreated(part.program, createdKeys);
        // The non-cycle macrocycle's row stays, as it does when its workouts are deleted.
        await deleteCreated(NON_CYCLE_PROGRAM, nonCycleKeys);
        // The batch goes first, so the renumbering below doesn't rewrite the keys of a batch about
        // to be deleted.
        await repos.importBatch.deleteById(part.id, user.id);
        touched.push({ program: part.program, nums: [...nums], ids: [...ids] });
      }
      // A `legacy` or `imported` macrocycle left with no sets goes (ADR-042): one the import
      // created, or one its sets joined.
      let removed = 0;
      for (const { program: p, nums } of touched) removed += await removeEmptyLegacyRows(repos, p, nums);
      // The `imported` macrocycles left are recomputed from the sets on them, which a later import
      // may have added to, rather than restored (#1255, decision 14).
      const ids = touched.flatMap((t) => t.ids);
      // Read once, and only when something needs it.
      let knownProgramsRead: Promise<KnownProgram[]> | undefined;
      const knownPrograms = () => {
        knownProgramsRead ??= repos.customProgram.listKnownPrograms().then((custom) => [...BUILT_IN_KNOWN_PROGRAMS, ...custom]);
        return knownProgramsRead;
      };
      const recomputed = ids.length > 0 ? await recomputeMacrocycles(repos, ids, await knownPrograms(), asOf) : 0;
      // An empty live macrocycle a continue removed comes back first, so it's numbered by date (#1354).
      for (const part of parts) {
        const removedLive = part.macrocycles?.continued?.removed;
        if (removedLive && continuedRuns.has(part.id)) await recreateRemovedLive(repos, part.program, removedLive);
      }
      // And the numbers close up.
      for (const { program: p } of touched) await renumberProgram(repos, p);
      // Then what continuing changed around the run is put back, the ended macrocycle read by id.
      for (const part of parts) {
        const continued = part.macrocycles?.continued;
        if (continued && continuedRuns.has(part.id)) {
          flagged.push(...(await restoreAroundContinuedRun(repos, part.program, continued)));
        }
      }
      // Last, what the import replaced, onto what its undo left (#1182).
      const putBack = replaced ? await restoreOverwrite(repos, replaced, { programs: await knownPrograms(), asOf }) : null;
      if (putBack) restored += putBack.liftRecords;
      // Counts only: dates and statuses are the lifter's data.
      this.logger.log(
        {
          parts: parts.length,
          macrocyclesRecomputed: recomputed,
          macrocyclesRemoved: removed,
          continuedRunsUndone: continuedRuns.size,
          movedToNonCycle,
          ...(putBack && replaced ? { overwriteRestored: putBack, snapshot: replaced.id } : {}),
          durationMs: Date.now() - started,
        },
        'Import undo recomputed its macrocycles (#1255)',
      );
    } else if (batch.destination === 'training-maxes') {
      await undoTrainingMaxes(Object.entries(batch.preImage));
      await repos.importBatch.deleteById(batchId, user.id);
    } else {
      for (const [key, entry] of Object.entries(batch.preImage)) {
        if (batch.destination === 'strength-goals') {
          const lift = key;
          const current = allGoals.find((g) => g.lift === lift);
          const wrote = entry.wrote as Record<string, unknown>;

          if (!current) {
            skipped++;
            flagged.push({ key, reason: 'strength goal no longer exists' });
            continue;
          }
          if (
            current.goalType !== wrote['goalType'] ||
            current.target !== wrote['target'] ||
            current.unit !== wrote['unit'] ||
            current.ratio !== wrote['ratio']
          ) {
            skipped++;
            flagged.push({ key, reason: 'goal modified after import' });
            continue;
          }

          if (entry.kind === 'created') {
            await repos.strengthGoal.deleteGoal(program, lift);
            restored++;
          } else if (entry.kind === 'updated') {
            const before = entry.before as Record<string, unknown>;
            const goalTarget = before['target'];
            const goalRatio = before['ratio'];
            await repos.strengthGoal.upsertGoal(program, {
              lift,
              goalType: before['goalType'] as 'absolute' | 'relative',
              ...(goalTarget !== undefined ? { target: goalTarget as number } : {}),
              unit: before['unit'] as 'lbs' | 'kg',
              ...(goalRatio !== undefined ? { ratio: goalRatio as number } : {}),
              updatedAt: new Date(),
            });
            restored++;
          }
        } else if (batch.destination === 'program-spec') {
          if (entry.kind === 'created') {
            await repos.liftingProgramSpec.deleteSpecRows(program, [key]);
            restored++;
            specRowsDeleted = true;
          } else {
            // Program-spec `updated` rows cannot be auto-undone: `comparable` captures
            // only the serialized mutable fields, not the full prior row shape needed to
            // reconstruct the previous spec. Flag so the caller knows undo was partial.
            flagged.push({ key, reason: 'program-spec row updates cannot be undone automatically' });
            skipped++;
          }
        } else if (batch.destination === 'complexes' || batch.destination === 'custom-lifts') {
          // These imports only create, keyed by the new record's id (#1514, #1531), and undo
          // deletes each one unless it says why to keep it.
          const reason =
            batch.destination === 'complexes'
              ? complexUndoBlocker(key, entry.wrote, allComplexes, createdInUse)
              : customLiftUndoBlocker(key, entry.wrote, allCustomLifts, createdInUse);
          if (reason !== undefined) {
            skipped++;
            flagged.push({ key, reason });
          } else {
            if (batch.destination === 'complexes') {
              await repos.barbellComplex.delete(key);
            } else {
              await repos.customLift.delete(key);
              // As deleting it in Settings does: no alias is left meaning a lift that's gone (#1574).
              await repos.liftAlias.deleteFor({ liftId: key });
            }
            restored++;
          }
        }
      }
      // A deleted row can leave a row it was grouped with alone in its group (#1739), which the
      // program's API refuses. Undo doesn't regroup a row it didn't create, so each is flagged, as
      // an updated row is, for the lifter to fix in the program.
      if (specRowsDeleted) {
        const rows = await repos.liftingProgramSpec.getProgramSpec(program);
        for (const { index, message } of singletonGroups(rows)) {
          const row = rows[index];
          if (!row) continue;
          flagged.push({
            key: programSpecNaturalKey(row),
            reason: `${message} Undo deleted the rows grouped with it: edit the program to group it again or clear its group.`,
          });
        }
      }
      // Delete the batch record now that undo has been applied.
      await repos.importBatch.deleteById(batchId, user.id);
    }

    return { batchId, restored, skipped, flagged };
  }

  /**
   * Reverses one training max an import wrote: deletes a created one, or restores an updated
   * one's prior weight. Returns why it was skipped, or null once undone.
   */
  private async undoTrainingMax(
    repos: RepositoryBundle,
    program: string,
    allMaxes: TrainingMax[],
    lift: string,
    entry: PreImageEntry,
  ): Promise<string | null> {
    const current = allMaxes.find((m) => m.lift === lift);
    const wrote = entry.wrote as { weight: number };
    if (!current) return 'training max no longer exists';
    if (current.weight !== wrote.weight) {
      return `weight modified after import (expected ${wrote.weight}, found ${current.weight})`;
    }
    if (entry.kind === 'created') {
      await repos.trainingMax.deleteTrainingMaxes(program, [lift]);
    } else {
      const before = entry.before as { weight: number; dateUpdated: string };
      await repos.trainingMax.saveTrainingMaxes(program, [
        { lift: current.lift, weight: before.weight, dateUpdated: new Date(before.dateUpdated) },
      ]);
    }
    return null;
  }

  /** Preview for lift-records using soft validation (includes incomplete/ambiguous rows). */
  private async previewLiftRecords(
    program: string,
    classification: ReturnType<typeof classifyImport>,
    destination: ImportKind,
    table: SpreadsheetCell[][],
    columnMappings: ReturnType<typeof fuzzyColumnMapper>,
    repos: RepositoryBundle,
    { assign, importDate }: { assign: boolean; importDate: Date },
  ): Promise<ImportPreviewResponse> {
    let parsed: LiftRecord[];
    try {
      parsed = parseLiftRecords(table, { assign });
    } catch (err) {
      return {
        classification,
        destination,
        columnMappings,
        preview: null,
        errors: [{ row: 0, code: 'file-parse-failed', message: `Could not parse file: ${(err as Error).message}` }],
      };
    }
    if (parsed.length > MAX_IMPORT_ROWS) {
      return {
        classification,
        destination,
        columnMappings,
        preview: null,
        errors: [{ row: 0, code: 'row-limit-exceeded', message: `Import exceeds the ${MAX_IMPORT_ROWS.toLocaleString()}-row limit. Split the file into smaller batches.` }],
      };
    }

    // Custom lifts are folded into the slot map fresh per request (#911) so a row whose
    // raw text already matches an existing custom lift's name resolves immediately
    // instead of being flagged ambiguous.
    const softResult = validateLiftImportSoft(parsed, await effectiveSlotMapFor(repos), { assign, importDate });
    if (softResult.hardErrors.length) {
      return { classification, destination, columnMappings, preview: null, errors: softResult.hardErrors };
    }

    const validWithProgram = softResult.validRows.map(({ record }) => withImportProgram(record, program));
    const stored = await repos.liftRecord.findStoredSets(validWithProgram);
    const liftNames = await liftNamesFor(repos);
    const preview = buildLiftRecordsPreviewSoft(softResult, stored, liftNames);

    // Check for 1RM rows in the valid set. With the Assign step on, an export has none (decision 22).
    const exported = assign && isLiftRecordExport(table[0] ?? []);
    const { trainingMaxes: splitMaxes } = exported
      ? { trainingMaxes: [] }
      : splitLiftRecordsByDestination(validWithProgram);
    let split: ImportPreviewResponse['split'] | undefined;
    if (splitMaxes.length > 0) {
      const existingMaxes = await repos.trainingMax.getTrainingMaxes(program);
      split = {
        destination: 'training-maxes',
        preview: buildTrainingMaxPreview(splitMaxes, existingMaxes, liftNames),
      };
    }

    return {
      classification,
      destination,
      columnMappings,
      preview,
      errors: [],
      ...(split ? { split } : {}),
    };
  }

  /** Parse + validate for a destination, then build a before→after preview (no writes). */
  private async preview(
    program: string,
    destination: ImportKind,
    table: SpreadsheetCell[][],
    repos: RepositoryBundle,
    liftOverrides: Record<string, string>,
  ): Promise<{ errors: ImportError[]; preview: ImportPreviewResponse['preview'] }> {
    // What a program spec's or goal file's lift names resolve against, read once (#1575). A
    // complexes preview finds its own unknown lifts as it plans.
    const context =
      destination === 'program-spec' || destination === 'strength-goals'
        ? await liftNameContext(destination, repos, program)
        : undefined;
    const {
      valid,
      errors,
      spellingCollisions = [],
      goalSpellingCollisions = [],
    } = await this.parseAndValidate(destination, table, repos, liftOverrides, context?.slotMap);
    if (errors.length) return { errors, preview: null };
    const handler = IMPORT_HANDLERS[destination]!;
    const specRows =
      destination === 'program-spec' && context ? withAliasedProgramLifts(valid as LiftingProgramSpec[], context) : undefined;
    // A group the file would leave with one row among the program's stored rows, which the commit
    // refuses (#1739). `valid` is every parsed row here, so a row's position is its number.
    if (specRows) {
      const groupErrors = storedGroupErrors(await repos.liftingProgramSpec.getProgramSpec(program), specRows);
      if (groupErrors.length > 0) return { errors: groupErrors, preview: null };
    }
    const rows = specRows ?? valid;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
    const previewResult = await handler.preview(rows as any, program, repos);
    // Names Review maps to a lift, by spelling (#1575). `valid` is every parsed row here, since a
    // preview with errors is null, so a row's position is its delta's `rowIndex`.
    const unknownLifts =
      (destination === 'program-spec' || destination === 'strength-goals') && context
        ? unknownLiftsOf(destination, valid as { lift: string }[], previewResult.deltas, context)
        : [];
    const withUnknown = unknownLifts.length > 0 ? { ...previewResult, unknownLifts } : previewResult;
    if (spellingCollisions.length === 0 && goalSpellingCollisions.length === 0) {
      return { errors, preview: withUnknown };
    }

    const liftNames = await liftNamesFor(repos);
    const labelled = <C extends { key: string }>(collisions: C[]) =>
      collisions.map((collision) => ({ ...collision, label: liftNames.get(collision.key) ?? collision.key }));
    return {
      errors,
      preview: {
        ...withUnknown,
        ...(spellingCollisions.length > 0 ? { spellingCollisions: labelled(spellingCollisions) } : {}),
        ...(goalSpellingCollisions.length > 0 ? { goalSpellingCollisions: labelled(goalSpellingCollisions) } : {}),
      },
    };
  }

  /**
   * Re-parses the file and applies the user's choices, giving the rows a commit writes
   * (400 on validation errors). The commit and the dry run both start here, so the dry
   * run's counts describe the same rows (#1123). So does `mode=assign` (#1253), with
   * `assign`: a lift-records file needn't number its macrocycles or workouts, and its rows
   * with a blank date are left out and counted in `undated`. `readBlanks` parses blank
   * numbers as `assign` does but still validates strictly, so a blank is an error, not 0.
   */
  private async resolveCommitRows(
    destination: ImportKind,
    table: SpreadsheetCell[][],
    repos: RepositoryBundle,
    excludeKeys: Set<string>,
    liftOverrides: Record<string, string>,
    splitDest: boolean,
    options: LiftImportOptions & {
      readBlanks?: boolean;
      /** The program imported into, whose stored spec a program-spec file's names resolve against. */
      program?: string;
      /** Review's lift for each name a program-spec, complexes or goal file uses that the account doesn't know (#1575). */
      reviewLiftNames?: Record<string, string>;
    } = {},
  ): Promise<CommitRows> {
    // Parse before any transforms: liftOverrides must remap before strict validation
    // because the strict validator rejects unknown-lift rows outright.
    const handler = IMPORT_HANDLERS[destination]!;
    const assign = options.assign === true && destination === 'lift-records';
    const readBlanks = (assign || options.readBlanks === true) && destination === 'lift-records';
    let parsed: unknown[];
    try {
      parsed = readBlanks ? parseLiftRecords(table, { assign: true }) : handler.parse(table);
    } catch (err) {
      throw new BadRequestException({ message: `Could not parse file: ${(err as Error).message}` });
    }
    if (parsed.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException({
        message: `Import exceeds the ${MAX_IMPORT_ROWS.toLocaleString()}-row limit. Split the file into smaller batches.`,
      });
    }

    // Apply lift overrides BEFORE strict validation so remapped names pass the slot map check.
    // Must run before the row exclusion filter below: both key off
    // the row's position in `parsed` as originally parsed (1-based), and
    // .filter() (unlike this .map()) changes array length/indices — reversing
    // the order would silently apply row N's override to whatever shifted
    // into row N's old position after an earlier row was removed.
    if (destination === 'lift-records' || destination === 'strength-goals') {
      parsed = withLiftOverrides(parsed as (LiftRecord | StrengthGoalEntry)[], liftOverrides);
    }
    // What the lift names resolve against, read once for the request (#1575).
    const nameKind = isLiftNameKind(destination) ? destination : undefined;
    let context: Promise<LiftNameContext> | undefined;
    const contextFor = (): Promise<LiftNameContext> => {
      if (nameKind === undefined || options.program === undefined) {
        throw new Error(`resolveCommitRows resolves ${destination} lift names only with a lift-name kind and its program`);
      }
      return (context ??= liftNameContext(nameKind, repos, options.program));
    };
    let slotMap: Promise<Readonly<Record<string, string>>> | undefined;
    const slotMapOf = () => (slotMap ??= nameKind ? contextFor().then((c) => c.slotMap) : effectiveSlotMapFor(repos));
    if (destination === 'strength-goals') {
      const overrideErrors = unrecognizedGoalOverrides(liftOverrides, await slotMapOf());
      if (overrideErrors.length > 0) {
        throw new BadRequestException({ message: 'Validation failed', errors: overrideErrors });
      }
    }
    // Review's lift for each name the account doesn't know, by spelling (#1575). Positional like
    // the overrides above, so it too runs before exclusions.
    const reviewLiftNames = options.reviewLiftNames ?? {};
    // How the file wrote each row's lift, and whether Review mapped it, for the goal clash check
    // below. The exclusion filter keeps them in step with `parsed`.
    let spellings: string[] = [];
    let mapped: boolean[] = [];
    if (nameKind && Object.keys(reviewLiftNames).length > 0) {
      spellings = (parsed as { lift?: unknown }[]).map(liftOf);
      const named = withLiftNames(parsed as { lift: unknown }[], reviewLiftNames, nameKind, await contextFor());
      if (named.errors.length > 0) {
        throw new BadRequestException({ message: 'Validation failed', errors: named.errors });
      }
      parsed = named.rows;
      mapped = named.mapped;
    }

    // A tab opened before #1123 sends an ambiguous OR incomplete lift-records
    // row's excludeKeys entry as `__ambiguous_<rowIndex>` / `__incomplete_<rowIndex>`
    // (buildImportPreview.ts) — never a natural key, so the
    // natural-key excludeKeys filter further below can't match either
    // (issue #915, fully resolved here — both statuses share the identical
    // failure mode: no other in-wizard repair path, and an excluded row that
    // still reached strict validation used to fail the WHOLE commit).
    //
    // `__row_<rowIndex>` is what the wizard sends now, for any row: two rows can
    // share a natural key, and excluding one must leave the other (#1123). It
    // applies to every destination whose preview gives its rows a rowIndex.
    //
    // Filtering also shortens `parsed`, which would otherwise mis-number
    // every subsequent row's validation-error `row` field —
    // validateLiftImport's row numbers are purely positional. `survivingRowOriginalIndexes`
    // records each kept row's original 1-based position before filtering;
    // errors are remapped back to it after validation runs, so a failed
    // commit still points at the right CSV line.
    let survivingRowOriginalIndexes: number[] | null = null;
    if (excludeKeys.size > 0) {
      const excludedRowIndexes = new Set(
        [...excludeKeys]
          .map((k) => /^__(?:ambiguous|incomplete|row)_(\d+)$/.exec(k)?.[1])
          .filter((s): s is string => s !== undefined)
          .map(Number),
      );
      if (excludedRowIndexes.size > 0) {
        const kept: unknown[] = [];
        const originalIndexes: number[] = [];
        parsed.forEach((r, i) => {
          const originalRowIndex = i + 1;
          if (excludedRowIndexes.has(originalRowIndex)) return;
          kept.push(r);
          originalIndexes.push(originalRowIndex);
        });
        const surviving = (_: unknown, i: number) => !excludedRowIndexes.has(i + 1);
        parsed = kept;
        spellings = spellings.filter(surviving);
        mapped = mapped.filter(surviving);
        survivingRowOriginalIndexes = originalIndexes;
      }
    }

    // Strict validation (with overrides applied). Lift-records, training-maxes, and
    // strength-goals each get a custom-lift-aware slot map built fresh per request
    // (#911, extended to the latter two by #914), special-cased here rather than
    // threading extra context through the generic ImportHandler.validate signature —
    // matching this method's other per-destination special cases below (excludeKeys
    // filtering, splitDest partitioning). liftRecordsHandler.validate /
    // trainingMaxesHandler.validate / strengthGoalsHandler.validate (import-handlers.ts)
    // are unreachable for their destinations as a result, but stay in place (throwing
    // unconditionally) to satisfy the ImportHandler<T> interface program-spec still uses.
    let rawValid: unknown[];
    let errors: ImportError[];
    let undated = 0;
    if (destination === 'lift-records') {
      const result = validateLiftImport(parsed as LiftRecord[], await slotMapOf(), {
        assign,
        ...(options.importDate ? { importDate: options.importDate } : {}),
      });
      ({ valid: rawValid, errors } = result);
      undated = result.undated.length;
    } else if (destination === 'training-maxes') {
      ({ valid: rawValid, errors } = validateTrainingMaxImport(parsed as TrainingMax[], await slotMapOf()));
    } else if (destination === 'strength-goals') {
      ({ valid: rawValid, errors } = validateStrengthGoalImport(parsed as StrengthGoalEntry[], await slotMapOf()));
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
      ({ valid: rawValid, errors } = handler.validate(parsed as any));
    }
    // A program row or goal naming no lift isn't stored as written (#1575): Review maps or excludes
    // it. A complex naming one is skipped with its reason instead, as before (#1514).
    if (destination === 'program-spec' || destination === 'strength-goals') {
      const unknown = unknownLiftErrors(destination, parsed as { lift?: unknown }[], await contextFor());
      if (unknown.length > 0) errors = [...errors, ...unknown].sort((a, b) => a.row - b.row);
    }
    // With no other errors, every surviving goal is valid, so `rawValid` lines up with `spellings`.
    if (destination === 'strength-goals' && errors.length === 0 && mapped.includes(true)) {
      if (rawValid.length !== spellings.length) throw new Error('Goal validation dropped a row it reported no error for');
      errors = mappedGoalClashes(rawValid as StrengthGoalEntry[], spellings, mapped);
    }
    if (errors.length > 0) {
      const originalIndexes = survivingRowOriginalIndexes;
      throw new BadRequestException({
        message: 'Validation failed',
        errors: originalIndexes
          ? errors.map((e) => ({ ...e, row: originalIndexes[e.row - 1] ?? e.row }))
          : errors,
      });
    }
    let valid: unknown[] = rawValid;
    // A program row named by one of the lifter's aliases is stored as that lift (#1575), before the
    // key filter below, as the preview's keys have it.
    if (destination === 'program-spec') {
      const specRows = withAliasedProgramLifts(valid as LiftingProgramSpec[], await contextFor());
      // As the preview reports, so the dry run (and the commit, before it writes) refuses a group
      // the file would leave with one stored row (#1739). Every row survived validation, so a
      // row's position maps back as a validation error's does.
      if (options.program !== undefined) {
        const groupErrors = storedGroupErrors(await repos.liftingProgramSpec.getProgramSpec(options.program), specRows);
        if (groupErrors.length > 0) {
          const originalIndexes = survivingRowOriginalIndexes;
          throw new BadRequestException({
            message: 'Validation failed',
            errors: originalIndexes
              ? groupErrors.map((e) => ({ ...e, row: originalIndexes[e.row - 1] ?? e.row }))
              : groupErrors,
          });
        }
      }
      valid = specRows;
    }

    // Filter excluded keys. A complexes delta has no `rowIndex`, so the wizard always excludes
    // a complex by this key (#1514). For the other kinds, only a tab opened before #1123 sends one.
    if (excludeKeys.size > 0) {
      if (destination === 'lift-records') {
        valid = (valid as LiftRecord[]).filter((r) => !excludeKeys.has(liftRecordNaturalKey(r)));
      } else if (destination === 'program-spec') {
        valid = (valid as LiftingProgramSpec[]).filter((r) => !excludeKeys.has(programSpecNaturalKey(r)));
      } else if (destination === 'complexes') {
        valid = (valid as ComplexImportRow[]).filter((r) => !excludeKeys.has(complexImportKey(r.complex)));
      } else if (destination === 'custom-lifts') {
        // Keyed by name, as a complex is (#1531). Excluding the first of two names differing only in
        // case imports the second in its place, as for complexes.
        valid = (valid as CustomLiftImportRow[]).filter((r) => !excludeKeys.has(customLiftImportKey(r)));
      } else {
        // Training-max and strength-goal delta keys are the lift name.
        valid = (valid as (TrainingMax | StrengthGoalEntry)[]).filter((r) => !excludeKeys.has(r.lift));
      }
    }

    // An export's `Modifications` names ids. Any parse that read them, with or without a breakdown,
    // keeps only those a logged set could carry (decision 22, #1308).
    let droppedModifications = 0;
    if (destination === 'lift-records') {
      const kept = await keepSetModifications(repos, valid as LiftRecord[]);
      valid = kept.records;
      droppedModifications = kept.dropped;
    }

    // For splitDest, partition before committing to avoid double-writing 1RM rows as lift-records
    if (destination === 'lift-records' && splitDest) {
      const { liftRecords, trainingMaxes } = splitLiftRecordsByDestination(valid as LiftRecord[]);
      return { rows: liftRecords, splitMaxes: trainingMaxes, undated, droppedModifications };
    }
    return { rows: valid, splitMaxes: [], undated, droppedModifications };
  }

  /**
   * `mode=assign` (#1253): the rules' grouping of the file into suggested macrocycles, after
   * Review's lift overrides and exclusions (proposal decision 16). Its rows are the commit's
   * (`resolveCommitRows` with `assign`). Nothing is written.
   */
  private async assign(
    program: string,
    table: SpreadsheetCell[][],
    repos: RepositoryBundle,
    userId: string,
    choices: { excludeKeys: Set<string>; liftOverrides: Record<string, string>; splitDest: boolean; today: string | undefined },
  ): Promise<ImportAssignResponse> {
    const started = Date.now();
    const { importDate, exported, split, liftRecords, splitMaxes, undated, customPrograms, segmented } =
      await this.segmentForAssign(program, table, repos, userId, choices);
    const knownPrograms = [...BUILT_IN_KNOWN_PROGRAMS, ...customPrograms];
    const stored = await placeSuggestedStretches(repos, segmented.stretches, knownPrograms);
    // Read once for the lifts' names and their progression settings.
    const customLifts = await repos.customLift.list();
    const liftNames = liftNamesOf(customLifts);
    const progression = await progressionSettingsFor(repos, await repos.userSettings.getSettings(), customLifts);
    const response = assignResponse(
      segmented,
      {
        importDate,
        undatedRows: undated,
        exported,
        programs: assignProgramOptions(customPrograms),
        lifts: assignLifts(new Set(liftRecords.map((r) => r.lift)), knownPrograms, progression, liftNames),
        stored,
        ...(split ? { split: await splitMaxCounts(splitMaxes, segmented.stretches, program, repos) } : {}),
        suggestionsProvider: this.suggestions.providerLabel,
        continueOffer: await continueOffer(repos, segmented.stretches, stored, {
          importDate,
          programs: knownPrograms,
          progression,
          liftNames,
        }),
      },
      liftNames,
    );

    // Counts only: rows, lift names and notes are the lifter's data (proposal Observability).
    this.logger.log(
      {
        keptRows: liftRecords.length + splitMaxes.length + undated,
        sessions: response.sessions,
        stretches: response.stretches.length,
        unmatchedStretches: response.stretches.filter((s) => !s.matched).length,
        loneSessions: response.lone.length,
        nonCycleSessions: response.nonCycle.length,
        unnumberedSessions: response.unnumbered.length,
        conflicts: response.conflicts.length,
        joiningStretches: stored.filter((s) => s.kind === 'joins').length,
        alreadyImportedStretches: stored.filter((s) => s.kind === 'already-imported').length,
        overlappingStretches: stored.filter((s) => s.kind === 'overlaps').length,
        undatedRows: response.undatedRows,
        exported,
        splitChanges: response.split?.changes ?? 0,
        splitOlderThanCurrent: response.split?.olderThanCurrent ?? 0,
        continueOffered: response.continue !== null,
        durationMs: Date.now() - started,
      },
      'Import assign (#1253)',
    );
    return response;
  }

  /**
   * The file as Assign reads it (#1253): its rows after Review's edits, and the rules' grouping of
   * them. `mode=assign` and the suggestion request (#1174) both start here, so the model is asked
   * about exactly the grouping the lifter sees.
   */
  private async segmentForAssign(
    program: string,
    table: SpreadsheetCell[][],
    repos: RepositoryBundle,
    userId: string,
    choices: { excludeKeys: Set<string>; liftOverrides: Record<string, string>; splitDest: boolean; today: string | undefined },
  ) {
    const importDate = assignImportDate(choices.today);
    // An export isn't split: its sets are sets, whatever their notes say (decision 22).
    const exported = isLiftRecordExport(table[0] ?? []);
    const split = choices.splitDest && !exported;
    const { rows, splitMaxes, undated } = await this.resolveCommitRows(
      'lift-records',
      table,
      repos,
      choices.excludeKeys,
      choices.liftOverrides,
      split,
      { assign: true, importDate },
    );
    const liftRecords = rows as LiftRecord[];
    const customPrograms = await repos.customProgram.listKnownPrograms();
    const segmented = segmentLiftHistory(liftRecords.map(toLiftHistoryRecord), {
      importDate,
      sourceProgram: program,
      customPrograms,
      // An export pairs rows by file macrocycle; the commit places any other file by date.
      placeByDate: !exported,
    });
    return { importDate, exported, split, liftRecords, splitMaxes, undated, customPrograms, segmented };
  }

  /**
   * `mode=dry-run` and `mode=commit` with the lifter's confirmed Assign breakdown (#1254,
   * proposal decision 17). The file is re-parsed with Review's edits, as `mode=assign` reads it,
   * and the breakdown is checked against it before anything is written (400
   * `breakdown-mismatch`). Each stretch with a new row becomes an `imported` macrocycle under its
   * program, rows already stored are skipped (decision 13), and split rows go to the program of
   * the stretch covering their date (decision 10). The commit saves one batch per program, the
   * Source program's first with the others grouped under it, and a failed save fails the whole
   * request, so its transaction writes nothing.
   */
  private async importBreakdown(
    mode: 'commit' | 'dry-run',
    program: string,
    table: SpreadsheetCell[][],
    repos: RepositoryBundle,
    userId: string,
    choices: BreakdownChoices,
  ): Promise<ImportCommitResponse | ImportDryRunResponse> {
    // An overwrite's dry run removes the scope's rows to count against what's left, then puts
    // them back (#1182).
    if (mode === 'dry-run' && choices.breakdown.overwrite) {
      return repos.trainingData.discardChanges(() => this.writeBreakdown(mode, program, table, repos, userId, choices));
    }
    return this.writeBreakdown(mode, program, table, repos, userId, choices);
  }

  /** See {@link importBreakdown}, which runs this. */
  private async writeBreakdown(
    mode: 'commit' | 'dry-run',
    program: string,
    table: SpreadsheetCell[][],
    repos: RepositoryBundle,
    userId: string,
    choices: BreakdownChoices,
  ): Promise<ImportCommitResponse | ImportDryRunResponse> {
    const started = Date.now();
    const { rows, splitMaxes, undated, droppedModifications } = await this.resolveCommitRows(
      'lift-records',
      table,
      repos,
      choices.excludeKeys,
      choices.liftOverrides,
      choices.splitDest,
      { assign: true, importDate: choices.importDate },
    );
    const customPrograms = await repos.customProgram.listKnownPrograms();
    const programs = [...BUILT_IN_KNOWN_PROGRAMS, ...customPrograms];
    let placed: PlacedBreakdown;
    try {
      const ids = new Set(programs.map((p) => p.id));
      placed = placeBreakdown(
        rows as LiftRecord[],
        choices.breakdown,
        // An export's rows pair with its macrocycles as `mode=assign` grouped them.
        choices.exported
          ? {
              exported: true,
              programs: ids,
              fileKeys: fileMacrocycleKeys((rows as LiftRecord[]).map(toLiftHistoryRecord), {
                importDate: choices.importDate,
                sourceProgram: program,
                customPrograms,
              }),
            }
          : { exported: false, programs: ids },
      );
    } catch (err) {
      // The reason only: the message names the lifter's dates and programs.
      if (err instanceof BreakdownMismatchError) {
        this.logger.warn(
          { mode, reason: err.reason, stretches: choices.breakdown.stretches.length },
          'Import breakdown mismatch (#1254)',
        );
      }
      throw err;
    }
    // A commit reads what's stored and writes under the import lock, so a second commit of the
    // same file gets a 409 rather than writing it twice (decision 13). An overwrite's dry run
    // deletes and renumbers before rolling back, so it takes the lock too, in the commit's order,
    // rather than meet a page write's lock the other way round (#1182).
    if (mode === 'commit' || choices.breakdown.overwrite) {
      try {
        await lockForAssignedImport(repos);
      } catch (err) {
        if (err instanceof RequestConflictError) this.logger.warn({ mode }, 'Import breakdown refused: another import is running (#1254)');
        throw err;
      }
    }
    // Replacing stored history comes first, so the file's rows are planned against what's left
    // (#1182, decision 19): a row it removes is no longer a duplicate.
    const overwrite = choices.breakdown.overwrite;
    let overwritten: Awaited<ReturnType<typeof replaceStoredHistory>> | null = null;
    if (overwrite) {
      try {
        overwritten = await replaceStoredHistory(repos, overwrite, {
          programs,
          asOf: choices.importDate,
          now: new Date(),
          dryRun: mode === 'dry-run',
        });
      } catch (err) {
        // Counts only: what was stored is the lifter's data (proposal Observability).
        if (err instanceof RequestUnavailableError) {
          // Nest doesn't log a request error, so why the backup failed is logged here, without
          // a Prisma error's message, which can quote the lifter's rows.
          this.logger.error(
            { mode, scope: overwrite.scope.kind, status: requestErrorStatus(err), ...describeFailure(err.cause) },
            'Import overwrite failed (#1182)',
          );
        } else if (err instanceof RequestError) {
          this.logger.warn({ mode, scope: overwrite.scope.kind, status: requestErrorStatus(err) }, 'Import overwrite refused (#1182)');
        }
        throw err;
      }
    }
    // The run the lifter continues as current (#1180), checked before anything is written.
    const continueChoice = choices.breakdown.continue;
    const continuedSpec = continueChoice ? placed.stretches[continueChoice.stretch]?.spec : undefined;
    // The run's program's live macrocycle, read once, so placing and planning the continue agree. An
    // empty one, which continuing removes, isn't placed against (#1354).
    const live = continuedSpec ? await liveMacrocycle(repos, continuedSpec.program) : null;
    const plan = await planBreakdown(repos, placed, programs, removableId(live));
    let continuePlan: ContinuePlan | null = null;
    if (continueChoice) {
      const placedRun = placed.stretches[continueChoice.stretch];
      const planned = plan.stretches.find((s) => s.spec === continuedSpec);
      const run: ContinueRun | undefined = placedRun?.span
        ? {
            program: placedRun.spec.program,
            ...placedRun.span,
            workoutNums: planned?.creating.map((r) => r.workoutNum) ?? [],
            placement: planned?.stored.kind ?? 'already-imported',
            // A row the plan doesn't create is stored already, in some program.
            someStored: (planned?.creating.length ?? 0) < placedRun.rows.length,
          }
        : undefined;
      const others = placed.stretches.flatMap((s, i) =>
        i !== continueChoice.stretch && s.span ? [{ program: s.spec.program, ...s.span }] : [],
      );
      try {
        continuePlan = await planContinue(repos, continueChoice, run, others, live, { programs, importDate: choices.importDate });
      } catch (err) {
        if (err instanceof ContinueRefusedError) {
          this.logger.warn({ mode, reason: err.reason }, 'Import breakdown continue refused (#1180)');
        }
        throw err;
      }
    }
    const split = await planSplitMaxes(splitMaxes, programCovering(placed.stretches, program), repos);
    const splitRows = [...split.byProgram.values()];
    const splitWrites = splitRows.reduce((n, s) => n + s.writes.length, 0);
    const extended = plan.stretches.filter((s) => s.stored.kind === 'joins').length;
    const assigned = {
      macrocycles: plan.stretches.length - extended,
      extended,
      nonCycleSessions: placed.nonCycleSessions,
      excludedSessions: placed.excludedSessions,
      undatedRows: undated,
      changed: plan.changed,
      splitOlderThanCurrent: split.olderThanCurrent,
      droppedModifications,
    };

    let created: number;
    let splitCounts: ImportWriteResult | null = null;
    let batchId: string | null = null;
    if (mode === 'dry-run') {
      created = plan.classified.filter((c) => c.kind === 'create').length;
      if (splitMaxes.length > 0) {
        splitCounts = sumCounts(
          splitRows.map((s) => previewCounts(buildTrainingMaxPreview(s.writes, s.existing, new Map()))),
        );
      }
    } else {
      // An empty live macrocycle goes before the run is written, so the run is numbered by date.
      const removedLive = continuePlan ? await removeLive(repos, continuePlan) : null;
      const written = await writeBreakdown(repos, program, plan, {
        programs,
        importDate: choices.importDate,
        ...(continuedSpec ? { continued: continuedSpec } : {}),
      });
      created = written.created;
      const batches = written.batches;
      if (splitMaxes.length > 0) {
        const results: ImportWriteResult[] = [];
        for (const [splitProgram, { existing, writes }] of split.byProgram) {
          if (writes.length === 0) continue;
          results.push(await repos.trainingMax.importTrainingMaxes(splitProgram, writes));
          const batch = batches.get(splitProgram) ?? { preImage: {}, macrocycles: { created: [], extended: [], chosen: [] } };
          Object.assign(batch.preImage, buildTrainingMaxPreImage(writes, existing));
          batches.set(splitProgram, batch);
        }
        splitCounts = sumCounts(results);
      }
      if (continuePlan) {
        if (!written.continuedId) throw new Error('The continued run was not created');
        // The run's rows were written under its program, so its batch is there.
        const batch = batches.get(continuePlan.program);
        if (!batch) throw new Error(`No batch for the continued run's program ${continuePlan.program}`);
        batch.macrocycles.continued = await applyContinue(repos, continuePlan, written.continuedId, {
          importDate: choices.importDate,
          preImage: batch.preImage,
          removed: removedLive,
        });
      }
      // The Source batch names the backup, which undoing it restores (#1182).
      const source = batches.get(program);
      if (source && overwritten?.snapshot) source.macrocycles.overwrite = { snapshotId: overwritten.snapshot.id };
      batchId = await saveBatchGroup(repos, userId, program, batches);
    }
    // A split row not written is older than its program's max or than a newer row of its lift.
    const splitResult = splitCounts && {
      destination: 'training-maxes' as const,
      ...splitCounts,
      skipped: splitCounts.skipped + splitMaxes.length - splitWrites,
    };
    const skipped = plan.classified.length - created;

    // Counts only: rows, lift names and notes are the lifter's data (proposal Observability).
    this.logger.log(
      {
        mode,
        stretches: choices.breakdown.stretches.length,
        ...assigned,
        created,
        duplicates: skipped,
        splitChanges: split.changes,
        exported: choices.exported,
        continued: continuePlan !== null,
        // Exclusive: an empty live macrocycle is removed, not ended (#1354).
        continueEndedLive: (continuePlan?.live?.sets ?? 0) > 0,
        continueRemovedLive: continuePlan?.live?.sets === 0,
        continueMaxesWritten: continuePlan?.maxes.length ?? 0,
        ...(overwrite ? { overwrite: overwrite.scope.kind, overwritten: overwritten?.counts, snapshot: overwritten?.snapshot?.id } : {}),
        durationMs: Date.now() - started,
      },
      'Import breakdown (#1254)',
    );

    const counts = { destination: 'lift-records' as const, created, updated: 0, skipped, assigned };
    if (mode === 'dry-run') return { ...counts, ...(splitResult ? { split: splitResult } : {}) };
    const liftNames = await liftNamesFor(repos);
    return {
      ...counts,
      batchId,
      skippedDetail: buildSkippedDetail(plan.classified, ({ r }) => liftRecordLabel(r, liftNames)),
      // Created rows in this program only, as in liftRecordsHandler.commit: another program's
      // list wouldn't count the rest (#1273).
      lifts: liftsOf(plan.stretches.filter((s) => s.spec.program === program).flatMap((s) => s.creating)),
      ...(splitResult ? { split: splitResult } : {}),
    };
  }

  /** The counts {@link commit} would return for these rows, without writing them (#1123). */
  private async dryRun(
    program: string,
    destination: ImportKind,
    { rows, splitMaxes }: CommitRows,
    repos: RepositoryBundle,
  ): Promise<ImportDryRunResponse> {
    // The commit refuses a built-in or unowned program only when it writes; refuse it here too (#1160).
    if (destination === 'program-spec') await repos.liftingProgramSpec.assertWritable(program);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
    const preview = await IMPORT_HANDLERS[destination].preview(rows as any, program, repos);
    let split: ImportDryRunResponse['split'];
    if (splitMaxes.length > 0) {
      const existingMaxes = await repos.trainingMax.getTrainingMaxes(program);
      split = {
        destination: 'training-maxes',
        // Only counts leave this method, so the labels need no lift names.
        ...previewCounts(buildTrainingMaxPreview(splitMaxes, existingMaxes, new Map())),
      };
    }
    return {
      destination,
      ...previewCounts(preview),
      // Lift records only: the Preview step reads it here, so it follows Review's excludes and edits (#1223).
      ...(preview.changed !== undefined ? { changed: preview.changed } : {}),
      ...(split ? { split } : {}),
    };
  }

  /** Saves the aliases a commit's Remember ticks asked for (#1574). Logs a count, never a name. */
  private async rememberLifts(repos: RepositoryBundle, requested: Record<string, string>): Promise<void> {
    if (Object.keys(requested).length === 0) return;
    const aliases = liftAliasesToSave(requested, await repos.customLift.list());
    await repos.liftAlias.save(aliases);
    // Counts only, never a spelling. `skipped` makes a tick that saved nothing visible.
    const skipped = Object.keys(requested).length - aliases.length;
    this.logger.log({ aliases: aliases.length, skipped }, 'Import remembered lift aliases (#1574)');
  }

  /** Writes the rows {@link resolveCommitRows} produced. */
  private async commit(
    program: string,
    destination: ImportKind,
    { rows, splitMaxes }: CommitRows,
    repos: RepositoryBundle,
    userId: string,
  ): Promise<ImportCommitResponse> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
    const { preImage, ...commitCounts } = await IMPORT_HANDLERS[destination].commit(rows as any, program, repos);

    // Phase 3: 1RM split for lift-records — commit the TM partition after lift-records
    let splitResult: ImportCommitResponse['split'] | undefined;
    if (splitMaxes.length > 0) {
      const existingMaxes = await repos.trainingMax.getTrainingMaxes(program);
      const tmResult = await repos.trainingMax.importTrainingMaxes(program, splitMaxes);
      const tmPreImage = buildTrainingMaxPreImage(splitMaxes, existingMaxes);
      Object.assign(preImage, tmPreImage);
      splitResult = { destination: 'training-maxes', ...tmResult };
    }

    // The batch undo reads. A failed save fails the commit (#1288): it runs in the request's RLS
    // transaction, which a failed statement aborts, so carrying on would report rows the commit
    // then rolls back.
    const batchId = randomUUID();
    await repos.importBatch.save({ id: batchId, userId, program, destination, preImage, createdAt: new Date() });

    return {
      destination,
      ...commitCounts,
      batchId,
      ...(splitResult ? { split: splitResult } : {}),
    };
  }

  private async parseAndValidate(
    destination: ImportKind,
    table: SpreadsheetCell[][],
    repos: RepositoryBundle,
    liftOverrides: Record<string, string>,
    /** The strength-goal slot map, when the caller has read it already. */
    goalSlotMap?: Readonly<Record<string, string>>,
  ): Promise<{
    valid: unknown[];
    errors: ImportError[];
    spellingCollisions?: TrainingMaxSpellingCollision[];
    goalSpellingCollisions?: StrengthGoalSpellingCollision[];
  }> {
    // lift-records must never reach here. Its only current caller — preview()
    // — branches lift-records off to previewLiftRecords before ever calling
    // this method (see the destination check immediately above this.preview's
    // call site). liftRecordsHandler.validate throws unconditionally
    // (import-handlers.ts) rather than silently falling back to a
    // non-custom-lift-aware slot map, so without this explicit guard a future
    // refactor that lost that branch would surface as that generic throw
    // message here instead of a message naming the actual broken invariant
    // (issue #911 review, third pass).
    if (destination === 'lift-records') {
      throw new Error(
        "parseAndValidate must not be called for 'lift-records' — route through previewLiftRecords instead",
      );
    }
    const handler = IMPORT_HANDLERS[destination]!;
    let parsed: unknown[];
    try {
      parsed = handler.parse(table);
    } catch (err) {
      return { valid: [], errors: [{ row: 0, code: 'file-parse-failed', message: `Could not parse file: ${(err as Error).message}` }] };
    }
    if (parsed.length > MAX_IMPORT_ROWS) {
      return {
        valid: [],
        errors: [{ row: 0, code: 'row-limit-exceeded', message: `Import exceeds the ${MAX_IMPORT_ROWS.toLocaleString()}-row limit. Split the file into smaller batches.` }],
      };
    }
    // Training-maxes and strength-goals get a custom-lift-aware slot map built
    // fresh per request (#914), same rationale as lift-records above: special-cased
    // here rather than threading extra context through the generic
    // ImportHandler.validate signature (trainingMaxesHandler.validate /
    // strengthGoalsHandler.validate throw unconditionally as a result — see
    // import-handlers.ts).
    if (destination === 'training-maxes') {
      return validateTrainingMaxImport(parsed as TrainingMax[], await effectiveSlotMapFor(repos));
    }
    if (destination === 'strength-goals') {
      // A kept row previews under its custom lift, as the commit will store it (#1169).
      const slotMap = goalSlotMap ?? (await effectiveSlotMapFor(repos));
      const overrideErrors = unrecognizedGoalOverrides(liftOverrides, slotMap);
      if (overrideErrors.length > 0) return { valid: [], errors: overrideErrors };
      return validateStrengthGoalImport(withLiftOverrides(parsed as StrengthGoalEntry[], liftOverrides), slotMap);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
    return handler.validate(parsed as any);
  }
}

/**
 * The numbers of `rows`, its program's macrocycles, that a lift-records batch touched: those it
 * created or extended, and `createdNums`, the numbers of its created sets and `legacy` rows
 * ({@link preImageKeyNumber}), which is all a batch from before #1255 records.
 */
function touchedMacrocycleNums(
  createdNums: readonly number[],
  macrocycles: BatchMacrocycles | null | undefined,
  rows: readonly MacrocycleRow[],
): Set<number> {
  const nums = new Set(createdNums);
  const recorded = new Set([...(macrocycles?.created ?? []), ...(macrocycles?.extended ?? [])]);
  for (const m of rows) if (recorded.has(m.id)) nums.add(m.macrocycleNum);
  return nums;
}

/** Replaces the lift of each overridden row. `liftOverrides` keys are 1-based positions in `rows`. */
function withLiftOverrides<R extends { lift: unknown }>(rows: R[], liftOverrides: Record<string, string>): R[] {
  return rows.map((r, i) => {
    const canonical = liftOverrides[String(i + 1)];
    return canonical ? { ...r, lift: canonical } : r;
  });
}

/**
 * Overrides naming no known lift. A goal row's own lift may be free text, but an override is a
 * lift the user picked, so one that's gone was deleted after the Keep. Stored, its goal would sit
 * under an id nothing resolves (#1169). `row` is the row's position before any exclusions.
 */
function unrecognizedGoalOverrides(
  liftOverrides: Record<string, string>,
  slotMap: Readonly<Record<string, string>>,
): ImportError[] {
  return Object.entries(liftOverrides)
    .filter(([, lift]) => !Object.prototype.hasOwnProperty.call(slotMap, lift))
    .map(([row]) => ({
      row: Number(row),
      field: IMPORT_ERROR_FIELD_LIFT,
      code: 'unrecognized-lift',
      message: "The custom lift chosen for this row no longer exists. Exclude the row, or go back and keep it as a new lift.",
    }));
}

/**
 * The rows a commit writes: to its destination, and 1RM rows split off to training maxes.
 * `undated`: with `assign`, how many rows were left out for a blank date (#1253).
 * `droppedModifications`: with `assign`, how many modification ids an export named that the
 * account doesn't have, dropped from their sets (#1308).
 */
type CommitRows = { rows: unknown[]; splitMaxes: TrainingMax[]; undated: number; droppedModifications: number };

/** What a commit or dry run with an Assign breakdown was asked to do (#1254). */
interface BreakdownChoices {
  breakdown: ImportBreakdown;
  excludeKeys: Set<string>;
  liftOverrides: Record<string, string>;
  splitDest: boolean;
  exported: boolean;
  /** What a joined macrocycle's suggested status is judged against (#1255). */
  importDate: Date;
}

function previewCounts(preview: ImportPreview): ImportWriteResult {
  return { created: preview.creates, updated: preview.updates, skipped: preview.skips };
}

function sumCounts(results: readonly ImportWriteResult[]): ImportWriteResult {
  return results.reduce(
    (sum, r) => ({ created: sum.created + r.created, updated: sum.updated + r.updated, skipped: sum.skipped + r.skipped }),
    { created: 0, updated: 0, skipped: 0 },
  );
}

/**
 * Saves an Assign import's batches (#1254): `sourceProgram`'s first, then one per other program
 * it wrote to, grouped under the first, whose id it returns. Not best-effort: a batch is the only
 * way to undo these rows, so a failed save fails the request and its transaction writes nothing
 * (decision 17).
 */
async function saveBatchGroup(
  repos: Pick<RepositoryBundle, 'importBatch'>,
  userId: string,
  sourceProgram: string,
  batches: ReadonlyMap<string, BreakdownBatch>,
): Promise<string> {
  const groupId = randomUUID();
  const createdAt = new Date();
  const source = batches.get(sourceProgram);
  // `writeBreakdown` always gives the Source program a batch.
  if (!source) throw new Error(`No import batch for the Source program ${sourceProgram}`);
  await repos.importBatch.save({
    id: groupId,
    userId,
    program: sourceProgram,
    destination: 'lift-records',
    preImage: source.preImage,
    createdAt,
    macrocycles: source.macrocycles,
  });
  for (const [program, { preImage, macrocycles }] of batches) {
    if (program === sourceProgram) continue;
    await repos.importBatch.save({
      id: randomUUID(),
      userId,
      program,
      destination: 'lift-records',
      preImage,
      createdAt,
      groupId,
      macrocycles,
    });
  }
  return groupId;
}

/**
 * The kind a Google Sheets tab is offered as: the classifier's pick, or for a
 * medium/high-confidence tab that missed auto-accept, its top-scoring kind (the
 * CSV path offers the same tab a manual pick). `classifyImport` lists every kind
 * except the top scorer in `alternatives`, so the top scorer is the one missing.
 */
export function suggestedKindFor(classification: ImportClassification): ImportKind | null {
  if (classification.type !== null) return classification.type;
  if (classification.bucket === 'low') return null;
  const kinds = Object.keys(IMPORT_HANDLERS) as ImportKind[];
  return kinds.find((kind) => !classification.alternatives.some((a) => a.type === kind)) ?? null;
}

function parseJsonParam<T>(param: string | undefined): T | null {
  if (!param) return null;
  try {
    return JSON.parse(param) as T;
  } catch {
    throw new BadRequestException(`Invalid JSON in query parameter: ${param}`);
  }
}

function parseExcludeKeys(field: string | undefined): Set<string> {
  if (field === undefined) return new Set();
  const parsed = parseJsonField('excludeKeys', field);
  if (!Array.isArray(parsed) || !parsed.every((key) => typeof key === 'string')) {
    throw new BadRequestException('`excludeKeys` must be a JSON array of strings');
  }
  return new Set(parsed);
}

function parseLiftOverrides(field: string | undefined): Record<string, string> {
  return parseStringRecordField('liftOverrides', field, 'row index to lift');
}
