type NavigationType = 'push' | 'replace' | 'traverse';

let last: NavigationType | null = null;
let count = 0;

export function recordNavigation(type: NavigationType): void {
  last = type;
  count += 1;
}

/**
 * How many router navigations have started. A page that rewrites its own address with
 * `history.replaceState` (the non-cycle workout) changes the path without adding one.
 */
export function navigationCount(): number {
  return count;
}

/**
 * True when a link or the router brought us here. False after Back or Forward, and on a
 * document load, where the browser restores the scroll position itself.
 */
export function arrivedByLink(): boolean {
  return last === 'push' || last === 'replace';
}
