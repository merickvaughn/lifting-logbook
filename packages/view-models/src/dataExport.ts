// Settings > Data's downloads, shared by web and mobile (#3233): file names, the sets filter and
// what each download says when it fails; Clear training data and its backups (#3234); and the
// Google Sheet link's words, notices and failures (#3235). Moved from
// apps/web/app/(authed)/settings/data/.

import type {
  DataSnapshotSummary,
  GoogleSheetLinkView,
  LiftRecordExportPartsResponse,
  LiftRecordExportQuery,
  MacrocycleSummaryResponse,
  TrainingDataCounts,
} from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';

/** The whole-logbook download's file name, dated `day` (`YYYY-MM-DD`) (#947). */
export function dataExportFileName(day: string): string {
  return `lifting-logbook-export-${day}.zip`;
}

/**
 * One part of a sets download's file name; a backup's sets start with `prefix` (#1308, #1310).
 * The same name as core's `liftRecordExportFileName`, which the API sends, written out here
 * because `@lifting-logbook/core/csv` loads csv-parse, which needs a global `Buffer` the phone
 * doesn't have (#1618). `dataExport.test.ts` checks the two stay the same.
 */
export function setsPartFileName(day: string, part: number, parts: number, prefix = ''): string {
  return `${prefix}lift-records-${day}${parts > 1 ? `-part-${part}-of-${parts}` : ''}.csv`;
}

/** A piece of text about the zip: plain words, or a file or folder name shown as code. */
export type DataExportTextPart = string | { code: string };

/** What the zip holds, one entry per file, as Settings > Data lists it on web and mobile. */
export const DATA_EXPORT_CONTENTS: readonly (readonly DataExportTextPart[])[] = [
  [
    { code: 'custom-lifts.csv' },
    ' has the lifts you added. Upload it first: the other files name these lifts, and find them only once your account has them.',
  ],
  [
    { code: 'lift-records.csv' },
    ' has every set you logged, in every program. A long history is split into numbered parts, which you upload oldest first.',
  ],
  [
    { code: 'training-maxes.csv' },
    ', ',
    { code: 'strength-goals.csv' },
    ' and ',
    { code: 'program-spec.csv' },
    ' cover your active program. Any other program has its own folder under ',
    { code: 'other-programs' },
    '.',
  ],
  [
    { code: 'day-groups.csv' },
    ", beside a program's other files, has the supersets and circuits you made for every week of one of its days. Upload it after that program's spec, so its days exist.",
  ],
  [{ code: 'complexes.csv' }, ' has your barbell complexes. Upload it before a program that plans one, so the program finds them.'],
  [{ code: 'groups.csv' }, ' has your saved supersets and circuits.'],
  [{ code: 'equipment.csv' }, " has the equipment you ticked. It's left out if you haven't saved a list."],
  [
    { code: 'logbook.json' },
    " is the complete record. Importing doesn't read it, so it's the only copy of what the CSV files leave out, such as a custom program's name and description.",
  ],
];

/** Said under the list: what importing the zip doesn't bring back. */
export const DATA_EXPORT_NOT_IMPORTED: readonly DataExportTextPart[] = [
  'Your supplements and focus blocks are only in ',
  { code: 'logbook.json' },
  ", so importing doesn't bring them back. On a new account, add them again by hand.",
];

/** The MIME types the files are handed on with: the share sheet offers apps by them. */
export const DATA_EXPORT_MIME_TYPE = 'application/zip';
export const SETS_EXPORT_MIME_TYPE = 'text/csv';

/** What the whole-logbook download says when it doesn't finish. */
export const DATA_EXPORT_MESSAGES = {
  /**
   * The API refuses a second download while one is being built (#1188). Said in the past tense,
   * so it still reads true after that other download has finished (#1869).
   */
  busy: 'Another download, perhaps in another tab, was still being prepared, so this one didn’t start. Check your downloads, or try again in a minute.',
  timedOut: 'Your download took too long, so nothing was saved. Please try again in a moment.',
  failed: 'Failed to download your data.',
} as const;

/** True when the API refused the download because another is being built (429). Read by shape. */
function isExportBusy(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 429;
}

/**
 * What a failed Settings > Data request shows: the timeout's own words, else the error's message,
 * else `fallback`. A client's own text for a timeout is about an aborted operation. Unlike
 * `writeFailure`, which shows the API's message only for codes written for the lifter, this shows
 * any message, as Settings > Data always has.
 */
