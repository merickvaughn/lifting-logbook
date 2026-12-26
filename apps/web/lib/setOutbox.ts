// Sets whose Log couldn't reach the server, kept in localStorage and sent again (#2878).
//
// The workout logger writes each set the moment Log is pressed. When that write fails for a reason
// a resend can fix (no connection, a timeout, a 5xx, an expired session), the set is queued here
// instead of being shown as an error, and the logger shows it as logged and "Not sent yet". The
// queue survives a closed tab or a sleeping phone, and `sendQueued` (run by `SetOutboxSender` on
// every signed-in page) sends it when the connection returns.
//
// A failed write may still have reached the server, so a queued set is always sent as first
// logged, with its own idempotency key: a set the server already stored is stored once and the
// answer is the stored set (ADR-051 Amendment 2). An edit or a delete made while the set waits is
// kept apart and sent after, to the stored set, so it never changes what the key was first sent
// with. A set the server refuses on a resend stays queued with the server's message until the
// lifter discards it, since a refusal won't go away by sending again.
//
// Each signed-in user has a queue of their own on the device, so a set never goes to another
// account. This is web's queue only. The mobile app's outbox is SQLite (ADR-051 decision 7, #2809).

import { useSyncExternalStore } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { buildLiftRecordId, parseLiftRecordId } from '@lifting-logbook/core';
import type {
  CreateLiftRecordRequest,
  LiftModificationRef,
  LiftRecordResponse,
  UpdateLiftRecordRequest,
} from '@lifting-logbook/types';
import type { LoggedSet } from '@lifting-logbook/view-models';
import { formatDay } from './formatSchedule';
import { liftListing, NO_CUSTOM_LIFTS } from './liftNames';
import { movedMacrocycleNum } from './macrocycleUrl';
import { withTimeout } from './with-timeout';

/** A set waiting to be sent. */
export interface QueuedSet {
  /** The set's place in the queue, and the idempotency key every send of it carries. */
  id: string;
  program: string;
  macrocycleId?: string | undefined;
  /** The set as logged: what is sent, with the key. Only a renumbered macrocycle changes it. */
  request: CreateLiftRecordRequest;
  /** The modifications on, by name, for the logger to show: the request names them by id. */
  modifications?: LiftModificationRef[] | undefined;
  /** Changes made while the set waits, sent to the stored set once it's stored. */
  edit?: UpdateLiftRecordRequest | undefined;
  /** Deleted while waiting: the stored set is deleted once it's stored. */
  deleted?: true | undefined;
  /** The set the server stored, once a send is known to have reached it. */
  stored?: LiftRecordResponse | undefined;
  /** Counts the lifter's changes, so a send knows whether one came while it ran. */
  version: number;
  /** The server's message when a resend was refused; the set waits for the lifter to discard it. */
  refused?: string | undefined;
  /** Refused because the set is no longer where it was (#3017): Discard doesn't bring it back. */
  gone?: boolean | undefined;
}

/**
 * What the queue tells its listeners: it changed, or a set was sent and stored as `record`, with
 * the id of the macrocycle it was queued for, which the record doesn't carry.
 */
export type OutboxEvent =
  | { type: 'changed' }
  | { type: 'sent'; id: string; record: LiftRecordResponse; macrocycleId?: string | undefined };

const STORAGE_PREFIX = 'set-outbox:v1:';
/** A queued set shows in the logger under this id until it is sent. */
const QUEUED_ID_PREFIX = 'queued:';

/** Whose queue is read and written: the signed-in user, set by `SetOutboxSender`. */
let owner: string | null = null;

function storageKey(): string | null {
  return owner === null ? null : STORAGE_PREFIX + owner;
}

/**
 * Names the signed-in user, whose queue is the one read, written and sent from here on. Quiet, so
 * it can be set while rendering, before the page reads the queue; true when the user changed, and
 * the caller then says so with {@link announceOutboxOwner} once rendering is done.
 */
