import type { ImportError, ImportErrorCode, ImportErrorList, ImportOverwriteCounts } from '@lifting-logbook/types';

/**
 * What the import wizard reads from a refused request: the API's status, its error code and its
 * error body. Each client builds this from its own API client's error class, which this package
 * can't import (#3279); `null` for any other error.
 */
export interface ImportApiError {
  status: number;
  code?: string | undefined;
  body?: Readonly<Record<string, unknown>> | undefined;
  /**
   * The same error with `message` in place of its own, of the client's error class, to report
   * when the original message names the lifter's data (a request path naming a lift).
   */
  withMessage: (message: string) => unknown;
}

/**
 * A refused request's error list as the API sends it, counted when an older server sent no totals.
 * A copy of `importErrorListOf` in `packages/api-client/src/index.ts`, which view-models can't
 * import (#3279): retire both together with the other #928 fallbacks there.
 */
function errorListOf(body: Partial<ImportErrorList> & { errors: ImportError[] }): ImportErrorList {
  return {
    errors: body.errors,
    errorTotal: body.errorTotal ?? body.errors.length,
    errorCodes: body.errorCodes ?? [...new Set(body.errors.map((e) => e.code))],
  };
}

// The code a dry run or commit returns when its Assign breakdown no longer fits the file's rows (#1254).
const BREAKDOWN_MISMATCH = 'breakdown-mismatch';
export const MISMATCH_NOTICE =
  'Your file no longer matched these macrocycles, so they were grouped again. Check them and continue.';
// The run the lifter chose to continue can't continue any more (#1180): a macrocycle started in
// another tab, a max deleted, a run gone stale overnight. A fresh grouping makes a fresh offer.
const CONTINUE_REFUSED = 'continue-refused';
const CONTINUE_NOTICE =
  'Your training changed since these macrocycles were grouped, so continuing your last run was checked again. Check them and continue.';
/** The notices of a grouping the server refused, which Assign shows with focus on its heading. */
export const REGROUP_NOTICES: ReadonlySet<string | null> = new Set([MISMATCH_NOTICE, CONTINUE_NOTICE]);
/** A breakdown the server refused, so Assign starts again: its code, and the notice to show. */
export function regroupFor(e: ImportApiError | null): { code: string; notice: string } | null {
  if (!e) return null;
  if (e.code === BREAKDOWN_MISMATCH) return { code: BREAKDOWN_MISMATCH, notice: MISMATCH_NOTICE };
  if (e.code === CONTINUE_REFUSED) return { code: CONTINUE_REFUSED, notice: CONTINUE_NOTICE };
  return null;
}

// What the lifter confirmed replacing no longer matches what's stored (#1182): a set logged or a
// macrocycle started since. The grouping still fits the file, so Assign keeps it and asks again.
export const OVERWRITE_COUNTS_CHANGED = 'overwrite-counts-changed';
export const COUNTS_NOTICE =
  'Your stored history changed since you confirmed what to replace, so nothing was imported. Check the new counts and confirm again.';
const COUNT_FIELDS = ['sets', 'macrocycles', 'current', 'shortened'] as const;
/** The scope's counts now, from a dry run or commit refused because they changed. */
export function changedCounts(e: ImportApiError | null): ImportOverwriteCounts | null {
  if (!e || e.code !== OVERWRITE_COUNTS_CHANGED) return null;
  const counts: unknown = e.body?.['counts'];
  if (typeof counts !== 'object' || counts === null) return null;
  const read = new Map(Object.entries(counts));
  const field = (name: (typeof COUNT_FIELDS)[number]) => read.get(name);
  if (!COUNT_FIELDS.every((name) => typeof field(name) === 'number')) return null;
  return {
    sets: Number(field('sets')),
    macrocycles: Number(field('macrocycles')),
    current: Number(field('current')),
    shortened: Number(field('shortened')),
  };
}

/**
 * The per-row errors behind a refused request, or null when it carries none. The Assign step is
 * the first strict check a file meets, and its 400 names the rows with their positions in the
 * uploaded file. Showing only the top-level message leaves the lifter a bare "Validation failed"
 * with no row, field or reason to act on (#1402).
 */
export function rowErrorsFrom(e: ImportApiError | null): ImportErrorList | null {
  if (!e) return null;
  const errors: unknown = e.body?.['errors'];
  const total: unknown = e.body?.['errorTotal'];
  const codes: unknown = e.body?.['errorCodes'];
  if (!Array.isArray(errors)) return null;
  const rows = errors.filter(
    (r): r is ImportError =>
      typeof r === 'object' &&
      r !== null &&
      typeof (r as ImportError).row === 'number' &&
      typeof (r as ImportError).message === 'string',
  );
  if (rows.length === 0) return null;
  // A server from before #928 sends no total or codes; errorListOf counts them from the rows.
  return errorListOf({
    errors: rows,
    ...(typeof total === 'number' && { errorTotal: total }),
    ...(Array.isArray(codes) && { errorCodes: codes.filter((c): c is ImportErrorCode => typeof c === 'string') }),
  });
}

/** A refused commit or dry run's error list, without its `ok`, to keep in the wizard's state. */
export function withoutOk({ errors, errorTotal, errorCodes }: ImportErrorList): ImportErrorList {
  return { errors, errorTotal, errorCodes };
}
