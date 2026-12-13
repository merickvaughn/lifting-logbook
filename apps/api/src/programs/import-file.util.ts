import { BadRequestException, HttpException, PayloadTooLargeException } from '@nestjs/common';
import { InvalidRequestError } from '../ports/errors';
import { SpreadsheetCell } from '@lifting-logbook/core';
import { CsvParseError, parseCsvText } from '@lifting-logbook/core/csv';
import { FastifyRequest } from 'fastify';

/**
 * Maximum rows accepted per import. Bounds the stored-set lookup (`findStoredSets`, which
 * queries in chunks of dates) and memory use during parsing.
 */
export const MAX_IMPORT_ROWS = 5_000;

/** Upload size limit for one import file; `configureApp` registers multipart with it. */
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Most form fields one Smart Import request may carry. A commit reads seven (`excludeKeys`,
 * `liftOverrides`, `liftNames`, `today`, `breakdown`, `notes`, `rememberLifts`). multipart buffers every field in memory,
 * so the count is what bounds that memory. It is counted here rather than through multipart's
 * `limits.fields`, which destroys the file stream when it trips before the file arrives and
 * leaves a bare `ERR_STREAM_PREMATURE_CLOSE` (a 500) instead of a status code (#1146).
 */
export const MAX_IMPORT_FIELDS = 7;

/** An uploaded file as `@fastify/multipart` exposes it. */
interface UploadedFile {
  toBuffer(): Promise<Buffer>;
  file: { truncated: boolean };
}

/** One part of a multipart request, from `req.parts()`. */
type MultipartPart =
  | ({ type: 'file' } & UploadedFile)
  | { type: 'field'; fieldname: string; value: unknown; valueTruncated: boolean };

/**
 * Reads a single uploaded CSV file from a multipart request and returns its text.
 *
 * Shared by the legacy lift-records importer and the unified Smart Import
 * endpoint (#477). Surfaces the same caps: missing file → 400, oversize file →
 * 413 (whether `@fastify/multipart` throws `FST_REQ_FILE_TOO_LARGE` or truncates).
 */
export function readUploadedCsv(req: FastifyRequest): Promise<string> {
  return oncePerRequest(uploadedCsvReads, req, readUploadedCsvOnce);
}

/**
 * A request's body can be read only once, and `@ReadBeforeRlsTransaction` reads it before the
 * handler does (#925), so each reader keeps its promise per request and the handler's own call
 * gets the same result, or the same error.
 */
function oncePerRequest<T>(
  reads: WeakMap<FastifyRequest, Promise<T>>,
  req: FastifyRequest,
  read: (req: FastifyRequest) => Promise<T>,
): Promise<T> {
  let pending = reads.get(req);
  if (pending === undefined) {
    pending = read(req);
    reads.set(req, pending);
  }
  return pending;
}

const uploadedCsvReads = new WeakMap<FastifyRequest, Promise<string>>();
const importFormReads = new WeakMap<FastifyRequest, Promise<{ csvText: string; fields: Map<string, string> }>>();

async function readUploadedCsvOnce(req: FastifyRequest): Promise<string> {
  // req.file() is provided by @fastify/multipart registered in configureApp.
  const file = await (req as FastifyRequest & {
    file(): Promise<UploadedFile | null>;
  }).file();
  if (!file) throw new BadRequestException('No file uploaded');
  return csvTextOf(file);
}

/**
 * Reads the Smart Import form: the CSV file plus its text fields, in either order
 * (#1121). `req.file()` stops at the file, so it would miss a field sent after it.
 *
 * The field size limit is set here so it holds however multipart was registered. Each
 * entry in a field names one row of the file, so the file's own size limit is ample.
 * multipart cuts an over-long field short without raising an error, which for an
 * exclusion list would mean committing excluded rows, so a truncated field is a 413.
 * That check waits until the loop ends so the file is still consumed when the field
 * arrives first.
 */
export function readImportForm(req: FastifyRequest): Promise<{ csvText: string; fields: Map<string, string> }> {
  return oncePerRequest(importFormReads, req, readImportFormOnce);
}

async function readImportFormOnce(
  req: FastifyRequest,
): Promise<{ csvText: string; fields: Map<string, string> }> {
  const parts = (req as FastifyRequest & {
    parts(opts: { limits: { fieldSize: number } }): AsyncIterable<MultipartPart>;
  }).parts({ limits: { fieldSize: MAX_IMPORT_FILE_BYTES } });

  let csvText: string | null = null;
  const fields = new Map<string, string>();
  const truncated: string[] = [];
  let fieldCount = 0; // every field part, so a repeated name counts each time
  try {
    for await (const part of parts) {
      if (part.type === 'file') {
        csvText = await csvTextOf(part);
      } else if (++fieldCount > MAX_IMPORT_FIELDS) {
        throw new PayloadTooLargeException(`More than ${MAX_IMPORT_FIELDS} form fields`);
      } else if (part.valueTruncated) {
        truncated.push(part.fieldname);
      } else {
        fields.set(part.fieldname, String(part.value));
      }
    }
  } catch (err) {
    // multipart's own client errors (a second file, say) carry a 4xx statusCode, but
    // only an HttpException reaches the client as anything but a 500.
    const { statusCode, message } = err as { statusCode?: number; message: string };
    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
      throw new HttpException(message, statusCode);
    }
    throw err;
  }
  if (truncated.length > 0) {
    throw new PayloadTooLargeException(`${truncated.join(', ')} exceeds the 5 MB limit`);
  }
  if (csvText === null) throw new BadRequestException('No file uploaded');
  return { csvText, fields };
}

