import { ApiClientError } from '@lifting-logbook/api-client';
import { authorizeGoogleSheet } from '@/lib/api';
import { googleSheetErrorName } from '@lifting-logbook/view-models/dataExport';
import { backToSettings } from '../back-to-settings';

// Where the mobile app's Link a Google Sheet opens (#3235). It asks the API for Google's consent
// address under this browser's Clerk session and sends the browser there, so Google's return to
// ../callback finds the same session. A failure goes back to Settings > Data with a fixed notice.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The app reaches this route through /sign-in/from-app, which moves to it on the same origin, or
// a lifter opens it directly. A request another site started (a link or form elsewhere) is sent
// back instead, so no other page can begin a link, and replace a pending one, in the lifter's name.
// Older browsers send no Sec-Fetch-Site and are let through.
const STARTED_HERE = new Set(['same-origin', 'none']);

export async function GET(request: Request): Promise<Response> {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && !STARTED_HERE.has(site)) {
    console.warn('[google-sheet-start] refused a request started elsewhere', { site });
    return backToSettings('unstarted');
  }
  try {
    const { url } = await authorizeGoogleSheet();
    return new Response(null, { status: 303, headers: { Location: url, 'Cache-Control': 'no-store' } });
  } catch (err) {
    // Its status and the API's error name only, as in ../callback.
    console.error('[google-sheet-start] authorize failed', {
      status: err instanceof ApiClientError ? err.status : undefined,
      error: googleSheetErrorName(err),
    });
    // No Clerk token reached the API, so the lifter's session is what to renew.
    return backToSettings(err instanceof ApiClientError && err.status === 401 ? 'signin' : 'unstarted');
  }
}
