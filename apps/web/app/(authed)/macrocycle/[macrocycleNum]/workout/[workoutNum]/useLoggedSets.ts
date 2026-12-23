import { useEffect, useRef, useState } from 'react';
import {
  initialLoggedSets,
  withEditedSet,
  withExistingSets,
  type LiftData,
  type LoggedSet,
} from '@lifting-logbook/view-models';

/** The workout's logged sets by `setKey`, and the one being edited. */
export function useLoggedSets(lifts: readonly LiftData[]) {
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
