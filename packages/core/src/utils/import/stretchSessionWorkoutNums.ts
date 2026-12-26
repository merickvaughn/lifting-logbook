/**
 * The workout number of each session in one stretch of imported history, in session order, from
 * the `Workout #` values each session's rows carry (decision 6 of the import macrocycle assignment
 * proposal, as the owner settled it for #1297).
 *
 * - A session with numbers takes its lowest.
 * - A session with none takes the lowest number above the session before it that the stretch's
 *   file numbers don't use and no earlier blank session has taken. Before the stretch's first
 *   number it counts up from 1 the same way, so blanks A, #5, C, #6 are 1, 5, 7, 6.
 *
 * Every session therefore gets its own workout, and a blank one never merges into a numbered one.
 * A stretch with no numbers at all is numbered 1, 2, 3 by position. Numbers never cross a stretch
 * boundary. `mode=assign`'s session numbers, its completed-workout count and the commit's stored
 * numbers all come from here, so the three can't disagree.
 */
export function stretchSessionWorkoutNums(sessions: ReadonlyArray<readonly number[]>): number[] {
  const taken = new Set<number>();
  for (const nums of sessions) for (const num of nums) taken.add(num);
  let above = 0;
  return sessions.map((nums) => {
    if (nums.length > 0) {
      // A loop, not `Math.min(...nums)`: one day can hold every row of a large file.
      let low = Infinity;
      let high = -Infinity;
      for (const num of nums) {
        if (num < low) low = num;
        if (num > high) high = num;
      }
      above = high;
      return low;
    }
    let num = above + 1;
    while (taken.has(num)) num++;
    taken.add(num);
    above = num;
    return num;
  });
}
