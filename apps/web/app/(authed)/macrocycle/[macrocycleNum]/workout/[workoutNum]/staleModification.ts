import { ApiClientError } from '@lifting-logbook/api-client';
import type { LiftModificationResponse } from '@lifting-logbook/types';
import { modificationsAdded } from '@lifting-logbook/view-models';

/**
 * The message for a write that sent modifications and got a 400, when the refreshed list shows one
 * of them was removed elsewhere (#1152); `null` for any other failure.
 *
 * `known` are the ids the stored set already carries, on an edit. The API accepts those even when
 * archived, and an archived one is never in the list, so they can't be what was removed.
 */
export async function staleModificationMessage(
  err: unknown,
  sent: readonly string[],
  refresh: () => Promise<LiftModificationResponse[] | null>,
  known: readonly string[] = [],
): Promise<string | null> {
  const added = modificationsAdded(sent, known);
  // A coded 400 (`macrocycle-id-required`, `one-own-modification`) has its own message, and is
  // never about a modification removed elsewhere.
  if (added.length === 0 || !(err instanceof ApiClientError) || err.status !== 400 || err.code !== undefined) {
    return null;
  }
  const live = await refresh();
  if (!live || added.every((id) => live.some((m) => m.id === id))) return null;
  return 'A modification on this set was removed. Check the toggles and log again.';
}
