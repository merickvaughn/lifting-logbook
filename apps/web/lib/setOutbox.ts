// Sets whose Log couldn't reach the server, kept in localStorage and sent again (#2878).
//
// The workout logger writes each set the moment Log is pressed. When that write fails for a reason
// a resend can fix (no connection, a timeout, a 5xx, an expired session), the set is queued here
// instead of being shown as an error, and the logger shows it as logged and "Not sent yet". The
// queue survives a closed tab or a sleeping phone, and `sendQueued` (run by `SetOutboxSender` on
// every signed-in page) sends it when the connection returns. Each queued set carries its own
// idempotency key, so a set whose first send did reach the server is stored once (ADR-051
// Amendment 2). A set the server refuses on a resend stays queued with the server's message until
// the lifter discards it, since a refusal won't go away by sending again.
//
// This is web's queue only. The mobile app's outbox is SQLite (ADR-051 decision 7, #2809).

import { useSyncExternalStore } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import type {
  CreateLiftRecordRequest,
  LiftModificationRef,
  LiftRecordResponse,
  UpdateLiftRecordRequest,
} from '@lifting-logbook/types';
import type { LoggedSet } from '@lifting-logbook/view-models';

/** A set waiting to be sent. */
export interface QueuedSet {
  /** The set's place in the queue, and the idempotency key every send of it carries. */
  id: string;
  program: string;
  macrocycleId?: string | undefined;
  request: CreateLiftRecordRequest;
  /** The modifications on, by name, for the logger to show: the request names them by id. */
  modifications?: LiftModificationRef[] | undefined;
  /** When the Log was pressed, in ms. */
  queuedAt: number;
  /** The server's message when a resend was refused; the set waits for the lifter to discard it. */
  refused?: string | undefined;
}

/** What the queue tells its listeners: it changed, or a set was sent and stored as `record`. */
export type OutboxEvent = { type: 'changed' } | { type: 'sent'; id: string; record: LiftRecordResponse };

const STORAGE_KEY = 'set-outbox:v1';
/** A queued set shows in the logger under this id until it is sent. */
const QUEUED_ID_PREFIX = 'queued:';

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

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY || e.key === null) emit({ type: 'changed' });
  });
}

function isQueuedSet(value: unknown): value is QueuedSet {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const request = v.request as Record<string, unknown> | undefined;
  return (
    typeof v.id === 'string' &&
    typeof v.program === 'string' &&
    typeof v.queuedAt === 'number' &&
    typeof request === 'object' &&
    request !== null &&
    typeof request.lift === 'string' &&
    typeof request.setNum === 'number' &&
    typeof request.weight === 'number' &&
    typeof request.reps === 'number'
  );
}

// The last list read and the text it was read from, so `useSyncExternalStore` gets the same array
// until the stored text changes, however it changed.
let cached: { raw: string | null; list: QueuedSet[] } | undefined;
const EMPTY: QueuedSet[] = [];

/** The queue, oldest first. Empty when storage can't be read. */
export function readOutbox(): QueuedSet[] {
  if (typeof window === 'undefined') return EMPTY;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return EMPTY;
  }
  if (cached?.raw === raw) return cached.list;
  let list = EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(parsed)) list = parsed.filter(isQueuedSet);
  } catch {
    // Not a list of ours: read as empty, and replaced by the next write.
  }
  cached = { raw, list };
  return list;
}