export function setOutboxOwner(user: string): boolean {
  if (owner === user) return false;
  owner = user;
  listenToOtherTabs();
  return true;
}

/** Tells listeners the queue may be another user's now. */
export function announceOutboxOwner(): void {
  emit({ type: 'changed' });
}

const listeners = new Set<(event: OutboxEvent) => void>();

function emit(event: OutboxEvent): void {
  for (const listener of [...listeners]) listener(event);
}

/** Calls `listener` on each change, including one made in another tab. Returns the unsubscribe. */
export function subscribeOutbox(listener: (event: OutboxEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Another tab's sends: its storage change says the set left the queue, and the channel says what
// the server stored, so a logger here shows the stored set instead of reading it as not logged.
// Opened once the user is known, where the browser has channels.
let channel: BroadcastChannel | null = null;

function listenToOtherTabs(): void {
  if (channel || typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  channel = new BroadcastChannel('set-outbox');
  channel.onmessage = (e: MessageEvent<unknown>) => {
    const data = e.data as { owner?: unknown; id?: unknown; record?: unknown; macrocycleId?: unknown } | null;
    if (data && data.owner === owner && typeof data.id === 'string' && typeof data.record === 'object') {
      const macrocycleId = typeof data.macrocycleId === 'string' ? data.macrocycleId : undefined;
      emit({ type: 'sent', id: data.id, record: data.record as LiftRecordResponse, macrocycleId });
    }
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === null || e.key === storageKey()) emit({ type: 'changed' });
  });
}

function isQueuedSet(value: unknown): value is QueuedSet {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const request = v.request as Record<string, unknown> | undefined;
  return (
    typeof v.id === 'string' &&
    typeof v.program === 'string' &&
    typeof v.version === 'number' &&
    typeof request === 'object' &&
    request !== null &&
    typeof request.lift === 'string' &&
    typeof request.setNum === 'number' &&
    typeof request.weight === 'number' &&
    typeof request.reps === 'number'
  );
}

// The last list read and the key and text it was read from, so `useSyncExternalStore` gets the
// same array until the stored text changes, however it changed.
let cached: { key: string; raw: string | null; list: QueuedSet[] } | undefined;
const EMPTY: QueuedSet[] = [];

/** The queue, oldest first. Empty before the user is known, and when storage can't be read. */
export function readOutbox(): QueuedSet[] {
  const key = storageKey();
  if (typeof window === 'undefined' || key === null) return EMPTY;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return EMPTY;
  }
  if (cached?.key === key && cached.raw === raw) return cached.list;
  let list = EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(parsed)) list = parsed.filter(isQueuedSet);
  } catch {
    // Not a list of ours: read as empty, and replaced by the next write.
  }
  cached = { key, raw, list };
  return list;
}

/** Stores `list`; false when storage refused it, in which case nothing changed. */
function writeOutbox(list: QueuedSet[]): boolean {
  const key = storageKey();
  if (key === null) return false;
  try {
    if (list.length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(list));
  } catch {
    return false;
  }
  emit({ type: 'changed' });
  return true;
}

/** Replaces the set `id` with `change(it)`; null when it's no longer queued or storage refused. */
function updateQueued(id: string, change: (q: QueuedSet) => QueuedSet | null): QueuedSet | null {
  const list = readOutbox();
  const before = list.find((q) => q.id === id);
  if (!before) return null;
  const after = change(before);
  const next = after ? list.map((q) => (q.id === id ? after : q)) : list.filter((q) => q.id !== id);
  return writeOutbox(next) ? after ?? before : null;
}

/** The 409 codes that mean "try again in a moment" rather than "no". */
const BUSY_CODES = new Set(['idempotency-key-in-use', 'import-in-progress', 'macrocycle-busy']);

