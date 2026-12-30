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

/** How long a write's message waits for a list that mounts after it; later, it's out of context. */
export const UNSEEN_FOR_MS = 10_000;

/** What the last write did and when, kept for a list that mounts just after it. */
let unseen: { done: string; at: number } | undefined;

/** Takes what the last write did, once, if it was in the last few seconds. */
export function takeSupplementsDone(now: number = Date.now()): string | undefined {
  const kept = unseen;
  unseen = undefined;
  return kept && now - kept.at <= UNSEEN_FOR_MS ? kept.done : undefined;
}

/** Tells every listener the stack changed, and what changed it. */
export function supplementsChanged(done?: string): void {
  if (done !== undefined) unseen = { done, at: Date.now() };
  for (const listener of [...listeners]) listener(done);
}
