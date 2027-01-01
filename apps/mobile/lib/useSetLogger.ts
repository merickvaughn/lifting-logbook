import { ApiClientError, type ApiClient } from '@lifting-logbook/api-client';
import { withOccurrence } from '@lifting-logbook/core';
import type { CreateLiftRecordRequest, UpdateLiftRecordRequest } from '@lifting-logbook/types';
import {
  modificationIds,
  modificationsAdded,
  parseSetEntry,
  parseStageEntries,
  setKey,
  type LoggedSet,
  type StageEntries,
  type WorkingSetData,
} from '@lifting-logbook/view-models/logger';
import { useCallback, useMemo, useRef, useState } from 'react';

import { pastPlan, type CurrentWorkoutView, type LoggableLift } from '../workout';
import { forgetIdempotencyKey, idempotencyKeyFor } from './idempotencyKeys';
import { macrocycleChanged } from './macrocycleChanged';

/** Which write failed, so its Retry sends the same write again. */
type WriteOp ='log' | 'save' | 'remove';

/** Where a set's write stands: not sent, on its way, or refused or lost with the reason. */
export type SendState = { status: 'idle' } | { status: 'sending'; op: WriteOp } | { status: 'failed'; op: WriteOp; message: string };

/** A set's typed weight and reps, as its fields show them. */
export type SetEntryText = { weight: string; reps: string };

/** What a save of a logged set came to: saved, failed with a reason, or found removed elsewhere. */
type EditOutcome ='saved' | 'failed' | 'removed';

/** The API's own words for a write it refuses (a 4xx with a message), else undefined. */
export function refusal(e: unknown): string | undefined {
  return e instanceof ApiClientError && e.status >= 400 && e.status < 500 && e.body?.message !== undefined ? e.message : undefined;
}

const UNPARSED = 'Enter a weight of 0 or more and reps above 0.';

/**
 * What a set logs besides its weight and reps (#3107): the modifications on for it with their
 * amounts (#1152, #2157), and a drop or rest-pause set's later stages (#1741), as typed.
 */
export type SetOptions = {
  modifications?: readonly string[];
  modificationAmounts?: Readonly<Record<string, number>>;
  stages?: StageEntries;
  /** The superset or circuit the set is done in, by its tag (#1744), which groups the day again on a read. */
  setGroup?: string;
};

/**
 * What a save of a logged set changes besides its weight and reps: its modifications, only when
 * changed (an empty list clears them), and its stages as edited, when the row shows them.
 */
export type EditOptions = { modifications?: readonly string[]; stages?: StageEntries };

/** A drop or rest-pause set's stages as the API takes them, or the message to show instead. */
function stagesToSend(stages: StageEntries | undefined, weight: number) {
  return stages ? parseStageEntries(stages, weight) : { setStyle: null };
}

/**
 * Whether a refusal may be for a modification removed elsewhere since the toggles were read: an
 * uncoded 400 for a write that sent one the set doesn't carry (a coded one has its own reason), as
 * the web reads it (`staleModificationMessage`). The web then reads the lift's list again; the
 * phone reads the whole workout again on purpose, as its toggles and the plan they make come from
 * that read.
 */
function maybeStaleModification(e: unknown, sent: readonly string[] | undefined, known: readonly string[] = []): boolean {
  return (
    modificationsAdded(sent ?? [], known).length > 0 && e instanceof ApiClientError && e.status === 400 && e.body?.code === undefined
  );
}

/**
 * The request each set's failed Log was sent as, by the screen's identity for its workout, then by
 * `setKey`, so its key in `lib/idempotencyKeys` can be dropped once the set is stored, removed or
 * refused. Kept for the app's life, like the keys (#3183): a Log retried after the Workout tab was
 * closed and opened again goes under the same key, as on the web (#1662).
 */
const heldLogs = new Map<string, Map<string, unknown>>();

/** The workout a write is for: what its request names. */
type Workout = Pick<CurrentWorkoutView, 'program' | 'macrocycleNum' | 'macrocycleId' | 'workoutNum' | 'date' | 'bodyWeight'>;

