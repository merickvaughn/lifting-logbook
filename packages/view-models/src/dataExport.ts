// Settings > Data's downloads, shared by web and mobile (#3233): file names, the sets filter and
// what each download says when it fails. Moved from apps/web/app/(authed)/settings/data/.

import { liftRecordExportFileName } from '@lifting-logbook/core/csv';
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

/** One part of a sets download's file name; a backup's sets start with `prefix` (#1308, #1310). */
export function setsPartFileName(day: string, part: number, parts: number, prefix = ''): string {
  return prefix + liftRecordExportFileName(day, part, parts);
}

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
export function isExportBusy(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 429;
}

/** What a failed request shows. A client's own text for a timeout is about an aborted operation. */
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
  'They’re split between macrocycles so each part fits the importer. Upload them on the Import page in this order, oldest first.';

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
