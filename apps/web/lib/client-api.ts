// Write operations called directly from the browser (Client Components).
// Auth token is provided by ClerkApiInitializer via setAuthTokenGetter.

import { createApiClient } from '@lifting-logbook/api-client';
import type { CreateFocusBlockRequest, FocusBlockResponse } from '@lifting-logbook/types';
import { forgetIdempotencyKeysOf, sendWithIdempotencyKey } from './idempotencyKeys';
import { INVALID_API_RESPONSE, logClientError } from './log-client-error';
import { getClientPublicConfig } from './public-config';
import { CLERK_TOKEN_TIMEOUT_MS, withTimeout } from './with-timeout';

// Base URL and dev token are resolved LAZILY (per request) from the runtime-injected
// window.__PUBLIC_CONFIG__ rather than read at module-eval time. The values are no longer
// baked into the bundle at build time (#396 / ADR-028); the inline <head> script populates
// the window global before this module evaluates or any fetch fires.
function getApiUrl(): string {
  return getClientPublicConfig().apiUrl;
}

// Dev-auth bearer token is only ever present in dev/Playwright (never on Cloud Run, where
// the apiUrl is https://). Resolved per call so it tracks the runtime config.
function getDevToken(): string | undefined {
  const { apiUrl, devAuthToken } = getClientPublicConfig();
  const isCloudRun = apiUrl.startsWith('https://');
  return !isCloudRun ? devAuthToken : undefined;
}

type TokenGetter = () => Promise<string | null>;
let _getToken: TokenGetter | null = null;

// A read a page starts as it mounts can run before ClerkApiInitializer has registered the token
// getter, which waits for Clerk to load. Such a request waits here for the registration, so it
// goes out with the lifter's token rather than none (→ 401, #708).
let _registerGetter: (fn: TokenGetter) => void = () => {};
const _getterRegistered = new Promise<TokenGetter>((resolve) => {
  _registerGetter = resolve;
});

// How long a request waits for the getter before going out without a token. Longer than
// CLERK_TOKEN_TIMEOUT_MS because it covers loading Clerk itself, which a background tab or a slow
// connection can stretch to several seconds.
export const AUTH_TOKEN_GETTER_WAIT_MS = 10000;
export const AUTH_TOKEN_GETTER_NOT_READY = 'authTokenGetterNotReady';

export function setAuthTokenGetter(fn: TokenGetter): void {
  _getToken = fn;
  _registerGetter(fn);
}

async function waitForTokenGetter(): Promise<TokenGetter | null> {
  if (_getToken) return _getToken;
  return withTimeout<TokenGetter | null>(_getterRegistered, AUTH_TOKEN_GETTER_WAIT_MS, null, () =>
    logClientError(
      AUTH_TOKEN_GETTER_NOT_READY,
      new Error(`Sign-in was not ready after ${AUTH_TOKEN_GETTER_WAIT_MS} ms; the request goes out without a token`),
    ),
  );
}

// ---------------------------------------------------------------------------
// AUTH HEADER INVARIANT (browser path) — read before changing this strategy.
//
// Browser -> API calls send the Clerk JWT in `Authorization` (there is no Cloud Run
// IAM hop on the client path, so no header collision). This is the ONLY thing the
// browser wrapper does differently from the server one: every endpoint lives in
// @lifting-logbook/api-client; this module just supplies the strategy below. The
// SERVER path uses a different header (X-Clerk-Authorization) — see lib/api.ts.
// See CONTRIBUTING.md -> API auth headers.
// ---------------------------------------------------------------------------
async function getClientAuthHeaders(): Promise<Record<string, string>> {
  const devToken = getDevToken();
  if (devToken) return { Authorization: `Bearer ${devToken}` };
  const getToken = await waitForTokenGetter();
  if (getToken) {
    // Bounded via withTimeout — same bound as the server path in lib/api.ts. Clerk's
    // getToken() has no native AbortSignal/timeout option of its own, so this has to be
    // hand-rolled; see with-timeout.ts for the mechanism and CLERK_TOKEN_TIMEOUT_MS (#933).
    const token = await withTimeout(
      (async (): Promise<string | null> => {
        try {
          return await getToken();
        } catch (e) {
          console.error('[getClientAuthHeaders] Clerk token acquisition failed:', e);
          return null;
        }
      })(),
      CLERK_TOKEN_TIMEOUT_MS,
      null,
      () => console.warn('[getClientAuthHeaders] Clerk token acquisition timed out — proceeding unauthenticated'),
    );
    if (token) return { Authorization: `Bearer ${token}` };
  }
  return {};
}

