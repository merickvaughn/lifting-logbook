/**
 * Where `/sign-in/from-app` goes once the browser is signed in: the `to` it was given when that is
 * a path on this site, else home. Anything else (another site, `//host`, `/\host`) could send a
 * freshly signed-in browser somewhere a link's author chose.
 */
export function appDestination(to: string | string[] | undefined): string {
  if (typeof to !== 'string') return '/';
  try {
    const base = 'https://app.invalid';
    const url = new URL(to, base);
    // Checked after parsing, on the path the browser will follow: `/.//host` and `/./\host`
    // start with one slash but come out as `//host`, which a browser reads as another site.
    if (url.origin !== base || !to.startsWith('/') || url.pathname.startsWith('//')) return '/';
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}

/** The one-time token, from the URL's fragment: a fragment never reaches the server or its logs. */
export function ticketFromHash(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('ticket') || null;
}

/**
 * The app's user id, from the fragment (#3321): a hint, not proof. A signed-in browser whose user
 * it names goes straight on; any other value, or none, makes the page ask which account to use.
 */
export function accountHintFromHash(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('user') || null;
}
