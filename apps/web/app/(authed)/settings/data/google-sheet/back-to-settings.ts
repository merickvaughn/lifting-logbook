import { GOOGLE_SHEET_NOTICE_PARAM, type GoogleSheetNoticeCode } from '@lifting-logbook/view-models/dataExport';

/**
 * Sends the browser back to Settings > Data with a fixed notice code, for both ./start and
 * ./callback. A relative Location, as the request's own origin may be an internal one behind
 * Cloud Run; never cached, as each answer belongs to one attempt.
 */
export function backToSettings(result: GoogleSheetNoticeCode): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: `/settings/data?${GOOGLE_SHEET_NOTICE_PARAM}=${result}`, 'Cache-Control': 'no-store' },
  });
}
