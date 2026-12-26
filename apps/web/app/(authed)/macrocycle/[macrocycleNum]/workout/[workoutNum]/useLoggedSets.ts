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
  queuedChangesByRecord,
  queuedLoggedSet,
  queuedRecordId,
  readOutbox,
  subscribeOutbox,
} from '@/lib/setOutbox';
import type { LiftRecordResponse } from '@lifting-logbook/types';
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
  const ours = readOutbox().filter((q) => isQueuedFor(q, workout));
  // A set deleted while it waits reads as not logged.
  const queued = ours.filter((q) => !q.deleted);
  const byId = new Map(queued.map((q) => [queuedRecordId(q.id), q]));
  // A change to a set the server has, kept until it's sent (#2897), shows over the stored set.
  const changes = queuedChangesByRecord(ours);
  const next = new Map(prev);
  for (const [key, set] of prev) {
    if (queuedIdOf(set.id) === null) {
      const change = changes.get(set.id);
      if (change?.deleted) next.delete(key);
      else if (change) next.set(key, queuedLoggedSet(change));
      continue;
    }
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

/**
 * `prev` with the queued set shown as `queuedId` replaced by the set the server stored. Sent from
 * another tab, the queue's change can come first and take the queued set out; the stored set then
 * goes where the record says, unless a set is logged there.
 */
function withSentSet(
  prev: ReadonlyMap<string, LoggedSet>,
  { id: queuedId, record, macrocycleId }: { id: string; record: LiftRecordResponse; macrocycleId?: string | undefined },
  workout: DraftWorkout,
) {
  const id = queuedRecordId(queuedId);
  const entry = [...prev].find(([, set]) => set.id === id);
  if (entry) return new Map(prev).set(entry[0], record);
  // By macrocycle id where both have one, as a set renumbered on its resend keeps its id.
  const sameMacrocycle =
    macrocycleId !== undefined && workout.macrocycleId !== undefined
      ? macrocycleId === workout.macrocycleId
      : record.macrocycleNum === workout.macrocycleNum;
  const ours = record.program === workout.program && sameMacrocycle && record.workoutNum === workout.workoutNum;
  const key = setKey(record, record.setNum);
  return ours && !prev.has(key) ? new Map(prev).set(key, record) : prev;
}

/**
 * The workout's logged sets by `setKey`, and the one being edited. With `workout`, sets queued for
 * it (#2878) show as logged until they're sent, then as the sets the server stored.
 */
export function useLoggedSets(lifts: readonly LiftData[], workout: DraftWorkout) {
  const [loggedSets, setLoggedSets] = useState<ReadonlyMap<string, LoggedSet>>(() => initialLoggedSets(lifts));
  // Sets deleted here (#1996): a refresh that read the workout before the delete would bring them
  // back, so they stay out until logged again.
  const deletedKeys = useRef(new Set<string>());
  // A day override refreshes the page in place (#1579), bringing a swapped-in lift's logged sets.
  useEffect(() => {
    setLoggedSets((prev) => {
      const next = withExistingSets(prev, lifts);
      if (next === prev) return next;
      const kept = new Map(next);
      for (const key of deletedKeys.current) kept.delete(key);
      // A set the refresh brings whose change waits in the queue (#2897), as after a reload or a
      // change made in another tab: a kept delete keeps it out, a kept edit shows over it.
      const changes = queuedChangesByRecord(readOutbox());
      for (const [key, set] of next) {
        const change = prev.has(key) ? undefined : changes.get(set.id);
        if (change?.deleted) kept.delete(key);
        else if (change) kept.set(key, queuedLoggedSet(change));
      }
      return kept;
    });
  }, [lifts]);
  // Its parts, so the effect below runs again only when the workout itself changes.
  const { program, macrocycleNum, macrocycleId, workoutNum } = workout;
  useEffect(() => {
    const place = { program, macrocycleNum, macrocycleId, workoutNum };
    setLoggedSets((prev) => withQueuedSets(prev, place));
    return subscribeOutbox((event) => {
      // A sent set swaps first; the queue's change that follows then finds nothing to remove.
      if (event.type === 'sent') setLoggedSets((prev) => withSentSet(prev, event, place));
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
    /**
     * The sets an answered max reset held (#2790): a lifter who stays on the workout and then
     * finishes it isn't asked about them again.
     */
    held(recordIds: readonly string[]) {
      if (recordIds.length === 0) return;
      const ids = new Set(recordIds);
      setLoggedSets((prev) => {
        const next = new Map(prev);
        for (const [key, set] of prev) if (ids.has(set.id)) next.set(key, { ...set, holdsMax: true });
        return next;
      });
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
