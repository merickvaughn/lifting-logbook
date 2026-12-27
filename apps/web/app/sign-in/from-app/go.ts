/**
 * A full load, so the server renders the page with the new session cookie and the browser follows
 * its fragment. Its own module, so a test can see where the page went.
 */
export function go(url: string): void {
  window.location.replace(url);
}
