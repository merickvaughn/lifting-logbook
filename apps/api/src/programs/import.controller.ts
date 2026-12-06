import {
  BadRequestException,
  Body,
  Get,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseFilters,
} from '@nestjs/common';
import {
  GoogleSheetWorkbookResponse,
  ImportAssignResponse,
  ImportCommitResponse,
  ImportDryRunResponse,
  ImportBatchSummary,
  ImportKind,
  ImportOverwriteCountsResponse,
  ImportOverwriteRangeCountsResponse,
  ImportPreviewResponse,
  ImportSuggestionsResponse,
  ImportUndoResponse,
  TrainingMaxImportBatchSummary,
} from '@lifting-logbook/types';
import { applyColumnOverrides } from '@lifting-logbook/core';
import { FastifyRequest } from 'fastify';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { RlsTxTimeout, SkipRlsTransaction } from '../adapters/prisma/rls-context';
import { IMPORT_REPLACE_TX_TIMEOUT_MS } from '../adapters/prisma/prisma-tx.util';
import { ImportSuggestionsService } from '../import-suggestions/import-suggestions.service';
import { parseJsonField, parseStringRecordField, parseUploadedCsv, readImportForm } from './import-file.util';
import { IMPORT_HANDLERS } from './import-handlers';
import { assignProgramOptions, importAssignEnabled } from './import-assign';
import { parseBreakdown } from './import-breakdown';
import { overwriteCounts, parseOverwriteRange, rangeOverwriteCounts } from './import-overwrite';
import { liftNamesFor } from './effective-slot-map.util';
import { parseRememberLifts } from '../lifts/lift-alias.util';
import { parseLiftNames } from './unknown-lifts';
import { GoogleSheetImportDto } from './google-sheet-import.dto';
import { downloadGoogleSheetXlsx } from '../adapters/google-sheets/google-sheet-export.client';
import { ImportErrorFilter } from './import-error.filter';
import { assignImport, segmentForAssign } from './import-use-cases/assign-import';
import { commitImport } from './import-use-cases/commit-import';
import { dryRunImport } from './import-use-cases/dry-run-import';
import { readGoogleSheetWorkbook } from './import-use-cases/google-sheet-workbook';
import { listLiftRecordImportBatches, listTrainingMaxImportBatches } from './import-use-cases/list-import-batches';
import { previewImport } from './import-use-cases/preview-import';
import { undoImport } from './import-use-cases/undo-import';

export { suggestedKindFor } from './import-use-cases/google-sheet-workbook';

/**
 * Unified Smart Import endpoint (#477, #615).
 *
 * `mode=preview` classifies the file and returns a per-kind before→after preview
 * without writing. `mode=commit` re-parses the uploaded file server-side and writes
 * idempotently. `mode=dry-run` takes the commit's inputs and reports the counts that
 * commit would return, also without writing (#1123). Phase 3 adds column overrides,
 * row exclusion, lift remapping for ambiguous rows, 1RM split routing, and undo.
 *
 * Each mode is a use case in `import-use-cases/` (#1665). This class reads the request into
 * the use case's input and returns its result.
 */
@Controller('programs/:program')
@UseFilters(ImportErrorFilter)
export class ImportController {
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
      return assignImport(repos, {
        program,
        table,
        choices: {
          excludeKeys: parseExcludeKeys(fields.get('excludeKeys')),
          liftOverrides: parseLiftOverrides(fields.get('liftOverrides')),
          splitDest: splitDestParam === '1',
          today: fields.get('today'),
        },
        suggestionsProvider: this.suggestions.providerLabel,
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
      const repos = await this.factory.forUser(user);
      // Parsed before anything is written, and saved once the commit succeeds (#1574).
      const rememberLifts = mode === 'commit' ? parseRememberLifts(fields.get('rememberLifts')) : {};
      const breakdown = parseBreakdown(fields.get('breakdown'));
      const input = {
        program,
        destination: override,
        table,
        assignEnabled,
        excludeKeys,
        liftOverrides,
        splitDest: splitDestParam === '1',
        breakdown,
        // A breakdown's commit reads no lift names.
        reviewLiftNames: breakdown ? {} : parseLiftNames(fields.get('liftNames')),
        today: fields.get('today'),
      };
      if (mode !== 'commit') return dryRunImport(repos, input);
      return commitImport(repos, { ...input, userId: user.id, rememberLifts });
    }

    const repos = await this.factory.forUser(user);
    return previewImport(repos, {
      program,
      table,
      destination: override,
      columnOverrides,
      assignEnabled,
      readLiftOverrides: () => parseLiftOverrides(fields.get('liftOverrides')),
      today: fields.get('today'),
    });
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
          const { segmented, importDate, exported, customPrograms } = await segmentForAssign(repos, {
            program,
            table,
            choices,
          });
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
   * Fetches a link-shared Google Sheets workbook and classifies each tab (#1111). It sits under
   * `programs/:program` with the rest of Smart Import because the wizard always picks the program
   * first, though it reads no program data.
   *
   * `@SkipRlsTransaction()`: the handler does no DB work, and without it the
   * per-request RLS transaction would hold a pooled connection for the whole
   * Google download and parse, which can outlast the transaction's own timeout.
   */
  @Post('import/google-sheet')
  @HttpCode(HttpStatus.OK)
  @SkipRlsTransaction()
  async fetchGoogleSheet(@Body() body: GoogleSheetImportDto): Promise<GoogleSheetWorkbookResponse> {
    return readGoogleSheetWorkbook(body.url, downloadGoogleSheetXlsx);
  }

  /**
   * The lifter's lift-records imports that touched this program's past macrocycles (#1257), or
   * with `destination=training-maxes`, the program's training-maxes imports (#1405).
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
    return destination === 'training-maxes'
      ? listTrainingMaxImportBatches(repos, program)
      : listLiftRecordImportBatches(repos, program);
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
    const repos = await this.factory.forUser(user);
    return undoImport(repos, { program, batchId, userId: user.id, today });
  }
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
