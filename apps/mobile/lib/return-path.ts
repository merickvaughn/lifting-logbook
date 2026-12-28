/**
 * The page to open after sign-in (#3117): a link to a page, opened while signed out, goes to
 * sign-in with that page in `to`, and comes back to it once the lifter is signed in. Only a path
 * inside the app is followed; anything else (another site, a relative path, sign-in itself) opens
 * Today.
 */
export function returnPath(to: string | string[] | undefined): string {
  if (typeof to !== 'string' || !to.startsWith('/') || to.startsWith('//') || to.includes('\\')) return '/';
  if (to === '/sign-in' || to.startsWith('/sign-in/') || to.startsWith('/sign-in?')) return '/';
  return to;
}
