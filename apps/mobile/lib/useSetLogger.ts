import { ApiClientError, type ApiClient } from '@lifting-logbook/api-client';
import { withOccurrence } from '@lifting-logbook/core';
import type { CreateLiftRecordRequest, UpdateLiftRecordRequest } from '@lifting-logbook/types';
import { parseSetEntry, setKey, type LoggedSet, type WorkingSetData } from '@lifting-logbook/view-models/logger';
import { randomUUID } from 'expo-crypto';
import { useCallback, useMemo, useRef, useState } from 'react';

import type { CurrentWorkoutView, LoggableLift } from '../workout';

/** Where a set's write stands: not sent, on its way, or refused or lost with the reason. */
export type SendState = { status: 'idle' } | { status: 'sending' } | { status: 'failed'; message: string };

/** A set's typed weight and reps, as its fields show them. */
export type SetEntryText = { weight: string; reps: string };

/** The refusals that mean the workout's macrocycle changed since it was read (`checkMacrocycleId`). */
const MACROCYCLE_CHANGED = new Set(['macrocycle-id-required', 'macrocycle-not-found', 'macrocycle-moved', 'macrocycle-not-current']);

const UNPARSED = 'Enter a weight of 0 or more and reps above 0.';

/** The workout a write is for: what its request names. */
type Workout = Pick<CurrentWorkoutView, 'program' | 'macrocycleNum' | 'macrocycleId' | 'workoutNum' | 'date' | 'bodyWeight'>;

/**
 * The workout's set writes on the phone (#3054, #3109), shared by the Workout screen and the timer
 * over it (#3110), so a set logged in one shows in the other: one hook instance, owned by the
 * screen. It holds the sets logged, edited and removed since the last read, each write's state, and
 * each Log's idempotency key. A failed write keeps its reason for a Retry; a Log retried with the
 * same values goes under the same key, so a Log whose answer was lost isn't stored twice.
 *
 * `readAgain` reads the workout again, as the screen does; `latestRead` is that read's number
 * (`useLatestRequest().latest`). The screen calls {@link SetLogger.shown} with each read's result.
 */
