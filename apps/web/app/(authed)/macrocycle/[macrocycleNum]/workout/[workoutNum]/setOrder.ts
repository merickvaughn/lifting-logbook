/**
 * The earliest of a lift's working sets before `setNum` that isn't done, or `null` when every one
 * is (#2885). Until then the set's Log waits, so a mis-tap mid-set can't log set 2 before set 1.
 * `isDone` says whether a set is logged or, where the page can skip one, skipped.
 */
export function firstOpenSetBefore(
  sets: readonly { setNum: number }[],
  setNum: number,
  isDone: (setNum: number) => boolean,
): number | null {
  const open = sets.filter((s) => s.setNum < setNum && !isDone(s.setNum)).map((s) => s.setNum);
  return open.length === 0 ? null : Math.min(...open);
}