/** Parses a JSON form field. The message names the field but not its value, which can run to megabytes. */
export function parseJsonField(name: string, field: string): unknown {
  try {
    return JSON.parse(field);
  } catch {
    throw new InvalidRequestError(`Invalid JSON in form field: ${name}`);
  }
}

/**
 * Parses a form field holding a JSON object of string to string, such as `liftOverrides`,
 * `liftNames` or `rememberLifts`; absent is empty. `what` describes its entries for the 400, and
 * `max` caps how many it may hold.
 */
export function parseStringRecordField(
  name: string,
  field: string | undefined,
  what: string,
  max?: number,
): Record<string, string> {
  if (field === undefined) return {};
  const parsed = parseJsonField(name, field);
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !Object.values(parsed).every((value) => typeof value === 'string')
  ) {
    throw new InvalidRequestError(`\`${name}\` must be a JSON object of ${what}`);
  }
  if (max !== undefined && Object.keys(parsed).length > max) {
    throw new InvalidRequestError(`\`${name}\` may hold at most ${max} entries`);
  }
  return parsed as Record<string, string>;
}

/** Parses Review's `liftOverrides` form field (row position to lift); absent is empty. */
export function parseLiftOverrides(field: string | undefined): Record<string, string> {
  return parseStringRecordField('liftOverrides', field, 'row index to lift');
}

/** Parses an uploaded file's text; text that isn't valid CSV is a 400 naming the line (#1497). */
export function parseUploadedCsv(csvText: string): SpreadsheetCell[][] {
  try {
    return parseCsvText(csvText);
  } catch (err) {
    if (err instanceof CsvParseError) throw new BadRequestException(err.message);
    throw err;
  }
}

async function csvTextOf(file: UploadedFile): Promise<string> {
  let csvBuffer: Buffer;
  try {
    csvBuffer = await file.toBuffer();
  } catch (err) {
    if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
      throw new PayloadTooLargeException('File exceeds the 5 MB upload limit');
    }
    throw err;
  }
  if (file.file.truncated) {
    throw new PayloadTooLargeException('File exceeds the 5 MB upload limit');
  }

  return csvBuffer.toString('utf-8');
}
