import { useEffect, useState } from 'react';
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
  // A day override refreshes the page in place (#1579), bringing a swapped-in lift's logged sets.
  useEffect(() => {
    setLoggedSets((prev) => withExistingSets(prev, lifts));
  }, [lifts]);
  const [editingSet, setEditingSet] = useState<string | null>(null);

  return {
    loggedSets,
    editingSet,
    startEdit(key: string) {
      setEditingSet(key);
    },
    logged(key: string, record: LoggedSet) {
      setLoggedSets((prev) => new Map(prev).set(key, record));
      setEditingSet(null);
    },
    /** An edit saved, or cancelled with the set as it was. */
    edited(key: string, record: LoggedSet) {
      setLoggedSets((prev) => withEditedSet(prev, key, record));
      setEditingSet(null);
    },
    /** A logged set deleted (#1996): the set reads as not logged again. */
    deleted(key: string) {
      setLoggedSets((prev) => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });
      setEditingSet(null);
    },
  };
}
