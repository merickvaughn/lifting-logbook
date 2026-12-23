import { useEffect, useRef, useState } from 'react';
import {
  initialLoggedSets,
  setKey,
  withEditedSet,
  withExistingSets,
  type LiftData,
  type LoggedSet,
} from '@lifting-logbook/view-models';
import {
  isQueuedFor,
  queuedIdOf,
  queuedLoggedSet,
  queuedRecordId,
  readOutbox,
  subscribeOutbox,
} from '@/lib/setOutbox';
import type { DraftWorkout } from './workoutDraftStorage';

/**
 * `prev` kept in step with the queue of sets whose Log didn't reach the server (#2878): each of
 * this workout's queued sets shows as logged, under its queued id, where no set is logged yet; one
 * edited elsewhere shows as edited; and one no longer queued (discarded) reads as not logged.
 */
export function withQueuedSets(
  prev: ReadonlyMap<string, LoggedSet>,
  workout: DraftWorkout,
): ReadonlyMap<string, LoggedSet> {
  const queued = readOutbox().filter((q) => isQueuedFor(q, workout));
  const byId = new Map(queued.map((q) => [queuedRecordId(q.id), q]));
  const next = new Map(prev);
  for (const [key, set] of prev) {
    if (queuedIdOf(set.id) === null) continue;
    const q = byId.get(set.id);
    if (q) next.set(key, queuedLoggedSet(q));
    else next.delete(key);
  }
  for (const q of queued) {
    const key = setKey({ lift: q.request.lift, occurrence: q.request.occurrence }, q.request.setNum);
    if (!next.has(key)) next.set(key, queuedLoggedSet(q));
  }
  return next;
}

/** `prev` with the queued set shown as `queuedId` replaced by the set the server stored. */
function withSentSet(prev: ReadonlyMap<string, LoggedSet>, queuedId: string, record: LoggedSet) {
  const id = queuedRecordId(queuedId);
  const entry = [...prev].find(([, set]) => set.id === id);
  return entry ? new Map(prev).set(entry[0], record) : prev;
}

/**
 * The workout's logged sets by `setKey`, and the one being edited. With `workout`, sets queued for
 * it (#2878) show as logged until they're sent, then as the sets the server stored.
 */
export function useLoggedSets(lifts: readonly LiftData[], workout?: DraftWorkout) {
  const [loggedSets, setLoggedSets] = useState<ReadonlyMap<string, LoggedSet>>(() => initialLoggedSets(lifts));
  // Sets deleted here (#1996): a refresh that read the workout before the delete would bring them
  // back, so they stay out until logged again.
  const deletedKeys = useRef(new Set<string>());
  // A day override refreshes the page in place (#1579), bringing a swapped-in lift's logged sets.
  useEffect(() => {
    setLoggedSets((prev) => {
      const next = withExistingSets(prev, lifts);
      if (next === prev || deletedKeys.current.size === 0) return next;
      const kept = new Map(next);
      for (const key of deletedKeys.current) kept.delete(key);
      return kept;
    });
  }, [lifts]);
  const { program, macrocycleNum, macrocycleId, workoutNum } = workout ?? {};
  useEffect(() => {
    if (program === undefined || macrocycleNum === undefined || workoutNum === undefined) return;
    const place = { program, macrocycleNum, macrocycleId, workoutNum };
    setLoggedSets((prev) => withQueuedSets(prev, place));
    return subscribeOutbox((event) => {
      // A sent set swaps first; the queue's change that follows then finds nothing to remove.
      if (event.type === 'sent') setLoggedSets((prev) => withSentSet(prev, event.id, event.record));
      else setLoggedSets((prev) => withQueuedSets(prev, place));
    });
  }, [program, macrocycleNum, macrocycleId, workoutNum]);
  const [editingSet, setEditingSet] = useState<string | null>(null);

  /** Closes `key`'s form, not one opened on another set while this write ran (#2483). */
  const doneEditing = (key: string) => setEditingSet((open) => (open === key ? null : open));

  return {
    loggedSets,
    editingSet,
    startEdit(key: string) {
      setEditingSet(key);
    },
    logged(key: string, record: LoggedSet) {
      deletedKeys.current.delete(key);
      setLoggedSets((prev) => new Map(prev).set(key, record));
      doneEditing(key);
    },
    /** An edit saved, or cancelled with the set as it was. */
    edited(key: string, record: LoggedSet) {
      setLoggedSets((prev) => withEditedSet(prev, key, record));
      doneEditing(key);
    },
    /** A logged set deleted (#1996): the set reads as not logged again. */
    deleted(key: string) {
      deletedKeys.current.add(key);
      setLoggedSets((prev) => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });
      doneEditing(key);
    },
  };
}
