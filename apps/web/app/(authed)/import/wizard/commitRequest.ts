import { buildTrainingMaxesCsv, excludeKeyFor } from '@lifting-logbook/view-models/import';
import { localToday } from '@/lib/calendarDay';
import type { ImportRequest, WizardContext } from './types';

/** The request a commit would send for the lifter's current Review choices. */
export function buildCommitRequest({ state, model }: WizardContext, sourceFile: File): ImportRequest {
  const { destination, previewBody, resolveLiftValue, rowLiftText, columns } = model;
  const { excludedKeys, reviewMaxes } = state;
  const deltas = previewBody?.deltas ?? [];
  if (destination === 'training-maxes' && reviewMaxes !== null) {
    // Rebuild CSV from the edited maxes list so that inline weight edits and excluded rows are
    // authoritative at commit time. The rebuilt file leaves out an excluded row and its lift's
    // older rows, so excludeKeys isn't sent on top. The rows Review doesn't list go back in, so
    // the server counts them as skipped (#1128).
    const csv = buildTrainingMaxesCsv(reviewMaxes, deltas, excludedKeys, localToday(), model.mappedMaxLifts);
    // No column overrides: this CSV has canonical headers and rows from a preview that already
    // applied them. Sending them again would rename columns twice.
    return { file: new File([csv], sourceFile.name, { type: 'text/csv' }) };
  }
  const liftOverridesRecord: Record<number, string> = {};
  // Walks the CURRENT preview's rows, so an override left over from a discarded preview is never
  // sent (#911 review, second pass), nor one for a row the lifter excluded (third pass). A row
  // with no override still goes through resolveLiftValue: its file text may differ from a known
  // name only by case, which the server's exact-case lookup rejects.
  for (const d of deltas) {
    if (d.status !== 'ambiguous' || d.rowIndex === undefined || excludedKeys.has(d.key)) continue;
    const resolved = resolveLiftValue(rowLiftText(d));
    if (resolved) liftOverridesRecord[d.rowIndex] = resolved;
  }
  // A goal file's only overrides are rows kept as custom lifts, none of them ambiguous (#1169).
  // An excluded row's stays out: if its lift was since deleted, the commit would reject it.
  if (destination === 'strength-goals') {
    for (const d of deltas) {
      const lift = d.rowIndex !== undefined ? state.liftOverrides.get(d.rowIndex) : undefined;
      if (lift && d.rowIndex !== undefined && !excludedKeys.has(d.key)) liftOverridesRecord[d.rowIndex] = lift;
    }
  }
  // A complex's delta covers all its rows, so it has no rowIndex, and its key is the complex's
  // name as is: stripping a "#2" from it would miss a complex named "Complex #2" (#1514). A
  // custom lift's delta is keyed by its name the same way (#1531), a saved group's (#1742), and a
  // program-day group's by its day and lifts (#1845), and a piece of equipment by its label (#2287).
  const wholeKey =
    destination !== null && ['complexes', 'custom-lifts', 'groups', 'day-groups', 'equipment'].includes(destination);
  const excludeKeys = deltas
    .filter((d) => excludedKeys.has(d.key))
    .map((d) => (wholeKey ? d.key : excludeKeyFor(d)));
  const overrides = columns.overridesRecord;
  return {
    file: sourceFile,
    opts: {
      overrides: Object.keys(overrides).length > 0 ? overrides : undefined,
      excludeKeys: excludeKeys.length > 0 ? excludeKeys : undefined,
      liftOverrides: Object.keys(liftOverridesRecord).length > 0 ? liftOverridesRecord : undefined,
      // A name whose rows are all excluded is left out (#1575).
      liftNames: model.mappedUnknownLifts.size > 0 ? Object.fromEntries(model.mappedUnknownLifts) : undefined,
      // Always, so a 1RM row goes to training maxes whether or not it was remapped.
      splitDest: destination === 'lift-records',
    },
  };
}

/**
 * The request for the lifter's Review choices. The commit is blocked until unresolved rows are
 * fixed, and they'd fail a dry run or the Assign call too, so those count the file around them.
 */
export function reviewRequest(ctx: WizardContext, sourceFile: File): ImportRequest {
  const request = buildCommitRequest(ctx, sourceFile);
  const unresolved = (ctx.model.previewBody?.deltas ?? []).filter(
    (d) =>
      !ctx.state.excludedKeys.has(d.key) &&
      (d.status === 'incomplete' || ctx.model.reviewCounts.needsLiftKeys.has(d.key)),
  );
  return unresolved.length > 0
    ? {
        ...request,
        opts: { ...request.opts, excludeKeys: [...(request.opts?.excludeKeys ?? []), ...unresolved.map(excludeKeyFor)] },
      }
    : request;
}