/**
 * Whether a failed write is worth sending again: no connection or a timeout (anything that isn't
 * the API's answer), a 5xx, a 408 or 429, an expired session (401), or a 409 that says the server
 * is busy with something else (the same key, an import, another write to the macrocycle). Any
 * other answer is a refusal, which a resend repeats.
 */
export function isResendable(err: unknown): boolean {
  if (err instanceof SetGoneError) return false;
  if (!(err instanceof ApiClientError)) return true;
  return (
    err.status >= 500 ||
    err.status === 401 ||
    err.status === 408 ||
    err.status === 429 ||
    (err.code !== undefined && BUSY_CODES.has(err.code))
  );
}

/**
 * Whether a resendable failure says nothing else will get through now either: no connection, a
 * timeout, an expired session or a rate limit. A 5xx or a busy 409 may be this set's alone, so the
 * run goes on to the next.
 */
function stopsRun(err: unknown): boolean {
  return !(err instanceof ApiClientError) || err.status === 401 || err.status === 429;
}

/** An edit as the queue keeps it: notes left empty are cleared, as `undefined` won't survive JSON. */
function keptEdit(changes: UpdateLiftRecordRequest): UpdateLiftRecordRequest {
  return 'notes' in changes ? { ...changes, notes: changes.notes ?? '' } : changes;
}

type Place = Pick<CreateLiftRecordRequest, 'program' | 'macrocycleNum' | 'workoutNum' | 'date' | 'lift' | 'occurrence' | 'setNum'>;

function samePlace(a: Place, b: Place): boolean {
  return (
    a.program === b.program &&
    a.macrocycleNum === b.macrocycleNum &&
    a.workoutNum === b.workoutNum &&
    a.date === b.date &&
    a.lift === b.lift &&
    (a.occurrence ?? 1) === (b.occurrence ?? 1) &&
    a.setNum === b.setNum
  );
}

/**
 * Whether a delete of the set the server has at `place`, kept to send later (#2897), still waits.
 * A Log of that place waits behind it: sent first, it would meet the stored set the delete is for.
 */
export function keptDeleteWaits(place: Place, list: readonly QueuedSet[] = readOutbox()): boolean {
  return list.some((q) => q.deleted && q.stored !== undefined && q.refused === undefined && samePlace(q.request, place));
}

/**
 * Queues a set under `id`, the idempotency key its failed first send carried, so a resend of a set
 * that did reach the server is answered with the stored set. `null` when storage refused it, so the
 * caller shows the failure instead.
 */
export function queueSet(
  set: Pick<QueuedSet, 'id' | 'program' | 'macrocycleId' | 'request' | 'modifications'>,
): QueuedSet | null {
  if (typeof window === 'undefined') return null;
  const queued: QueuedSet = { ...set, version: 0 };
  return writeOutbox([...readOutbox(), queued]) ? queued : null;
}

/** Where a set the server has sits: what a queued change to it is shown and matched by. */
export type SetPlace = Pick<
  CreateLiftRecordRequest,
  'program' | 'macrocycleNum' | 'workoutNum' | 'lift' | 'occurrence' | 'setNum'
> & { date: string };

/**
 * Queues an edit or a delete of a set the server already has, whose write couldn't reach it (#2897,
 * the owner's decision). The set is queued as stored, `logged` being what the server holds, so its
 * send is the edit or the delete alone, never a create. The logger shows it under its queued id: as
 * edited and "Not sent yet", or, deleted, as not logged. `null` when storage refused it, so the
 * caller shows the failure instead.
 */
