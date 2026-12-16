/**
 * Moves keyboard focus to `target`, by default the page's `<main>`, found when it is used, because
 * pages, layouts and shared components each render their own `<main>` and none needs an id for this.
 * Does nothing when there is no target.
 */
export function focusMain(target: HTMLElement | null = document.querySelector('main')): void {
  if (!target) return;
  // Makes it focusable by script only, so it never becomes a Tab stop of its own.
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  // Without preventScroll the browser scrolls a tall <main> to the very top of the viewport,
  // under the sticky header, hiding the page's title.
  target.focus({ preventScroll: true });
}