export function useSetLogger(client: ApiClient, readAgain: () => void, latestRead: () => number) {
  /**
   * Sets written on this screen since the last read, by `setKey`, each with the newest read sent
   * when it was stored. A read's own records replace those stored before it was sent. `null` is a
   * set removed here, which shows as still to log.
   */
  const [written, setWritten] = useState<Record<string, { record: LoggedSet | null; read: number }>>({});
  const [sends, setSends] = useState<Record<string, SendState>>({});
  /** Set when a write was refused because the workout's macrocycle changed elsewhere, until one succeeds. */
  const [changed, setChanged] = useState(false);
  /**
   * Each set's idempotency key and the request it was made for, kept across retries of that request.
   * Unlike the web's, which outlive the page (#1662), these last until the app closes (the tab
   * stays mounted): an outbox that keeps a set through that is #2809.
   */
  const keys = useRef(new Map<string, { body: string; key: string }>());
  /** The workout on screen, as the screen identifies it, so a write's answer for another is dropped. */
  const showing = useRef<string | undefined>(undefined);
  // The newest callbacks, so the writes below needn't change with them.
  const again = useRef(readAgain);
  again.current = readAgain;
  const latest = useRef(latestRead);
  latest.current = latestRead;

  const send = useCallback((key: string, state: SendState) => setSends((s) => ({ ...s, [key]: state })), []);

  /** Stores a write's answer for `key`, unless the workout on screen changed meanwhile. */
  const stored = useCallback(
    (key: string, record: LoggedSet | null) => {
      setWritten((w) => ({ ...w, [key]: { record, read: latest.current() } }));
      send(key, { status: 'idle' });
      setChanged(false);
    },
    [send],
  );

  /**
   * What every write does with a failure: a macrocycle changed elsewhere reads again and says so;
   * otherwise the API's own words, or the connection. Returns the message shown, if any.
   */
  const failed = useCallback(
    (key: string, e: unknown, fallback: string) => {
      // The workout's macrocycle changed since this screen read it (deleted, renumbered, no longer
      // current, or read with no id during an import, #1200): a resend carries the same stale ids and
      // the API's text says to reload a page the phone doesn't have. Read again and say so.
      if (e instanceof ApiClientError && typeof e.body?.code === 'string' && MACROCYCLE_CHANGED.has(e.body.code)) {
        keys.current.delete(key);
        send(key, { status: 'idle' });
        setChanged(true);
        again.current();
        return;
      }
      // The API's own words for a write it refuses; otherwise the connection. A refused request
      // stored nothing, so its key goes: a retry is a new request (one replayed under a reused key
      // would be refused again).
      const refused = e instanceof ApiClientError && e.status >= 400 && e.status < 500 && e.body?.message !== undefined;
      if (refused) keys.current.delete(key);
      send(key, { status: 'failed', message: refused ? e.message : fallback });
    },
    [send],
  );

  /**
   * Logs a set as its fields show it (`entry`, the typed values or the plan they open at). Resolves
   * true once the set is stored, so the timer can move on to the rest (#2709, #3110).
   */
  const logSet = useCallback(
    async (workout: Workout, lift: LoggableLift, set: WorkingSetData, plannedWeight: number, entry: SetEntryText): Promise<boolean> => {
      const key = setKey(lift, set.setNum);
      const parsed = parseSetEntry(entry.weight.replace(',', '.'), entry.reps);
      if (!parsed) {
        send(key, { status: 'failed', message: UNPARSED });
        return false;
      }
      const body: CreateLiftRecordRequest = {
        program: workout.program,
        macrocycleNum: workout.macrocycleNum,
        workoutNum: workout.workoutNum,
        date: workout.date,
        lift: lift.lift,
        ...withOccurrence(lift.occurrence),
        // The slot a swapped lift stands in, which the workout's first set keeps (#2288, #2533).
        ...(lift.replaces !== undefined && {
          replaces: lift.replaces,
          ...(lift.replacesOccurrence !== undefined && { replacesOccurrence: lift.replacesOccurrence }),
        }),
        setNum: set.setNum,
        weight: parsed.weight,
        reps: parsed.reps,
        // An added lift's sets move no max (#1579); a planned set says what it was offered at (#1609).
        ...(lift.added ? { holdsMax: true } : { plannedWeight }),
        // A bodyweight lift logs the added load with the body weight it took off (#1613).
        ...(lift.isBodyweightComponent && workout.bodyWeight !== null && { loggedBodyWeight: workout.bodyWeight }),
      };
      const json = JSON.stringify(body);
      const held = keys.current.get(key);
      // A key per request, from the device's secure random source (#2878).
      const idempotencyKey = held?.body === json ? held.key : randomUUID();
      keys.current.set(key, { body: json, key: idempotencyKey });
      send(key, { status: 'sending' });
      // A read may change the workout on screen while the Log is on its way; its answer is then for a
      // workout no longer shown, whose set keys can name another workout's sets.
      const at = showing.current;
      try {
        const record = await client.createLiftRecord(workout.program, body, workout.macrocycleId, idempotencyKey);
        if (showing.current !== at) return false;
        keys.current.delete(key);
        stored(key, record);
        return true;
      } catch (e) {
        if (showing.current !== at) return false;
        // The first request under this key is still running: keep the key, so Retry resends under it.
        if (e instanceof ApiClientError && e.status === 409 && e.body?.code === 'idempotency-key-in-use') {
          send(key, { status: 'failed', message: 'This set is still being logged. Try again in a moment.' });
          return false;
        }
        // The set is already stored (an earlier Log whose answer was lost, then a changed entry): the
        // controller's own 409, the only one with no code. Read the workout again, which shows it as
        // stored. Every other 409 (a busy or read-only macrocycle) stored nothing and says why.
        if (e instanceof ApiClientError && e.status === 409 && e.body?.code === undefined) {
          keys.current.delete(key);
          send(key, { status: 'idle' });
          again.current();
          return false;
        }
        failed(key, e, 'Couldn’t log this set. Check your connection and try again.');
        return false;
      }
    },
    [client, failed, send, stored],
  );

  /**
   * Saves a logged set's new weight and reps (#3109), through the web logger's PATCH. Resolves true
   * once saved, so the row can close its edit; a failure keeps the typed values with the reason.
   */
  const editSet = useCallback(
    async (workout: Workout, key: string, record: LoggedSet, entry: SetEntryText): Promise<boolean> => {
      const parsed = parseSetEntry(entry.weight.replace(',', '.'), entry.reps);
      if (!parsed) {
        send(key, { status: 'failed', message: UNPARSED });
        return false;
      }
      const changes: UpdateLiftRecordRequest = { weight: parsed.weight, reps: parsed.reps };
      send(key, { status: 'sending' });
      const at = showing.current;
      try {
        const saved = await client.updateLiftRecord(workout.program, record.id, changes, workout.macrocycleId);
        if (showing.current !== at) return false;
        stored(key, saved);
        return true;
      } catch (e) {
        if (showing.current !== at) return false;
        // Removed elsewhere since this screen read it: read again, which shows it as it now is.
        if (e instanceof ApiClientError && e.status === 404 && e.body?.code !== 'macrocycle-not-found') {
          send(key, { status: 'idle' });
          again.current();
          return true;
        }
        failed(key, e, 'Couldn’t save this set. Check your connection and try again.');
        return false;
      }
    },
    [client, failed, send, stored],
  );

  /** Removes a logged set (#3109), through the web logger's DELETE: it shows again as still to log. */
  const removeSet = useCallback(
    async (workout: Workout, key: string, record: LoggedSet): Promise<boolean> => {
      send(key, { status: 'sending' });
      const at = showing.current;
      try {
        // The client treats a set already gone as removed.
        await client.deleteLiftRecord(workout.program, record.id, workout.macrocycleId);
        if (showing.current !== at) return false;
        keys.current.delete(key);
        stored(key, null);
        return true;
      } catch (e) {
        if (showing.current !== at) return false;
        failed(key, e, 'Couldn’t remove this set. Check your connection and try again.');
        return false;
      }
    },
    [client, failed, send, stored],
  );

  /**
   * Takes a read's result, by the screen's identity for its workout, read as number `read`. The read
   * holds every set stored before it was sent, so it wins over those written here: one edited or
   * removed on the web shows as it now is. A set stored while it was on its way is kept. Another
   * workout starts clean.
   */
  const shown = useCallback((identity: string, read: number) => {
    if (identity !== showing.current) {
      showing.current = identity;
      setWritten({});
      setSends({});
      keys.current.clear();
    } else {
      setWritten((w) => Object.fromEntries(Object.entries(w).filter(([, set]) => set.read >= read)));
    }
  }, []);

  /** The set as it stands: written here since the read, else as the read has it. */
  const recordOf = useCallback(
    (key: string, existing: LoggedSet | undefined): LoggedSet | undefined => {
      const here = written[key];
      return here ? (here.record ?? undefined) : existing;
    },
    [written],
  );

  /** Clears a failed write's reason once the lifter changes what it sends. */
  const clearFailure = useCallback((key: string) => setSends((s) => (s[key]?.status === 'failed' ? { ...s, [key]: { status: 'idle' } } : s)), []);

  return useMemo(
    () => ({ sends, changed, logSet, editSet, removeSet, shown, recordOf, clearFailure, sendOf: (key: string): SendState => sends[key] ?? { status: 'idle' } }),
    [sends, changed, logSet, editSet, removeSet, shown, recordOf, clearFailure],
  );
}

export type SetLogger = ReturnType<typeof useSetLogger>;