export function queueChange(
  set: { id: string; macrocycleId?: string | undefined; place: SetPlace; logged: LoggedSet },
  change: { edit: UpdateLiftRecordRequest; modifications?: LiftModificationRef[] | undefined } | { deleted: true },
): QueuedSet | null {
  if (typeof window === 'undefined') return null;
  const { id, macrocycleId, place, logged } = set;
  const queued: QueuedSet = {
    id,
    program: place.program,
    macrocycleId,
    request: requestOf(place, logged),
    modifications: logged.modifications,
    stored: { ...place, ...logged },
    version: 0,
  };
  const withChange: QueuedSet =
    'deleted' in change
      ? { ...queued, deleted: true }
      : {
          ...queued,
          edit: keptEdit(change.edit),
          ...(change.edit.modifications !== undefined && { modifications: change.modifications }),
        };
  return writeOutbox([...readOutbox(), withChange]) ? withChange : null;
}

/** The set `logged`, at `place`, as a set logged there: what a queued change shows it from. */
function requestOf(place: SetPlace, logged: LoggedSet): CreateLiftRecordRequest {
  const refs = logged.modifications ?? [];
  const amounts = refs.flatMap((m) => (m.amount !== undefined ? [[m.id, m.amount] as const] : []));
  return {
    ...place,
    weight: logged.weight,
    reps: logged.reps,
    ...(logged.notes && { notes: logged.notes }),
    ...(refs.length > 0 && { modifications: refs.map((m) => m.id) }),
    ...(amounts.length > 0 && { modificationAmounts: Object.fromEntries(amounts) }),
    ...(logged.holdsMax && { holdsMax: true }),
    ...(logged.overTime && { overTime: true }),
    ...(logged.plannedWeight !== undefined && { plannedWeight: logged.plannedWeight }),
    ...(logged.loggedBodyWeight !== undefined && { loggedBodyWeight: logged.loggedBodyWeight }),
    ...(logged.setStyle !== undefined && { setStyle: logged.setStyle }),
    ...(logged.stages !== undefined && { stages: logged.stages }),
    ...(logged.setGroup !== undefined && { setGroup: logged.setGroup }),
  };
}

/** The queued changes to stored sets, by the id the server knows the set under. */
export function queuedChangesByRecord(list: readonly QueuedSet[]): Map<string, QueuedSet> {
  return new Map(list.flatMap((q) => (q.stored ? [[q.stored.id, q] as const] : [])));
}

/**
 * Applies an edit to the queued set `id` (#2878, the owner's decision). It's sent to the stored set
 * once the set is stored, and the logger shows the set as edited meanwhile. A set the server refused
 * and never stored takes the edit into the set it sends, since the edit may be what fixes it: a
 * refusal saves nothing under its key, so the key can carry the new body. `null` when the set is no
 * longer queued (sent meanwhile) or storage refused the change.
 */
export function editQueued(
  id: string,
  changes: UpdateLiftRecordRequest,
  modifications?: LiftModificationRef[],
): QueuedSet | null {
  const change = keptEdit(changes);
  return updateQueued(id, (q) => {
    const edit = { ...q.edit, ...change };
    const refusedUnstored = q.refused !== undefined && !q.stored;
    return {
      ...q,
      ...(refusedUnstored ? { request: edited(q.request, edit), edit: undefined } : { edit }),
      modifications: changes.modifications !== undefined ? modifications : q.modifications,
      version: q.version + 1,
      refused: undefined,
      gone: undefined,
    };
  });
}

/**
 * Deletes the queued set `id`, which the logger then reads as not logged. A set the server may
 * have stored is kept, marked, until its delete reaches the server; one whose send was refused is
 * dropped, since nothing was stored. False when it's no longer queued (sent meanwhile) or storage
 * refused the change.
 */
export function deleteQueued(id: string): boolean {
  return (
    updateQueued(id, (q) =>
      q.refused !== undefined && !q.stored ? null : { ...q, deleted: true, version: q.version + 1, refused: undefined, gone: undefined },
    ) !== null
  );
}

/**
 * Drops a refused set from the queue for good: the lifter chose to discard it. One the server
 * stored before its edit was refused is shown as stored, as it stays.
 */
