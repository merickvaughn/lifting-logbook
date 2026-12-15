import { useEffect, useState } from 'react';
import type { LiftModificationResponse } from '@lifting-logbook/types';
import {
  activeModifications,
  amountsToSend,
  amountsNotLogged,
  modificationIds,
  occurrenceKey,
  ownMaxFor,
  ownMaxNote,
  ownModification,
  replanLift,
  sameIds,
  startingAmount,
  startingModifications,
  toggleModification,
  withLists,
  withModificationAdded,
  type LiftData,
  type LoggedSet,
} from '@lifting-logbook/view-models';
import { fetchLiftModifications, fetchLiftModificationsByLift } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import {
  clearAmountsDraft,
  clearDraft,
  legacyLiftModificationsDraftKey,
  liftModificationsDraftKey,
  readAmountsDraft,
  readModificationsDraft,
  writeAmountsDraft,
  writeModificationsDraft,
  type DraftWorkout,
} from './workoutDraftStorage';

/**
 * Each lift's modifications and the toggles on for each lift occurrence (#1152), with the plan an
 * `own` toggle gives a lift (#1153).
 */
export function useLiftModifications({
  workout,
  lifts,
  isReadOnly,
  loggedSets,
  ownMaxes,
  bodyWeight,
}: {
  workout: DraftWorkout;
  lifts: readonly LiftData[];
  isReadOnly: boolean;
  loggedSets: ReadonlyMap<string, LoggedSet>;
  ownMaxes: Readonly<Record<string, number>> | null;
  /** The day's body weight in lbs, which a bodyweight lift's re-planned drop stages keep (#1741). */
  bodyWeight: number | null;
}) {
  const { program } = workout;
  // Each lift's modifications by lift name, read client-side so a stale toggle can refresh
  // without a reload (#1152). `null` means the fetch failed: the toggles hide and sets still log.
  // A lift is absent until its fetch returns.
  const [modificationsByLift, setModificationsByLift] = useState<
    ReadonlyMap<string, LiftModificationResponse[] | null>
  >(new Map());
  // The toggles the lifter changed, by lift occurrence. One not changed starts from a toggle saved
  // on this device since the occurrence's last log, then its last logged set, then off (`chosen`).
  const [toggled, setToggled] = useState<ReadonlyMap<string, string[]>>(new Map());
  // The amounts the lifter typed, by lift occurrence then modification id. One not typed starts
  // from an amount saved on this device since the occurrence's last log (#2293), then its last
  // logged amount, then the modification's default (#2157).
  const [typedAmounts, setTypedAmounts] = useState<ReadonlyMap<string, Readonly<Record<string, string>>>>(new Map());
  // False for the server render and the first client one, which must match it (`ownMaxFor`).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // One read for every lift in the workout (#1242), so a failure marks them all `null`. A read-only
  // workout shows no toggles, so it reads nothing.
  const liftNames = [...new Set(lifts.map((l) => l.lift))].join('\n');
  useEffect(() => {
    const names = liftNames.split('\n').filter(Boolean);
    if (isReadOnly || names.length === 0) return;
    let cancelled = false;
    fetchLiftModificationsByLift(names).then(
      (byLift) => {
        // A name missing from the response reads as a failed read, not as a lift with none.
        if (!cancelled) setModificationsByLift((prev) => withLists(prev, names, (lift) => byLift[lift] ?? null));
      },
      (err: unknown) => {
        // A string, since the beacon keeps only scalar context values.
        logClientError('fetchLiftModificationsByLift', err, { program, lifts: names.join(', ') });
        if (!cancelled) setModificationsByLift((prev) => withLists(prev, names, () => null));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isReadOnly, liftNames, program]);

  const draftKey = (lift: LiftData) => liftModificationsDraftKey(workout, lift);
  const savedAmounts = (lift: LiftData) =>
    readAmountsDraft(draftKey(lift), legacyLiftModificationsDraftKey(workout, lift)) ?? {};
  const starting = (lift: LiftData) => startingModifications(lift, readModificationsDraft(draftKey(lift)), loggedSets);
  const active = (lift: LiftData) =>
    activeModifications(modificationsByLift.get(lift.lift), toggled.get(occurrenceKey(lift)) ?? starting(lift));
  // The amount field's text for each amount-taking modification in the lift's list.
  const amounts = (lift: LiftData): Record<string, string> => {
    const typed = typedAmounts.get(occurrenceKey(lift)) ?? savedAmounts(lift);
    const shown: Record<string, string> = {};
    for (const m of modificationsByLift.get(lift.lift) ?? []) {
      if (m.takesAmount) shown[m.id] = typed[m.id] ?? startingAmount(lift, m, loggedSets);
    }
    return shown;
  };
  const own = (lift: LiftData) => ownModification(modificationsByLift.get(lift.lift), active(lift));

  return {
    modificationsByLift,
    /** The lift's list: `null` when its read failed, absent while it runs. */
    listFor: (lift: LiftData) => modificationsByLift.get(lift.lift),
    /** The ids on for the occurrence's next set. */
    active,
    /** The amount field's text by modification id, for the modifications that take one (#2157). */
    amounts,
    /** The `modificationAmounts` the occurrence's next set sends. */
    amountsToSend: (lift: LiftData) =>
      amountsToSend(modificationsByLift.get(lift.lift), active(lift), amounts(lift)),
    setAmount(lift: LiftData, id: string, value: string) {
      const key = occurrenceKey(lift);
      const typed = { ...(typedAmounts.get(key) ?? savedAmounts(lift)), [id]: value };
      setTypedAmounts((prev) => new Map(prev).set(key, typed));
      writeAmountsDraft(draftKey(lift), typed);
    },
    /** Says which max the lift, shown as `name`, planned from while an `own` toggle is on. */
    ownMaxNote: (lift: LiftData, name: string) => ownMaxNote(lift, own(lift), ownMaxes, name),
    /** The lift as it plans now, from an `own` toggle's max when one is on (#1153). */
    planned: (lift: LiftData) =>
      replanLift(lift, ownMaxFor(modificationsByLift.get(lift.lift), active(lift), ownMaxes, mounted), bodyWeight),

    /** Fetches a lift's modifications again; `null` if that fails. */
    async refresh(lift: string): Promise<LiftModificationResponse[] | null> {
      try {
        const list = await fetchLiftModifications(lift);
        setModificationsByLift((prev) => new Map(prev).set(lift, list));
        return list;
      } catch (err) {
        // The toggles already showing stay; the set's own error says it didn't log.
        logClientError('fetchLiftModifications', err, { program, lift });
        return null;
      }
    },

    toggle(lift: LiftData, id: string) {
      const ids = toggleModification(active(lift), id, modificationsByLift.get(lift.lift) ?? []);
      setToggled((prev) => new Map(prev).set(occurrenceKey(lift), ids));
      writeModificationsDraft(draftKey(lift), ids);
    },

    // A modification added mid-workout joins the lift's list and is turned on for this occurrence.
    // Both updates are functional: the create ran while the toggles stayed usable, so a toggle or a
    // refresh that landed meanwhile is built on, not undone. Strict Mode runs the toggles' updater
    // twice, and the second run reads the draft the first one wrote, so it turns the new one on
    // rather than flipping it: both runs end with it on.
    added(lift: LiftData, modification: LiftModificationResponse) {
      // A refresh that landed first may already list it, so it replaces any copy rather than doubling.
      setModificationsByLift((prev) =>
        new Map(prev).set(lift.lift, withModificationAdded(prev.get(lift.lift), modification)),
      );
      const key = occurrenceKey(lift);
      const listed = [...(modificationsByLift.get(lift.lift) ?? []), modification];
      setToggled((prev) => {
        const without = (prev.get(key) ?? starting(lift)).filter((id) => id !== modification.id);
        const ids = toggleModification(without, modification.id, listed);
        writeModificationsDraft(draftKey(lift), ids);
        return new Map(prev).set(key, ids);
      });
    },

    /**
     * A set of the occurrence was logged. It now holds the toggles and their amounts, so a reload
     * starts from it. A toggle or an amount changed while the log was in flight differs from the
     * set, and stays saved, as does an amount typed for a modification that is off.
     */
    logged(lift: LiftData, record: LoggedSet) {
      const key = draftKey(lift);
      const kept = amountsNotLogged(savedAmounts(lift), record);
      const saved = readModificationsDraft(key);
      // Clears the amounts with the toggles, so the kept ones are written back after it.
      if (saved && sameIds(saved, modificationIds(record))) clearDraft(key);
      if (Object.keys(kept).length > 0) writeAmountsDraft(key, kept);
      else clearAmountsDraft(key);
    },
  };
}
