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
import type {
  CreateLiftRecordRequest,
  LiftModificationRef,
  LiftRecordResponse,
  UpdateLiftRecordRequest,
} from '@lifting-logbook/types';
import type { LoggedSet } from '@lifting-logbook/view-models';
import { newKey } from './idempotencyKeys';
import { movedMacrocycleNum } from './macrocycleUrl';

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
}

/** What the queue tells its listeners: it changed, or a set was sent and stored as `record`. */
export type OutboxEvent = { type: 'changed' } | { type: 'sent'; id: string; record: LiftRecordResponse };

const STORAGE_PREFIX = 'set-outbox:v1:';
/** A queued set shows in the logger under this id until it is sent. */
const QUEUED_ID_PREFIX = 'queued:';

/** Whose queue is read and written: the signed-in user, set by `SetOutboxSender`. */
let owner: string | null = null;

function storageKey(): string | null {
  return owner === null ? null : STORAGE_PREFIX + owner;
}

/** Names the signed-in user, whose queue is the one read, written and sent from here on. */
export function setOutboxOwner(user: string): void {
  if (owner === user) return;
  owner = user;
  listenToOtherTabs();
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
    const data = e.data as { owner?: unknown; id?: unknown; record?: unknown } | null;
    if (data && data.owner === owner && typeof data.id === 'string' && typeof data.record === 'object') {
      emit({ type: 'sent', id: data.id, record: data.record as LiftRecordResponse });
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

/** Queues a set; `null` when storage refused it, so the caller shows the failure instead. */
export function queueSet(set: Pick<QueuedSet, 'program' | 'macrocycleId' | 'request' | 'modifications'>): QueuedSet | null {
  if (typeof window === 'undefined') return null;
  const queued: QueuedSet = { ...set, id: newKey(), version: 0 };
  return writeOutbox([...readOutbox(), queued]) ? queued : null;
}

/**
 * Applies an edit to the queued set `id` (#2878, the owner's decision). It's sent to the stored set
 * once the set is stored, and the logger shows the set as edited meanwhile. A refusal is cleared,
 * since the edit may be what fixes it. `null` when the set is no longer queued (sent meanwhile) or
 * storage refused the change.
 */
export function editQueued(
  id: string,
  changes: UpdateLiftRecordRequest,
  modifications?: LiftModificationRef[],
): QueuedSet | null {
  // Notes left empty are cleared on the stored set; `undefined` alone wouldn't survive JSON.
  const change: UpdateLiftRecordRequest = 'notes' in changes ? { ...changes, notes: changes.notes ?? '' } : changes;
  return updateQueued(id, (q) => ({
    ...q,
    edit: { ...q.edit, ...change },
    modifications: changes.modifications !== undefined ? modifications : q.modifications,
    version: q.version + 1,
    refused: undefined,
  }));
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
      q.refused !== undefined && !q.stored ? null : { ...q, deleted: true, version: q.version + 1, refused: undefined },
    ) !== null
  );
}

/** Drops a refused set from the queue for good: the lifter chose to discard it. */
export function discardQueued(id: string): boolean {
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

async function drain(writes: OutboxWrites, reports: OutboxReports): Promise<void> {
  const tried = new Set<string>();
  let reported = false;
  for (;;) {
    const next = readOutbox().find((q) => q.refused === undefined && !tried.has(q.id));
    if (!next) return;
    tried.add(next.id);
    try {
      await sendOne(next.id, writes);
    } catch (err) {
      if (isResendable(err)) {
        if (!reported) reports.failed?.(err);
        reported = true;
        if (stopsRun(err)) return;
        continue;
      }
      const message = reports.refusal(err);
      updateQueued(next.id, (q) => ({ ...q, refused: message }));
    }
  }
}

/**
 * Takes the set `id` through its writes, reading it again after each, since the lifter may edit
 * or delete it meanwhile: the create (unless the set is known stored), then the delete or the edit.
 */
async function sendOne(id: string, writes: OutboxWrites): Promise<void> {
  for (;;) {
    const q = readOutbox().find((s) => s.id === id);
    if (!q || q.refused !== undefined) return;
    if (!q.stored) {
      let record: LiftRecordResponse;
      try {
        record = await writes.create(q);
      } catch (err) {
        // Renumbered since the set was logged: sent again at the new number, with the same key.
        const moved = movedMacrocycleNum(err);
        if (moved !== null && moved !== q.request.macrocycleNum) {
          updateQueued(id, (s) => ({ ...s, request: { ...s.request, macrocycleNum: moved } }));
          continue;
        }
        // Refused, and deleted anyway: nothing was stored, and nothing is wanted.
        if (q.deleted && !isResendable(err)) {
          updateQueued(id, () => null);
          return;
        }
        throw err;
      }
      updateQueued(id, (s) => ({ ...s, stored: record }));
      continue;
    }
    if (q.deleted) {
      try {
        await writes.remove(q, q.stored.id);
      } catch (err) {
        // Already gone: deleted elsewhere.
        if (!(err instanceof ApiClientError && err.status === 404)) throw err;
      }
      updateQueued(id, () => null);
      return;
    }
    if (q.edit) {
      const record = await writes.update(q, q.stored.id, q.edit);
      const now = readOutbox().find((s) => s.id === id);
      // Changed again while the edit was sent: what's queued now is sent next.
      if (now && now.version !== q.version) {
        updateQueued(id, (s) => ({ ...s, stored: record }));
        continue;
      }
      return sent(id, record);
    }
    return sent(id, q.stored);
  }
}

/** The set `id` is stored as `record`: listeners here and in other tabs swap it in, then it leaves. */
function sent(id: string, record: LiftRecordResponse): void {
  // Said first, so a logger swaps in the stored set before the queue's change removes the queued one.
  emit({ type: 'sent', id, record });
  channel?.postMessage({ owner, id, record });
  updateQueued(id, () => null);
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