export function discardQueued(id: string): boolean {
  const q = readOutbox().find((s) => s.id === id);
  if (!q) return false;
  // A set the server just said isn't there isn't swapped back in as logged (#3017).
  if (q.stored && !q.gone) return sent(q, q.stored);
  return updateQueued(id, () => null) !== null;
}

/** The id the logger shows a queued set under. */
export function queuedRecordId(id: string): string {
  return QUEUED_ID_PREFIX + id;
}

/** The queue id behind a logged set's id, or `null` for a set the server has. */
export function queuedIdOf(recordId: string): string | null {
  return recordId.startsWith(QUEUED_ID_PREFIX) ? recordId.slice(QUEUED_ID_PREFIX.length) : null;
}

/** The queued set `request` with `edit` applied: the set as the lifter last left it. */
function edited(request: CreateLiftRecordRequest, edit: UpdateLiftRecordRequest | undefined): CreateLiftRecordRequest {
  if (!edit) return request;
  const r: CreateLiftRecordRequest = { ...request };
  if (edit.weight !== undefined) r.weight = edit.weight;
  if (edit.reps !== undefined) r.reps = edit.reps;
  if ('notes' in edit) {
    if (edit.notes) r.notes = edit.notes;
    else delete r.notes;
  }
  if (edit.modifications !== undefined) {
    const kept = edit.modifications;
    if (kept.length > 0) r.modifications = kept;
    else delete r.modifications;
    // An amount goes with its modification: one turned off takes its amount with it.
    const amounts = Object.entries(r.modificationAmounts ?? {}).filter(([id]) => kept.includes(id));
    if (amounts.length > 0) r.modificationAmounts = Object.fromEntries(amounts);
    else delete r.modificationAmounts;
  }
  if (edit.setStyle === null) {
    delete r.setStyle;
    delete r.stages;
  } else if (edit.setStyle !== undefined) {
    r.setStyle = edit.setStyle;
    if (edit.stages) r.stages = edit.stages;
  }
  if (edit.setGroup === null) delete r.setGroup;
  else if (edit.setGroup !== undefined) r.setGroup = edit.setGroup;
  if (edit.holdsMax !== undefined) r.holdsMax = edit.holdsMax;
  return r;
}

/** A queued set as the logger shows it: as logged, with any edit made while it waits. */
export function queuedLoggedSet(queued: QueuedSet): LoggedSet {
  const r = edited(queued.request, queued.edit);
  return {
    id: queuedRecordId(queued.id),
    weight: r.weight,
    reps: r.reps,
    // As the API sends it: always, empty when there's none.
    notes: r.notes ?? '',
    ...(queued.modifications && queued.modifications.length > 0 && { modifications: queued.modifications }),
    ...(r.holdsMax && { holdsMax: true }),
    ...(r.overTime && { overTime: true }),
    ...(r.plannedWeight !== undefined && { plannedWeight: r.plannedWeight }),
    ...(r.loggedBodyWeight !== undefined && { loggedBodyWeight: r.loggedBodyWeight }),
    ...(r.setStyle !== undefined && { setStyle: r.setStyle }),
    ...(r.stages !== undefined && { stages: r.stages }),
    ...(r.setGroup !== undefined && { setGroup: r.setGroup }),
  };
}

/**
 * The queue's entries a lifter waits on (#2891): a Log, an edit or a delete of a stored set not
 * sent yet and not refused. A set deleted while its Log waited is left out: it is stored then
 * deleted, so nothing of it stays.
 */
export function waitingSets(list: readonly QueuedSet[]): QueuedSet[] {
  return list.filter((q) => q.refused === undefined && !(q.deleted && !q.stored));
}

/**
 * A waiting entry in a line (#2891): the lift and set, what is sent (the set as logged or as
 * changed, or its delete) and the workout's date, which tells two workouts' sets apart.
 */
