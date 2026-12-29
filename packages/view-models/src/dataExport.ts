// Settings > Data's downloads, shared by web and mobile (#3233): file names, the sets filter and
// what each download says when it fails. Moved from apps/web/app/(authed)/settings/data/.

import type {
  LiftRecordExportPartsResponse,
  LiftRecordExportQuery,
  MacrocycleSummaryResponse,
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
