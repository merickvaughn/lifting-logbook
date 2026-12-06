import type { Attributes } from '@opentelemetry/api';

/**
 * Rewrites for outbound-HTTP spans whose URLs carry user data, wired in `otel.ts` as
 * instrumentation-undici's startSpanHook.
 */

const SHEETS_ORIGIN = 'https://sheets.googleapis.com';
const SPREADSHEET_ID = /(\/spreadsheets\/)[^/?:]+/;

/**
 * The outbound-HTTP span's URL for a Sheets call holds the spreadsheet ID in its path, which
 * ADR-047 decision 24 keeps out of traces (#1432). Wired as instrumentation-undici's
 * startSpanHook, whose attributes replace the instrumentation's own before the span is started,
 * so no span processor or sampler ever sees the ID.
 */
export function redactSpreadsheetIdAttributes(request: { origin: string; path: string }): Attributes {
  if (request.origin !== SHEETS_ORIGIN || !SPREADSHEET_ID.test(request.path)) return {};
  const path = request.path.replace(SPREADSHEET_ID, '$1:id');
  return { 'url.full': `${SHEETS_ORIGIN}${path}`, 'url.path': path.split('?')[0] ?? path };
}

/** The label database's origin; `dsld-label-lookup.ts`'s base URL is on it (a test checks). */
export const DSLD_ORIGIN = 'https://api.ods.od.nih.gov';

/**
 * The outbound-HTTP span's URL for a label search carries the typed supplement name as `q`, which
 * stays out of traces (#1381). Every query value on that origin is replaced, keeping the keys, so a
 * parameter added later can't carry the name in either. Wired, with the Sheets redaction, as
 * instrumentation-undici's startSpanHook, whose attributes replace the instrumentation's own before
 * the span is started, so no span processor or sampler ever sees the name.
 */
export function redactDsldQueryAttributes(request: { origin: string; path: string }): Attributes {
  const at = request.path.indexOf('?');
  if (request.origin !== DSLD_ORIGIN || at === -1) return {};
  const query = request.path.slice(at).replace(/=[^&]*/g, '=:value');
  return { 'url.full': `${DSLD_ORIGIN}${request.path.slice(0, at)}${query}`, 'url.query': query };
}