export function describeWaiting(q: QueuedSet): string {
  const r = edited(q.request, q.edit);
  // A catalog lift stored under its id reads by its name; a custom lift's id has no name here.
  const set = `${liftListing([r.lift], NO_CUSTOM_LIFTS)(r.lift)} set ${r.setNum}`;
  const what = describeSent(q);
  const workout = r.date ? `workout of ${formatDay(r.date)}` : `workout ${r.workoutNum}`;
  return `${set}: ${what}, ${workout}`;
}

/**
 * What a queued entry sends: the set as logged, a change to a saved set as changed, or its delete.
 * A refused change names the change, not the set it was made to (#3017).
 */
export function describeSent(q: QueuedSet): string {
  const r = edited(q.request, q.edit);
  return q.deleted ? 'delete' : q.stored ? `change to ${r.weight} × ${r.reps}` : `${r.weight} × ${r.reps}`;
}

/** The sentence the waiting notice and Finish workout share about where waiting sets are. */
export function keptOnDevice(count: number): string {
  return `${count === 1 ? 'It’s' : 'They’re'} kept on this device and sent when the connection returns.`;
}

/** The writes a queued set's send makes; `create` carries the set's id as its idempotency key. */
export interface OutboxWrites {
  create(queued: QueuedSet): Promise<LiftRecordResponse>;
  update(queued: QueuedSet, recordId: string, changes: UpdateLiftRecordRequest): Promise<LiftRecordResponse>;
  remove(queued: QueuedSet, recordId: string): Promise<void>;
}

/** What a run reports: a refusal's message for the lifter, and the first failure a resend may fix. */
export interface OutboxReports {
  refusal(err: unknown): string;
  failed?(err: unknown): void;
}

let sending: Promise<void> | null = null;

/**
 * Sends the queue, oldest first, one set at a time, until each set has been tried once; a set
 * queued during the run is sent in it too. A sent set leaves the queue and its listeners get the
 * stored record. No connection, a timeout, an expired session or a rate limit stops the run, to be
 * tried again later; a 5xx or a busy 409 keeps that set and goes on to the next. A refusal marks
 * the set with the server's message. A run already going in this tab is joined, and where the
 * browser can, one tab sends at a time.
 */
export function sendQueued(writes: OutboxWrites, reports: OutboxReports): Promise<void> {
  if (sending) return sending;
  const run = () => drain(writes, reports);
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  // Cleared in a `finally` chained after the assignment: a run with nothing to await settles at
  // once, and clearing inside it would come before `sending` is set, leaving it set for good.
  // The lock settles with the run it held (typed as a promise of one).
  const started: Promise<void> = locks ? locks.request('set-outbox', run).then(() => undefined) : run();
  const current = started.finally(() => {
    sending = null;
  });
  sending = current;
  return current;
}

/**
 * Waits, up to `ms`, for a send run going in this tab, and gives the sets it sent meanwhile: the
 * stored record by the id the logger showed each under ({@link queuedRecordId}). `null` when no run
 * is going, so a caller with nothing to wait for goes on at once (#2898).
 */
export function sendsInProgress(ms: number): Promise<Map<string, LiftRecordResponse>> | null {
  const run = sending;
  if (!run) return null;
  const sent = new Map<string, LiftRecordResponse>();
  const stop = subscribeOutbox((event) => {
    if (event.type === 'sent') sent.set(queuedRecordId(event.id), event.record);
  });
  return withTimeout(run, ms, undefined).then(() => {
    stop();
    return sent;
  });
}

/** A write of the set at `version` failed with `err`. */
class Attempt {
  constructor(
    readonly err: unknown,
    readonly version: number,
  ) {}
}