const client = createApiClient({
  baseUrl: getApiUrl,
  getAuthHeaders: getClientAuthHeaders,
  // A response that breaks its schema is reported here once, by route and field, whichever form
  // made the call: logClientError skips the same error when a caller's catch passes it on
  // (#1695). Never the response itself: it can carry the lifter's notes.
  onInvalidResponse: (error) =>
    logClientError(INVALID_API_RESPONSE, error, { route: error.route, field: error.field }),
});

// Endpoints are defined once in @lifting-logbook/api-client. This module is a thin
// wrapper that binds them to the browser auth strategy above and re-exports the
// subset of write operations invoked from Client Components.
export const {
  fetchTimerSettings,
  putTimerSettings,
  createLiftRecord,
  updateLiftRecord,
  deleteLiftRecord,
  rescheduleWorkout,
  // The macrocycle dashboard's Change length, with its dry run (#2726).
  changeMacrocycleLength,
  skipWorkout,
  unskipWorkout,
  // Finish workout and End workout mark the workout ended (#2851).
  endWorkout,
  recordBodyWeight,
  deleteBodyWeight,
  // The weigh-ins, read when History's Measurements tab first opens rather than with the page (#1681).
  fetchBodyWeights,
  // A read the lifter starts from the Body weight tab, of notes the page didn't load (#1630).
  fetchBodyWeightNoteCandidates,
  recordBodyWeights,
  // History > Measurements (#1866).
  recordMeasurements,
  deleteMeasurement,
  fetchBodyFatHistory,
  // The age the Jackson-Pollock method needs, read when History offers it, and the Physique
  // settings, saved from Settings > Physique (#2276).
  fetchPhysiqueSettings,
  updatePhysiqueSettings,
  // Settings > Equipment and onboarding (#2287).
  putEquipment,
  // The next-macrocycle form picks a new focus block's lifts from it, and the logger orders its
  // Add a lift list by it (#2289).
  fetchEquipment,
  upsertLiftOverride,
  patchLiftMetadata,
  // Read back just before a swap is saved over a lift's list, as a stale page could erase an edit (#2288).
  fetchAllLiftMetadata,
  deleteLiftOverride,
  importLiftRecords,
  previewImport,
  // A read, but of the file the user is importing, which only the browser has (#1256).
  assignImport,
  // What overwriting stored history would remove, for the Assign step (#1182).
  fetchOverwriteCounts,
  fetchOverwriteRangeCounts,
  // Sends the file the user is importing to the LLM suggestions route, once they say yes (#1174).
  suggestImport,
  commitImport,
  dryRunImport,
  undoImport,
  fetchGoogleSheetWorkbook,
  // A read, but the browser has to receive it to save it (#947).
  downloadDataExport,
  // Settings > Data (#1310): the filtered sets download, whose macrocycle filter follows the
  // program picked on the page, and Clear data with its backups, which the page re-reads after
  // each change.
  fetchMacrocycles,
  fetchLiftRecordExportParts,
  downloadLiftRecordExport,
  fetchTrainingDataCounts,
  clearTrainingData,
  fetchSnapshots,
  restoreSnapshot,
  deleteSnapshot,
  fetchSnapshotLiftRecordParts,
  // Settings > Data > Google Sheet (#1433).
  fetchGoogleSheetLink,
  authorizeGoogleSheet,
  createGoogleSheetSpreadsheet,
  unlinkGoogleSheet,
  syncGoogleSheet,
  downloadSnapshotLiftRecords,
  createCustomLift,
  // Keep on the Supplements detail panel saves a suggested store search as the item's link (#1376).
  updateSupplementItem,
  // The Add/Edit supplement form (#1409).
  createSupplementItem,
  removeSupplementItem,
  fetchSupplementCatalog,
  // Tiers 2 and 3 of the form's suggestions (#1381).
  fetchSupplementLabelLookup,
  fetchSupplementAiSuggestion,
  // Edit stack mode's bulk bar and Start (#1410).
  moveSupplementDoses,
  setSupplementStatus,
  createSupplementMix,
  // Adds items to an existing mix (#2314).
  addToSupplementMix,
  splitSupplementMix,
  // Import from Google Sheets (#1379).
  fetchSupplementSheet,
  importSupplements,
  // The bulk bar's Remove, in one write (#1414).
  removeSupplementItems,
  // Replace with… and Edit days (#1411).
  updateSupplementSettings,
  // The History dialog reads the log and the stack as of a date, and restores (#1378).
  restoreSupplementItem,
  fetchSupplementChanges,
  fetchSupplementsAsOf,
  // Read, not just a write — but the 409 self-heal path needs to refetch the
  // live custom-lift list client-side (a stale/absent local copy otherwise
  // dead-ends the user with no way to recover short of a page reload; #911).
  fetchCustomLifts,
  // The logger reads its lifts' modifications client-side, all in one request (#1242), so a
  // stale toggle can refresh one lift without a reload (#1152).
  fetchLiftModifications,
  fetchLiftModificationsByLift,
  createLiftModification,
  // The lift editor edits a lift's modifications and their own maxes (#1153), reading them
  // client-side the way the logger does.
  updateLiftModification,
  fetchModificationMaxes,
  putModificationMax,
  // The logger's Swap, + Lift and + Group read these when one opens (#1579, #1744), so a workout
  // that changes nothing never reads them.
  fetchLiftCatalog,
  fetchBarbellComplexes,
  // Settings → Groups edits the lifter's complexes (#1495) and saved groups (#1742).
  createBarbellComplex,
  updateBarbellComplex,
  deleteBarbellComplex,
  createSavedGroup,
  updateSavedGroup,
  deleteSavedGroup,
  // The logger's + Group lists saved groups when it opens, and pairs lifts for every Day N of the
  // program, which its Ungroup can delete (#1744).
  fetchSavedGroups,
  // The program editor's Proposed additions section, and the read-only lists under My Programs (#2854).
  fetchProposedAdditions,
  createProposedAddition,
  updateProposedAddition,
  deleteProposedAddition,
  createProgramDayGroup,
  deleteProgramDayGroup,
  // Settings → Phases edits the lifter's diet and training phase stretches (#1563), and re-reads
  // them after an add or a refusal, since the API may have ended or holds a stretch it didn't list.
  fetchPhaseStretches,
  createPhaseStretch,
  updatePhaseStretch,
  deletePhaseStretch,
  // The lift aliases settings page removes an alias imports remember (#1574).
  deleteLiftAlias,
  // Reads too: focus block status depends on the user's calendar day (`?today=`), which
  // only the browser knows (ADR-039 §5), so the focus setup page (#1057) and the calendar
  // page (#1059) load them client-side.
  fetchFocusBlocks,
  fetchFocusBlockSummary,
  fetchFocusSettings,
  fetchFocusPlan,
  updateFocusBlock,
  reorderFocusBlocks,
  updateFocusSettings,
  saveFocusDayState,
  // Non-cycle workouts (#1184): the reference read follows the lift picked on the page.
  createNonCycleWorkout,
  deleteNonCycleWorkout,
  fetchNonCycleReference,
  // Moves a non-cycle workout or another macrocycle's workout into the current macrocycle, and
  // lists the workouts that could move (#2790).
  attachWorkout,
  fetchAttachableWorkouts,
  // The offer to set up a missing training max (#1246) reads its list and writes maxes and
  // "Don't ask again" from the settings page, the workout logger and the import result.
  fetchMissingTrainingMaxes,
  updateTrainingMaxes,
  // Finish workout's max reset reads the maxes back after a failed write, to tell whether it
  // landed before undoing its holds (#1580).
  fetchTrainingMaxes,
  dismissMissingTrainingMax,
  undismissMissingTrainingMax,
  // /macrocycle and the dashboard's Next macrocycle card share one form (#2317). It previews the
  // maxes, then ends the current macrocycle and starts the next on any program in one request,
  // naming the macrocycles it ends so the API refuses a request from a stale page.
  getNextMacrocycle,
  startNextMacrocycle,
  // Its Program step lists the lifter's custom programs, read when the step opens (#2368).
  fetchCustomPrograms,
  // The next-macrocycle form's focus and goals steps (#2318).
  fetchProgramSpec,
  fetchStrengthGoals,
  upsertStrengthGoal,
  deleteStrengthGoal,
  fetchLatestBodyWeight,
} = client;

const FOCUS_BLOCK_CREATE = 'POST /focus/blocks';

/**
 * Creates a focus block with one idempotency key per intended block (#2404), so a create that
 * reaches the API twice stores one block. The browser can send it twice by itself, when a reused
 * connection closes before any answer, and the lifter can by trying again after a failed save.
 * The key is made here, not by each caller, because the focus page, the next-macrocycle form and
 * the calendar all create blocks.
 */
export function createFocusBlock(body: CreateFocusBlockRequest, today: string): Promise<FocusBlockResponse> {
  return sendWithIdempotencyKey([FOCUS_BLOCK_CREATE, body], (key) => client.createFocusBlock(body, today, key));
}

/**
 * Deletes a focus block, and drops the keys of failed creates: one of them may have stored the
 * block just deleted, and its key would answer a new create with that block instead of storing one.
 */
export async function deleteFocusBlock(id: string): Promise<void> {
  await client.deleteFocusBlock(id);
  forgetIdempotencyKeysOf(FOCUS_BLOCK_CREATE);
}
