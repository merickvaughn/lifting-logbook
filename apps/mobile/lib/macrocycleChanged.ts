import type { ApiErrorCode } from '@lifting-logbook/types';

/**
 * The API codes (`checkMacrocycleId`) that say a workout's macrocycle changed since the screen read
 * it: deleted, renumbered, no longer current, or read with no id during an import (#1200). Sending
 * again carries the same stale ids, and the API's text asks to reload a page the phone doesn't
 * have, so a screen reads the workout again and says so.
 */
export const MACROCYCLE_CHANGES = [
  'macrocycle-id-required',
  'macrocycle-not-found',
  'macrocycle-moved',
  'macrocycle-not-current',
] as const satisfies readonly ApiErrorCode[];

export type MacrocycleChange = (typeof MACROCYCLE_CHANGES)[number];

const CHANGED: ReadonlySet<string> = new Set(MACROCYCLE_CHANGES);

/** Whether `err` is the API saying the workout's macrocycle changed; see {@link MACROCYCLE_CHANGES}. */
export function macrocycleChanged(err: unknown): boolean {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' && CHANGED.has(code);
}