async function drain(writes: OutboxWrites, reports: OutboxReports): Promise<void> {
  // The user whose sets this run sends: a sign-in as someone else ends it.
  const runOwner = owner;
  const tried = new Set<string>();
  let reported = false;
  for (;;) {
    if (runOwner === null || owner !== runOwner) return;
    const list = readOutbox();
    // A Log of a place whose kept delete waits is sent once that delete is (#2897).
    const next = list.find(
      (q) => q.refused === undefined && !tried.has(q.id) && (q.stored !== undefined || !keptDeleteWaits(q.request, list)),
    );
    if (!next) return;
    tried.add(next.id);
    try {
      await sendOne(next.id, writes, runOwner);
    } catch (thrown) {
      const { err, version } = thrown instanceof Attempt ? thrown : { err: thrown, version: undefined };
      if (isResendable(err)) {
        if (!reported) reports.failed?.(err);
        reported = true;
        if (stopsRun(err)) return;
        continue;
      }
      const message = reports.refusal(err);
      // An edit made while the refused write ran may be its fix: it's tried next run, taken into the
      // set itself where the server never stored it (a refusal saves nothing under the key).
      updateQueued(next.id, (q) => {
        if (version === undefined || q.version === version) {
          return { ...q, refused: message, gone: err instanceof SetGoneError || undefined };
        }
        return !q.stored && q.edit ? { ...q, request: edited(q.request, q.edit), edit: undefined } : q;
      });
    }
  }
}

/** Storage refused a change the send needs kept: the run stops, to be tried again. */
function keep(id: string, change: (q: QueuedSet) => QueuedSet | null): boolean {
  if (updateQueued(id, change) !== null) return true;
  // Gone meanwhile (discarded, or sent from another tab): nothing more to do for it.
  if (!readOutbox().some((s) => s.id === id)) return false;
  throw new Error('The set couldn’t be kept on this device.');
}

/**
 * Takes the set `id` through its writes, reading it again after each, since the lifter may edit
 * or delete it meanwhile: the create (unless the set is known stored), then the delete or the edit.
 * A failed write is thrown as an {@link Attempt} with the version it sent.
 */
async function sendOne(id: string, writes: OutboxWrites, runOwner: string): Promise<void> {
  for (;;) {
    if (owner !== runOwner) return;
    const q = readOutbox().find((s) => s.id === id);
    if (!q || q.refused !== undefined) return;
    try {
      if (!(await step(q, writes, runOwner))) return;
    } catch (err) {
      throw new Attempt(err, q.version);
    }
  }
}

/** One write of the set `q`; true when there's more to send for it. */
async function step(q: QueuedSet, writes: OutboxWrites, runOwner: string): Promise<boolean> {
  const { id } = q;
  if (!q.stored) {
    let record: LiftRecordResponse;
    try {
      record = await writes.create(q);
    } catch (err) {
      // Renumbered since the set was logged: sent again at the new number, with the same key,
      // which the refusal left unsaved.
      const moved = movedMacrocycleNum(err);
      if (moved !== null && moved !== q.request.macrocycleNum) {
        return keep(id, (s) => ({ ...s, request: { ...s.request, macrocycleNum: moved } }));
      }
      // Refused, and deleted anyway: nothing was stored, and nothing is wanted.
      if (q.deleted && !isResendable(err)) {
        updateQueued(id, () => null);
        return false;
      }
      throw err;
    }
    // Signed in as someone else meanwhile: kept as it is, and resent, under its key, as that user.
    if (owner !== runOwner) return false;
    return keep(id, (s) => ({ ...s, stored: record }));
  }
  if (q.deleted) {
    try {
      await writes.remove(q, q.stored.id);
    } catch (err) {
      const record = renumbered(q.program, q.stored, err);
      if (record) return keep(id, (s) => ({ ...s, stored: record, request: { ...s.request, macrocycleNum: record.macrocycleNum } }));
      // Deleted elsewhere, or its workout moved to another date, where the set is still stored: a
      // 404 can't tell which, so the lifter is told rather than the delete counted as done (#3017).
      throw isNotFound(err) ? new SetGoneError(err, SET_GONE_DELETE_MESSAGE) : err;
    }
    if (owner === runOwner) updateQueued(id, () => null);
    return false;
  }
  if (q.edit) {
    let record: LiftRecordResponse;
    try {
      record = await writes.update(q, q.stored.id, q.edit);
    } catch (err) {
      const moved = renumbered(q.program, q.stored, err);
      if (moved) return keep(id, (s) => ({ ...s, stored: moved, request: { ...s.request, macrocycleNum: moved.macrocycleNum } }));
      // Deleted elsewhere, or its workout moved to another date: the change can't be saved, so the
      // lifter is told rather than the change dropped (#3017).
      throw isNotFound(err) ? new SetGoneError(err) : err;
    }
    if (owner !== runOwner) return false;
    const now = readOutbox().find((s) => s.id === id);
    // Changed again while the edit was sent: what's queued now is sent next.
    if (now && now.version !== q.version) return keep(id, (s) => ({ ...s, stored: record }));
    sent(q, record);
    return false;
  }
  sent(q, q.stored);
  return false;
}