export function failureMessage(err: unknown, timedOut: string, fallback: string): string {
  if (err instanceof Error && err.name === 'TimeoutError') return timedOut;
  return err instanceof Error && err.message ? err.message : fallback;
}

/** What the whole-logbook download shows when it fails. */
export function dataExportFailure(err: unknown): string {
  if (isExportBusy(err)) return DATA_EXPORT_MESSAGES.busy;
  return failureMessage(err, DATA_EXPORT_MESSAGES.timedOut, DATA_EXPORT_MESSAGES.failed);
}

/** A macrocycle as the sets filter lists it. */
export function macrocycleLabel(m: MacrocycleSummaryResponse): string {
  return `Macrocycle ${m.macrocycleNum}, from ${m.startDate}${m.endDate ? ` to ${m.endDate}` : ''}`;
}

/** The sets filter's choices; an empty string is "all". */
export type SetsFilterChoice = { program: string; macrocycle: string; from: string; to: string };

/** Whether the chosen program has macrocycles to filter by: one is chosen, and it's not non-cycle. */
export function programHasMacrocycles(program: string): boolean {
  return program !== '' && program !== NON_CYCLE_PROGRAM;
}

/** The query a filter choice sends: only what's chosen, and a macrocycle only with its program. */
export function setsExportQuery({ program, macrocycle, from, to }: SetsFilterChoice): LiftRecordExportQuery {
  return {
    ...(program && { program }),
    ...(programHasMacrocycles(program) && macrocycle && { macrocycle }),
    ...(from && { from }),
    ...(to && { to }),
  };
}

/** How many sets a listing found, and in how many parts: "1,204 sets in 2 parts." */
export function setsListingSummary(listing: LiftRecordExportPartsResponse): string {
  const n = listing.parts.length;
  return `${listing.rows.toLocaleString()} ${listing.rows === 1 ? 'set' : 'sets'}${n > 1 ? ` in ${n} parts` : ''}.`;
}

/** Said under the summary when a listing has more than one part. */
export const SETS_PARTS_ORDER =
  "They're split between macrocycles so each part fits the importer. Upload them on the Import page in this order, oldest first.";

/** A part's download button. */
export function setsPartButtonLabel(part: number, parts: number): string {
  return parts > 1 ? `Download part ${part} of ${parts}` : 'Download sets';
}

/** What a part holds: "2024-01-01 to 2024-03-31, 512 sets". */
export function setsPartRange(p: LiftRecordExportPartsResponse['parts'][number]): string {
  return `${p.from} to ${p.to}, ${p.rows.toLocaleString()} ${p.rows === 1 ? 'set' : 'sets'}`;
}

/** What a part's download shows when it fails. */
export function setsPartFailure(err: unknown): string {
  return failureMessage(
    err,
    'This download took too long, so nothing was saved. Please try again in a moment.',
    'Couldn’t download these sets. Please try again.',
  );
}

/** What Find sets shows when listing fails. */
export function setsFindFailure(err: unknown): string {
  return failureMessage(err, 'Finding your sets took too long. Please try again in a moment.', 'Couldn’t find your sets. Please try again.');
}

// Clear training data and its backups (#1309, #1310, #2742), shared by web and mobile (#3234).

/** What each count is, in the order the lifter reads them: [one, many]. */
const TRAINING_DATA_COUNT_LABELS: Record<keyof TrainingDataCounts, readonly [one: string, many: string]> = {
  liftRecords: ['logged set', 'logged sets'],
  macrocycles: ['macrocycle', 'macrocycles'],
  macrocycleDashboards: ['program dashboard', 'program dashboards'],
  macrocycleScheduledWorkouts: ['scheduled workout', 'scheduled workouts'],
  trainingMaxes: ['training max', 'training maxes'],
  trainingMaxHistory: ['training max change', 'training max changes'],
  liftModificationMaxes: ['modification max', 'modification maxes'],
  workoutDateOverrides: ['moved workout', 'moved workouts'],
  workoutSkipOverrides: ['skipped workout', 'skipped workouts'],
  workoutLiftOverrides: ['lift change in a workout', 'lift changes in workouts'],
  workoutEndMarks: ['finished or ended workout', 'finished or ended workouts'],
  focusDayStates: ['focus day in progress', 'focus days in progress'],
  importBatches: ['import you could undo', 'imports you could undo'],
};