/**
 * The workout's set writes on the phone (#3054, #3109), shared by the Workout screen and the timer
 * over it (#3110), so a set logged in one shows in the other: one hook instance, owned by the
 * screen. It holds the sets logged, edited and removed since the last read, each write's state, and
 * each Log's idempotency key. A failed write keeps its reason for a Retry; a Log retried with the
 * same values goes under the same key, so a Log whose answer was lost isn't stored twice.
 *
 * `readAgain` reads the workout again, as the screen does, and must not change between renders;
 * `latestRead` is the newest read's number (`useLatestRequest().latest`). The screen calls
 * {@link SetLogger.shown} with each read's result.
 */
export function useSetLogger(client: ApiClient, readAgain: () => void, latestRead: () => number) {
  /**
   * Sets written on this screen since the last read, by `setKey`, each with the newest read sent
   * when it was stored. A read's own records replace those stored before it was sent. `null` is a
   * set removed here, which shows as still to log.
   */
  const [written, setWritten] = useState<Record<string, { record: LoggedSet | null; read: number }>>({});
  const [sends, setSends] = useState<Record<string, SendState>>({});
  /**
   * The workout on screen when a write was refused because its macrocycle changed elsewhere, until
   * a write succeeds or a second workout follows the one shown after it. Whichever read first
   * shows another workout (the refusal's own, or a newer one) shows the change the message is about.
   */
  const [changedFrom, setChangedFrom] = useState<string | null>(null);
  /** The workout on screen, as the screen identifies it, so a write's answer for another is dropped. */
  const showing = useRef<string | undefined>(undefined);

  /** Drops the key a failed Log of set `key` holds, for the workout `identity` (default: the one shown). */
  const forgetKey = useCallback((key: string, identity = showing.current) => {
    const sets = heldLogs.get(identity ?? '');
    const request = sets?.get(key);
    if (request === undefined) return;
    forgetIdempotencyKey(request);
    sets?.delete(key);
  }, []);

  const send = useCallback((key: string, state: SendState) => setSends((s) => ({ ...s, [key]: state })), []);

  /** Stores a write's answer for `key`. */
  const stored = useCallback(
    (key: string, record: LoggedSet | null) => {
      setWritten((w) => ({ ...w, [key]: { record, read: latestRead() } }));
      send(key, { status: 'idle' });
      setChangedFrom(null);
    },
    [send, latestRead],
  );

  /** Reads the workout again for a write whose answer showed it changed. */
  const reread = useCallback(
    (key: string) => {
      forgetKey(key);
      send(key, { status: 'idle' });
      readAgain();
    },
    [forgetKey, send, readAgain],
  );

  /**
   * What every write does with a failure: a macrocycle changed elsewhere reads again and says so;
   * otherwise the API's own words, or the connection.
   */
  const failed = useCallback(
    (key: string, op: WriteOp, e: unknown, fallback: string) => {
      if (macrocycleChanged(e)) {
        setChangedFrom(showing.current ?? null);
        reread(key);
        return;
      }
      // A refused request stored nothing, so its key goes: a retry is a new request (one replayed
      // under a reused key would be refused again).
      const refused = refusal(e);
      if (refused !== undefined) forgetKey(key);
      send(key, { status: 'failed', op, message: refused ?? fallback });
    },
    [forgetKey, send, reread],
  );

  /**
   * Logs a set as its fields show it (`entry`, the typed values or the plan they open at), with
   * `options`, its modifications and stages (#3107). Resolves true once the set is stored, so the
   * timer can move on to the rest (#2709, #3110).
   */
  const logSet = useCallback(
    async (
      workout: Workout,
      lift: LoggableLift,
      set: WorkingSetData,
      plannedWeight: number,
      entry: SetEntryText,
      options: SetOptions = {},
    ): Promise<boolean> => {
      const key = setKey(lift, set.setNum);
      const parsed = parseSetEntry(entry.weight.replace(',', '.'), entry.reps);
      if (!parsed) {
        send(key, { status: 'failed', op: 'log', message: UNPARSED });
        return false;
      }
      const staged = stagesToSend(options.stages, parsed.weight);
      if ('message' in staged) {
        send(key, { status: 'failed', op: 'log', message: staged.message });
        return false;
      }
      const { modifications = [], modificationAmounts = {}, setGroup } = options;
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
        // Left out when empty, so a set with none sends what it always did (#1152, #2157).
        ...(modifications.length > 0 && { modifications: [...modifications] }),
        ...(Object.keys(modificationAmounts).length > 0 && { modificationAmounts: { ...modificationAmounts } }),
        // A drop or rest-pause set is one set, its later stages on it (#1741).
        ...(staged.setStyle !== null && { setStyle: staged.setStyle, stages: staged.stages }),
        ...(setGroup !== undefined && { setGroup }),
        // An added lift's sets, and a set added past the plan, move no max (#1579, #3330), as the
        // web's held sets log; a planned set says what it was offered at (#1609).
        ...(lift.added || pastPlan(lift, set) ? { holdsMax: true } : { plannedWeight }),
        // A bodyweight lift logs the added load with the body weight it took off (#1613).
        ...(lift.isBodyweightComponent && workout.bodyWeight !== null && { loggedBodyWeight: workout.bodyWeight }),
      };
      // A read may change the workout on screen while the Log is on its way; its answer is then for a
      // workout no longer shown, whose set keys can name another workout's sets.
      const at = showing.current;
      // The same request sent again goes under the same key; a changed one drops the old key.
      const request = ['log', workout.macrocycleId, body];
      const sets = heldLogs.get(at ?? '') ?? new Map<string, unknown>();
      heldLogs.set(at ?? '', sets);
      const before = sets.get(key);
      if (before !== undefined && JSON.stringify(before) !== JSON.stringify(request)) forgetIdempotencyKey(before);
      sets.set(key, request);
      const idempotencyKey = idempotencyKeyFor(request);
      send(key, { status: 'sending', op: 'log' });
      try {
        const record = await client.createLiftRecord(workout.program, body, workout.macrocycleId, idempotencyKey);
        if (showing.current !== at) return false;
        forgetKey(key);
        stored(key, record);
        return true;
      } catch (e) {
        if (showing.current !== at) return false;
        // The first request under this key is still running: keep the key, so Retry resends under it.
        if (e instanceof ApiClientError && e.status === 409 && e.body?.code === 'idempotency-key-in-use') {
          send(key, { status: 'failed', op: 'log', message: 'This set is still being logged. Try again in a moment.' });
          return false;
        }
        // The set is already stored (an earlier Log whose answer was lost, then a changed entry): the
        // controller's own 409, the only one with no code. Read the workout again, which shows it as
        // stored. Every other 409 (a busy or read-only macrocycle) stored nothing and says why.
        if (e instanceof ApiClientError && e.status === 409 && e.body?.code === undefined) {
          reread(key);
          return false;
        }
        // The toggles are read again, so one removed elsewhere goes before the next Log.
        if (maybeStaleModification(e, modifications)) readAgain();
        failed(key, 'log', e, 'Couldn’t log this set. Check your connection and try again.');
        return false;
      }
    },
    [client, failed, forgetKey, readAgain, reread, send, stored],
  );

  /**
   * Saves a logged set's new weight and reps (#3109), and `options`, its modifications and stages
   * as edited (#3107), through the web logger's PATCH. `saved` lets the row close its edit;
   * `failed` keeps the typed values with the reason; `removed` means the set was removed elsewhere,
   * so the screen keeps the typed values to log it again.
   */
  const editSet = useCallback(
    async (workout: Workout, key: string, record: LoggedSet, entry: SetEntryText, options: EditOptions = {}): Promise<EditOutcome> => {
      const parsed = parseSetEntry(entry.weight.replace(',', '.'), entry.reps);
      if (!parsed) {
        send(key, { status: 'failed', op: 'save', message: UNPARSED });
        return 'failed';
      }
      const staged = stagesToSend(options.stages, parsed.weight);
      if ('message' in staged) {
        send(key, { status: 'failed', op: 'save', message: staged.message });
        return 'failed';
      }
      const changes: UpdateLiftRecordRequest = {
        weight: parsed.weight,
        reps: parsed.reps,
        ...(options.modifications && { modifications: [...options.modifications] }),
        // The stages as edited; every stage removed makes it a set of one stage again (#1741).
        ...(staged.setStyle !== null
          ? { setStyle: staged.setStyle, stages: staged.stages }
          : options.stages && record.setStyle && { setStyle: null, stages: null }),
      };
      send(key, { status: 'sending', op: 'save' });
      const at = showing.current;
      try {
        const saved = await client.updateLiftRecord(workout.program, record.id, changes, workout.macrocycleId);
        if (showing.current !== at) return 'failed';
        stored(key, saved);
        return 'saved';
      } catch (e) {
        if (showing.current !== at) return 'failed';
        // Removed elsewhere since this screen read it: read again, which shows it still to log, and
        // say so beside the values the lifter typed.
        if (e instanceof ApiClientError && e.status === 404 && e.body?.code !== 'macrocycle-not-found') {
          readAgain();
          send(key, { status: 'failed', op: 'log', message: 'This set was removed elsewhere. Log it again to keep these values.' });
          return 'removed';
        }
        if (maybeStaleModification(e, options.modifications, modificationIds(record))) readAgain();
        failed(key, 'save', e, 'Couldn’t save this set. Check your connection and try again.');
        return 'failed';
      }
    },
    [client, failed, readAgain, send, stored],
  );

  /** Removes a logged set (#3109), through the web logger's DELETE: it shows again as still to log. */
  const removeSet = useCallback(
    async (workout: Workout, key: string, record: LoggedSet): Promise<boolean> => {
      send(key, { status: 'sending', op: 'remove' });
      const at = showing.current;
      try {
        // The client treats a set already gone as removed.
        await client.deleteLiftRecord(workout.program, record.id, workout.macrocycleId);
        if (showing.current !== at) return false;
        forgetKey(key);
        stored(key, null);
        return true;
      } catch (e) {
        if (showing.current !== at) return false;
        failed(key, 'remove', e, 'Couldn’t remove this set. Check your connection and try again.');
        return false;
      }
    },
    [client, failed, forgetKey, send, stored],
  );

  /**
   * Takes a read's result, by the screen's identity for its workout, read as number `read`, with
   * the keys of the sets it shows stored. Returns whether it shows another workout than before.
   *
   * The read holds every set stored before it was sent, so it wins over those written here: one
   * edited or removed on the web shows as it now is. A set stored while it was on its way is kept.
   * A stored set's held key goes: a Log whose answer was lost and then stored, if removed on the web
   * and logged again with the same values, would otherwise replay the removed record. Another
   * workout starts clean; the first read after the screen mounts keeps the keys held for its
   * workout, so a Log retried after the tab was opened again sends the same key (#3183).
   */
  const shown = useCallback((identity: string, read: number, storedKeys: readonly string[]): boolean => {
    for (const key of storedKeys) forgetKey(key, identity);
    const before = showing.current;
    if (identity === before) {
      setWritten((w) => Object.fromEntries(Object.entries(w).filter(([, set]) => set.read >= read)));
      // A set shown stored has no failed Log to retry: its answer was lost, or it wasn't removed.
      setSends((s) => {
        const stale = storedKeys.filter((key) => {
          const state = s[key];
          return state?.status === 'failed' && state.op === 'log';
        });
        return stale.length === 0 ? s : { ...s, ...Object.fromEntries(stale.map((key) => [key, { status: 'idle' } as const])) };
      });
      return false;
    }
    showing.current = identity;
    setWritten({});
    setSends({});
    if (before !== undefined) {
      for (const request of heldLogs.get(before)?.values() ?? []) forgetIdempotencyKey(request);
      heldLogs.delete(before);
    }
    setChangedFrom((from) => (from !== null && from === before ? from : null));
    return true;
  }, [forgetKey]);

  /** The workout on screen, as the screen identified it in its last {@link shown}. */
  const showingNow = useCallback(() => showing.current, []);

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

  const sendOf = useCallback((key: string): SendState => sends[key] ?? { status: 'idle' }, [sends]);

  return useMemo(
    () => ({ changed: changedFrom !== null, logSet, editSet, removeSet, shown, showingNow, recordOf, clearFailure, sendOf }),
    [changedFrom, logSet, editSet, removeSet, shown, showingNow, recordOf, clearFailure, sendOf],
  );
}

/** The hook's writes, which the timer over the Workout screen takes as a prop (#3110). */
export type SetLogger = ReturnType<typeof useSetLogger>;
