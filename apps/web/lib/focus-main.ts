/**
 * The id the skip link's `href` names (#2573). Without JavaScript, or for a tool that reads the
 * `href` (axe's `skip-link` rule), the link needs an element with this id: the authed layout's
 * `SkipTarget`, or a public page's `<main>`. Following the fragment moves the browser's Tab
 * starting point there; the element itself takes no `tabindex`, so a click inside it can't take focus. Kept out of the `'use client'`
 * SkipLink module so a server component reads the string, not a client reference.
 */
export const SKIP_TARGET_ID = 'main';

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