function isNotFound(err: unknown): boolean {
  return err instanceof ApiClientError && err.status === 404;
}

/** What the lifter is told about a kept change to a set that's no longer where it was (#3017). */
export const SET_GONE_MESSAGE =
  'it was moved to another date or deleted since you changed it. Discard the change, then make it again where the set is now.';

/**
 * The same for a kept delete. Discard keeps nothing to undo, so it's said to change nothing, and
 * a set that moved is deleted again on its new date (usability round 3, #3017).
 */
export const SET_GONE_DELETE_MESSAGE =
  'it was moved to another date or deleted since. If it moved, delete it again on its new date. Discard clears this and changes nothing.';

/**
 * A kept change's set is no longer where it was: refused, with {@link SET_GONE_MESSAGE} for an
 * edit or {@link SET_GONE_DELETE_MESSAGE} for a delete. The API's
 * answer is its `cause`, so the error reported keeps what the server said.
 */
export class SetGoneError extends Error {
  constructor(cause: unknown, message: string = SET_GONE_MESSAGE) {
    super(message, { cause });
    this.name = 'SetGoneError';
  }
}

/**
 * The set `stored` at its macrocycle's new number, when `err` says the macrocycle was renumbered;
 * otherwise null. A set's id names its place, so it's built again for the new one (#3017).
 */
function renumbered(program: string, stored: LiftRecordResponse, err: unknown): LiftRecordResponse | null {
  const num = movedMacrocycleNum(err);
  if (num === null || num === stored.macrocycleNum) return null;
  const key = parseLiftRecordId(program, stored.id);
  if (!key) return null;
  return { ...stored, macrocycleNum: num, id: buildLiftRecordId(program, { ...key, macrocycleNum: num }) };
}

/** The set `q` is stored as `record`: listeners here and in other tabs swap it in, then it leaves. */
function sent({ id, macrocycleId }: QueuedSet, record: LiftRecordResponse): boolean {
  // Said first, so a logger swaps in the stored set before the queue's change removes the queued one.
  emit({ type: 'sent', id, record, macrocycleId });
  channel?.postMessage({ owner, id, record, macrocycleId });
  return updateQueued(id, () => null) !== null;
}

/** The queue, kept current. */
export function useOutbox(): QueuedSet[] {
  return useSyncExternalStore(subscribeOutbox, readOutbox, () => EMPTY);
}

/** Whether `queued` belongs to the workout at `place`. */
export function isQueuedFor(
  queued: QueuedSet,
  place: { program: string; macrocycleNum: number; macrocycleId: string | undefined; workoutNum: number },
): boolean {
  const r = queued.request;
  if (queued.program !== place.program || r.workoutNum !== place.workoutNum) return false;
  return queued.macrocycleId && place.macrocycleId
    ? queued.macrocycleId === place.macrocycleId
    : r.macrocycleNum === place.macrocycleNum;
}
