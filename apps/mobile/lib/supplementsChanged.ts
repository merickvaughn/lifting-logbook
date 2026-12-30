/**
 * Says that the lifter's supplement stack changed on the phone (#3306): the form, the detail
 * screen and Edit stack save on their own screens, and the screens still mounted under them read
 * the stack again when this fires. `done` is what the write did, in words, for the list to show.
 *
 * Not `useFocusEffect`: a focus read would refetch on every return to the list, from any screen,
 * where this reads only after a write, as `programsChanged` does (#3251).
 */
const listeners = new Set<(done?: string) => void>();

/** Calls `listener` on each change, until the returned function is called. */
export function onSupplementsChanged(listener: (done?: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The phone's client error log for Supplements: a write or lookup that failed, as one greppable
 * `[supplements] <operation> failed` line in the device log with ids and counts only, never what
 * the lifter typed. The screen shows its own message beside it.
 */
export function logSupplementError(operation: string, error: unknown, context?: Record<string, string | number>): void {
  const summary = error instanceof Error ? { name: error.name, message: error.message } : String(error);
  console.warn(`[supplements] ${operation} failed`, context ?? {}, summary);
}

/** What the last write did, kept for a list that mounts after it, as one opened from a link does. */
let unseen: string | undefined;

/** Takes what the last write did, once: the list shows it when it mounts after the write. */
export function takeSupplementsDone(): string | undefined {
  const done = unseen;
  unseen = undefined;
  return done;
}

/** Tells every listener the stack changed, and what changed it. */
export function supplementsChanged(done?: string): void {
  if (done !== undefined) unseen = done;
  for (const listener of [...listeners]) listener(done);
}
