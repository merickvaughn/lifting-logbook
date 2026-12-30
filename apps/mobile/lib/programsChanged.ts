/**
 * Says that the lifter's custom programs, or which program is active, changed (#3251): the program
 * editor saves on its own screen, and More → Programs, still mounted under it, reads its list and
 * settings again when this fires. So does More → Proposed additions, since a save can promote an
 * entry or move a lift onto the list (#3327).
 *
 * Not `useFocusEffect`, as History and Manage Lifts use: a focus read would refetch on every
 * return to Programs, from any screen, where this reads only after a write. It also lets the
 * Programs screen be tested without a navigator.
 */
const listeners = new Set<() => void>();

/** Calls `listener` on each change, until the returned function is called. */
export function onProgramsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tells every listener the programs changed. */
export function programsChanged(): void {
  for (const listener of [...listeners]) listener();
}
