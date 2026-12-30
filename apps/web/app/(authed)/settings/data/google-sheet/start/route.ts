import { ApiClientError } from '@lifting-logbook/api-client';
import { authorizeGoogleSheet } from '@/lib/api';
import {
  GOOGLE_SHEET_NOTICE_PARAM,
  googleSheetErrorName,
  type GoogleSheetNoticeCode,
} from '@lifting-logbook/view-models/dataExport';

// Where the mobile app's Link a Google Sheet opens (#3235). It asks the API for Google's consent
// address under this browser's Clerk session and sends the browser there, so Google's return to
// ../callback finds the same session. A failure goes back to Settings > Data with a fixed notice.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function redirect(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

function back(result: GoogleSheetNoticeCode): Response {
  // A relative Location: the request's own origin may be an internal one behind Cloud Run.
  return redirect(`/settings/data?${GOOGLE_SHEET_NOTICE_PARAM}=${result}`);
}

export async function GET(): Promise<Response> {
  try {
    const { url } = await authorizeGoogleSheet();
    return redirect(url);
  } catch (err) {
    // Its status and the API's error name only, as in ../callback.
    console.error('[google-sheet-start] authorize failed', {
      status: err instanceof ApiClientError ? err.status : undefined,
      error: googleSheetErrorName(err),
    });
    // No Clerk token reached the API, so the lifter's session is what to renew.
    return back(err instanceof ApiClientError && err.status === 401 ? 'signin' : 'unstarted');
  }
}