const COUNT_KEYS = Object.keys(TRAINING_DATA_COUNT_LABELS) as (keyof TrainingDataCounts)[];

/** How many rows the counts add up to. */
export function trainingDataTotal(counts: TrainingDataCounts): number {
  return COUNT_KEYS.reduce((n, key) => n + counts[key], 0);
}

/** "1,203 rows", "1 row". */
function rowsLabel(n: number): string {
  return `${n.toLocaleString()} ${n === 1 ? 'row' : 'rows'}`;
}

function counted(counts: TrainingDataCounts, key: keyof TrainingDataCounts): string {
  return `${counts[key].toLocaleString()} ${TRAINING_DATA_COUNT_LABELS[key][counts[key] === 1 ? 0 : 1]}`;
}

/** What a clear would remove, one line per kind that has rows: "1,200 logged sets". */
export function trainingDataCountLines(counts: TrainingDataCounts): string[] {
  return COUNT_KEYS.filter((key) => counts[key] > 0).map((key) => counted(counts, key));
}

/** A backup's day, in the reader's locale: "November 1, 2026". */
function backupDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

/**
 * When a backup was made: the day, plus the time when another listed backup was made the same
 * day, so two backups read differently on screen and in their buttons' names (#2409, #2742).
 */
export function backupMadeAt(snapshot: DataSnapshotSummary, all: readonly DataSnapshotSummary[]): string {
  const when = backupDay(snapshot.createdAt);
  const sameDay = all.some((s) => s.id !== snapshot.id && backupDay(s.createdAt) === when);
  if (!sameDay) return when;
  const time = new Date(snapshot.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${when} at ${time}`;
}

/**
 * The kinds a lifter knows a backup by; the rest are counted together (#2742). Finished workouts
 * are named too, so a restore says they came back in the words Clear data used (#2931).
 */
const NAMED_KEYS: (keyof TrainingDataCounts)[] = ['liftRecords', 'macrocycles', 'trainingMaxes', 'workoutEndMarks'];

/** What a backup holds: its sets, macrocycles, training maxes and finished workouts, then the other rows' total. */
export function backupHolds(counts: TrainingDataCounts): string {
  const parts = NAMED_KEYS.filter((key) => counts[key] > 0).map((key) => counted(counts, key));
  const rest = trainingDataTotal(counts) - NAMED_KEYS.reduce((n, key) => n + counts[key], 0);
  if (rest > 0) parts.push(parts.length > 0 ? `${rest.toLocaleString()} other ${rest === 1 ? 'row' : 'rows'}` : rowsLabel(rest));
  if (parts.length === 0) return rowsLabel(0);
  const [last = ''] = parts.slice(-1);
  return parts.length === 1 ? last : `${parts.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * What a backup is, as its row says it. An import's overwrite backup can't be restored here: that
 * would put the history back beside the import that replaced it, so undoing the import does (#1182).
 */
export function backupDescription(snapshot: DataSnapshotSummary, all: readonly DataSnapshotSummary[]): string {
  const when = backupMadeAt(snapshot, all);
  const kept = `Kept until ${backupDay(snapshot.expiresAt)}.`;
  return snapshot.kind === 'overwrite'
    ? `From an import that replaced stored history on ${when}: ${backupHolds(snapshot.counts)}. Undo that import from History’s Macrocycles tab to put it back. ${kept}`
    : `From clearing your data on ${when}: ${backupHolds(snapshot.counts)}. ${kept}`;
}

/** The question asked before a backup is deleted. */
export function deleteBackupQuestion(snapshot: DataSnapshotSummary): string {
  return snapshot.kind === 'overwrite'
    ? `Delete the backup from ${backupDay(snapshot.createdAt)}? The import that replaced this history can’t be undone after that, and this can’t be undone.`
    : `Delete the backup from ${backupDay(snapshot.createdAt)}? This can’t be undone.`;
}

/** What Clear training data and the backups say, on web and mobile. */
export const TRAINING_DATA_TEXT = {
  intro:
    'Removes your logged sets, macrocycles, training maxes, the record of the workouts you finished or ended, and workout changes, so you can start again or import a clean history. Your setup stays: custom programs and lifts, lift settings and modifications, body weight, strength goals, focus blocks and settings.',
  nothingToClear: 'There’s nothing to clear: no sets, macrocycles or training maxes are stored.',
  backupKept:
    'A backup is saved first and kept for 30 days. Until then you can restore it or download its sets under Backups below. After 30 days it\'s deleted for good.',
  noBackups: 'No backups. Clearing your training data saves one here for 30 days.',
  // What the API's restoreSnapshot does: insertMissing only, so nothing logged since is replaced (#2742).
  restoreAdds: 'Restoring a backup adds its training back alongside anything you’ve logged since, and replaces none of it.',
  backupDeleted: 'Backup deleted.',
  countTimedOut: 'Counting your training data took too long, so nothing was cleared. Please try again in a moment.',
  countFailed: 'Couldn’t count your training data. Please try again.',
  clearFailed: 'Couldn’t clear your training data. Please try again.',
  restoreFailed: 'Couldn’t restore this backup. Please try again.',
  deleteFailed: 'Couldn’t delete this backup. Please try again.',
  partsTimedOut: 'Reading this backup’s sets took too long. Please try again in a moment.',
  partsFailed: 'Couldn’t read this backup’s sets. Please try again.',
} as const;

/** The confirmation's heading and button: "Clear 1,204 rows". */
export function clearRowsLabel(counts: TrainingDataCounts): string {
  return `Clear ${rowsLabel(trainingDataTotal(counts))}`;
}

/** What a finished clear says. */
export function clearedMessage(snapshot: Pick<DataSnapshotSummary, 'counts' | 'expiresAt'>): string {
  return `Cleared ${rowsLabel(trainingDataTotal(snapshot.counts))}. The backup is kept until ${backupDay(snapshot.expiresAt)}.`;
}

/**
 * What a restore says, in three pieces so the web can make `place` a link to History. A backup
 * leaves the list once restored, so it says why (#2409).
 */
export function restoredMessage(restored: TrainingDataCounts): { before: string; place: string; after: string } {
  return {
    before: `Restored ${backupHolds(restored)}. A backup can be restored once, so it’s no longer listed below. Your training is back in `,
    place: 'History',
    after: '.',
  };
}

/**
 * What a failed clear, restore or delete shows. The server's own failures say whether anything
 * changed. When the client stops waiting, the server may still finish, so the lifter is told to
 * check first.
 */
export function trainingDataWriteFailure(err: unknown, fallback: string): string {
  return failureMessage(
    err,
    'No answer came back in time, so this may or may not have finished. Check your backups below before trying again.',
    fallback,
  );
}

/**
 * The current counts a `counts-changed` refusal (409) carries: something was stored or removed
 * since the counts were read, so the confirmation shows these instead. Read by shape, so any
 * client's error works.
 */
export function countsChangedCounts(err: unknown): TrainingDataCounts | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const { code, body } = err as { code?: unknown; body?: { counts?: unknown } | null };
  if (code !== 'counts-changed') return undefined;
  const counts = body?.counts;
  return isTrainingDataCounts(counts) ? counts : undefined;
}

/** Whether a value has every count as a number, so a malformed body never shows "Clear NaN rows". */
function isTrainingDataCounts(value: unknown): value is TrainingDataCounts {
  if (typeof value !== 'object' || value === null) return false;
  return COUNT_KEYS.every((key) => typeof (value as Record<string, unknown>)[key] === 'number');
}

// The Google Sheet link (#1433, ADR-047), shared by web and mobile (#3235). Moved from
// apps/web/app/(authed)/settings/data/googleSheetNotice.ts and GoogleSheet.tsx.

/**
 * What the web's start and callback routes tell Settings > Data about a link attempt, as a
 * `?google_sheet=` value. It's a fixed code, never anything Google sent, so it's safe to put in a
 * URL and to show.
 */
export const GOOGLE_SHEET_NOTICES = {
  linked: 'Your Google Sheet is linked.',
  denied: 'Google access wasn’t granted, so nothing was linked.',
  scope: 'Google access to the sheet wasn’t granted. Link again and allow access to files this app creates.',
  expired: 'That link attempt expired or isn’t yours. Link again.',
  signin: 'Your session ended before linking finished. Sign in again, then link again.',
  failed: 'Google couldn’t finish linking your sheet. Try again in a moment.',
  unstarted: 'Linking couldn’t start. Try again in a moment.',
} as const;

export type GoogleSheetNoticeCode = keyof typeof GOOGLE_SHEET_NOTICES;

export const GOOGLE_SHEET_NOTICE_PARAM = 'google_sheet';

/**
 * The web route the app opens to link a sheet (#3235): it starts linking under the browser's own
 * session, which Google's return to the web's callback needs, and sends the browser to Google.
 */
export const GOOGLE_SHEET_START_PATH = '/settings/data/google-sheet/start';

export function isGoogleSheetNotice(value: unknown): value is GoogleSheetNoticeCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(GOOGLE_SHEET_NOTICES, value);
}

/** The API's own error name for a failed call: its Nest exceptions carry it as `error`, not `code`. */
export function googleSheetErrorName(err: unknown): string | undefined {
  const name = (err as { body?: { error?: unknown } } | null)?.body?.error;
  return typeof name === 'string' ? name : undefined;
}

/** Where Google lets the lifter remove this app's access, named when Unlink couldn't revoke it. */
export const GOOGLE_PERMISSIONS_URL = 'https://myaccount.google.com/permissions';

/** What the Google Sheet section says, on web and mobile. */
export const GOOGLE_SHEET_TEXT = {
  linkedIntro: 'Your supplements are mirrored to a sheet in your Google Drive.',
  unlinkedIntro: 'Mirror your supplements to a Google Sheet in your own Drive. This app can only open files it creates.',
  notSynced: 'Not synced yet.',
  syncFailed: 'Last sync failed.',
  sheetMissing: 'The sheet was deleted or can’t be found.',
  needsRelink: 'Google access was removed. Link again.',
  created: 'New sheet created.',
  syncStarted: 'Sync started. Your sheet updates in a minute or so.',
  unlinked: 'Unlinked.',
  revokeFailed: 'Your sheet is unlinked, but Google didn’t confirm removing access. You can remove it at ',
  timedOut: 'No answer came back in time. Check the link below, then try again.',
  startFailed: 'Couldn’t start linking. Please try again.',
  createFailed: 'Couldn’t create a new sheet. Please try again.',
  syncFailedToStart: 'Couldn’t start a sync. Please try again.',
  unlinkFailed: 'Couldn’t unlink your sheet. Please try again.',
} as const;

/**
 * API errors that say what state the link is really in (Sync now's 409s, #1444): the section
 * switches to that state's view and says so in fixed words.
 */
const LINK_STATE_ERRORS: Record<string, { status: GoogleSheetLinkView['status']; copy: string }> = {
  'google-sheet-not-linked': { status: 'unlinked', copy: 'No sheet is linked.' },
  'google-sheet-needs-relink': { status: 'needs_relink', copy: GOOGLE_SHEET_TEXT.needsRelink },
  'google-sheet-missing': { status: 'sheet_missing', copy: GOOGLE_SHEET_TEXT.sheetMissing },
};

/**
 * What a failed Google Sheet action shows, and the link state it reveals, if any: a 409 naming the
 * link's real state, a timeout, or the action's own `fallback`.
 */
export function googleSheetFailure(err: unknown, fallback: string): { message: string; status?: GoogleSheetLinkView['status'] } {
  const name = googleSheetErrorName(err);
  const state = name !== undefined && Object.prototype.hasOwnProperty.call(LINK_STATE_ERRORS, name) ? LINK_STATE_ERRORS[name] : undefined;
  if (state) return { message: state.copy, status: state.status };
  return { message: err instanceof Error && err.name === 'TimeoutError' ? GOOGLE_SHEET_TEXT.timedOut : fallback };
}

/** The link as it is once in `status`: an unlinked one has no sheet or sync time left. */
export function googleSheetLinkIn(link: GoogleSheetLinkView, status: GoogleSheetLinkView['status']): GoogleSheetLinkView {
  return status === 'unlinked' ? { ...link, status, spreadsheetUrl: null, lastMirroredAt: null } : { ...link, status };
}

/** When the mirror last ran, as the lifter's own date and time with its time zone. */
function formatLastSynced(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

/** The line under Open your sheet: when it last synced, or that it hasn't yet. */
export function lastSyncedLine(link: GoogleSheetLinkView): string {
  return link.lastMirroredAt ? `Last synced ${formatLastSynced(link.lastMirroredAt)}.` : GOOGLE_SHEET_TEXT.notSynced;
}
