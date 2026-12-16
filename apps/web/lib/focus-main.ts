/**
 * Moves keyboard focus to the page's `<main>`, found when it is used, because pages, layouts and
 * shared components each render their own `<main>` and none needs an id for this.
 */
export function focusMain(): void {
  const main = document.querySelector('main');
  if (!main) return;
  // Makes <main> focusable by script only, so it never becomes a Tab stop of its own.
  if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
  // Without preventScroll the browser scrolls a tall <main> to the very top of the viewport,
  // under the sticky header, hiding the page's title.
  main.focus({ preventScroll: true });
}
