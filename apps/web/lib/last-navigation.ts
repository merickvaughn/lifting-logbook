type NavigationType = 'push' | 'replace' | 'traverse';

let last: NavigationType | null = null;

export function recordNavigation(type: NavigationType): void {
  last = type;
}

/**
 * True when a link or the router brought us here. False after Back or Forward, and on a
 * document load, where the browser restores the scroll position itself.
 */
export function arrivedByLink(): boolean {
  return last === 'push' || last === 'replace';
}