/** Stores `list`; false when storage refused it, in which case nothing changed. */
function writeOutbox(list: QueuedSet[]): boolean {
  try {
    if (list.length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    return false;
  }
  emit({ type: 'changed' });
  return true;
}

function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Whether a failed Log is worth sending again: no connection or a timeout (anything that isn't the
 * API's answer), a 5xx, a 408 or 429, an expired session (401), or the same key still being
 * worked on (409 `idempotency-key-in-use`). Any other answer is a refusal, which a resend repeats.
 */
export function isResendable(err: unknown): boolean {
  if (!(err instanceof ApiClientError)) return true;
  return (
    err.status >= 500 ||
    err.status === 401 ||
    err.status === 408 ||
    err.status === 429 ||
    err.code === 'idempotency-key-in-use'
  );
}

/** Queues a set; `null` when storage refused it, so the caller shows the failure instead. */
export function queueSet(set: Omit<QueuedSet, 'id' | 'queuedAt' | 'refused'>, now = Date.now()): QueuedSet | null {
  if (typeof window === 'undefined') return null;
  const queued: QueuedSet = { ...set, id: newId(), queuedAt: now };
  return writeOutbox([...readOutbox(), queued]) ? queued : null;
}

/**
 * Applies an edit to the queued set `id` (#2878, the owner's decision): what is sent is the set as
 * last edited. A refusal is cleared, since the edit may be what fixes it. `null` when the set is
 * being sent or no longer queued (sent meanwhile), or storage refused the change.
 */
export function editQueued(
  id: string,
  changes: UpdateLiftRecordRequest,
  modifications: LiftModificationRef[] | undefined,
): QueuedSet | null {
  if (inFlight === id) return null;
  const list = readOutbox();
  const at = list.findIndex((q) => q.id === id);
  const before = list[at];
  if (!before) return null;
  const request: CreateLiftRecordRequest = { ...before.request };
  if (changes.weight !== undefined) request.weight = changes.weight;
  if (changes.reps !== undefined) request.reps = changes.reps;
  if (changes.notes !== undefined) request.notes = changes.notes;
  else delete request.notes;
  if (changes.modifications !== undefined) {
    const kept = changes.modifications;
    if (kept.length > 0) request.modifications = kept;
    else delete request.modifications;
    // An amount goes with its modification: one turned off takes its amount with it.
    const amounts = Object.entries(request.modificationAmounts ?? {}).filter(([id]) => kept.includes(id));
    if (amounts.length > 0) request.modificationAmounts = Object.fromEntries(amounts);
    else delete request.modificationAmounts;
  }
  if (changes.setStyle === null) {
    delete request.setStyle;
    delete request.stages;
  } else if (changes.setStyle !== undefined) {
    request.setStyle = changes.setStyle;
    if (changes.stages) request.stages = changes.stages;
  }
  const next: QueuedSet = {
    ...before,
    request,
    modifications: changes.modifications !== undefined ? modifications : before.modifications,
    refused: undefined,
  };
  const updated = list.slice();
  updated[at] = next;
  return writeOutbox(updated) ? next : null;
}

/**
 * Takes the set `id` out of the queue: deleted or discarded by the lifter, or sent. False when the
 * lifter's removal comes while the set is being sent, or storage refused it.
 */
export function removeQueued(id: string, bySender = false): boolean {
  if (!bySender && inFlight === id) return false;
  const list = readOutbox();
  if (!list.some((q) => q.id === id)) return true;
  return writeOutbox(list.filter((q) => q.id !== id));
}

/** The id the logger shows a queued set under. */
export function queuedRecordId(id: string): string {
  return QUEUED_ID_PREFIX + id;
}

/** The queue id behind a logged set's id, or `null` for a set the server has. */
export function queuedIdOf(recordId: string): string | null {
  return recordId.startsWith(QUEUED_ID_PREFIX) ? recordId.slice(QUEUED_ID_PREFIX.length) : null;
}

/** A queued set as the logger shows it. */
export function queuedLoggedSet(queued: QueuedSet): LoggedSet {
  const r = queued.request;
  const set: LoggedSet = {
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
  return set;
}

/** Sends one queued set; `createLiftRecord` with the set's id as its idempotency key. */
export type SendQueued = (queued: QueuedSet) => Promise<LiftRecordResponse>;

let sending: Promise<void> | null = null;
/** The set being sent right now, which can't be edited or removed until its send settles. */
let inFlight: string | null = null;

/**
 * Sends the queue, oldest first, one at a time. A sent set leaves the queue and its listeners get
 * the stored record. A failure a resend can fix stops the run, to be tried again later. A refusal
 * marks that set with the server's message and goes on to the next, since sets don't depend on
 * each other. A run already going in this tab is joined rather than started twice; another tab
 * sending the same set is harmless, since the key stores it once.
 */
export function sendQueued(send: SendQueued, refusalMessage: (err: unknown) => string): Promise<void> {
  if (sending) return sending;
  // Cleared in a `finally` chained after the assignment: a run with nothing to await settles at
  // once, and clearing inside it would come before `sending` is set, leaving it set for good.
  sending = drain(send, refusalMessage).finally(() => {
    sending = null;
  });
  return sending;
}

async function drain(send: SendQueued, refusalMessage: (err: unknown) => string): Promise<void> {
  for (const queued of readOutbox()) {
    if (queued.refused !== undefined) continue;
    // Edited or removed since the run began: read it again.
    const current = readOutbox().find((q) => q.id === queued.id);
    if (!current || current.refused !== undefined) continue;
    inFlight = current.id;
    try {
      const record = await send(current);
      // Said first, so a logger swaps in the stored set before the queue's change removes the queued one.
      emit({ type: 'sent', id: current.id, record });
      removeQueued(current.id, true);
    } catch (err) {
      if (isResendable(err)) return;
      const list = readOutbox();
      writeOutbox(list.map((q) => (q.id === current.id ? { ...q, refused: refusalMessage(err) } : q)));
    } finally {
      inFlight = null;
    }
  }
}

/** The queue, kept current. */
export function useOutbox(): QueuedSet[] {
  return useSyncExternalStore(
    (onChange) => subscribeOutbox(onChange),
    readOutbox,
    () => EMPTY,
  );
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
