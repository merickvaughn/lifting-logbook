/* The site's service worker (#3081). It exists only for the workout timer's phone notification:
 * Chrome shows a page's notification, with buttons, only through a service worker. It has no fetch
 * handler and caches nothing, so every page and API call goes to the network as before.
 *
 * Update path: the browser checks this file on navigation and at registration (served from
 * /public, outside Clerk, with no long cache). A new copy takes over at once: `skipWaiting` and
 * `clients.claim`, since it holds no state an old page depends on. To remove it, ship a copy that
 * calls `self.registration.unregister()`.
 *
 * A button tap is passed to the open pages with the tap's time, so the run is paused or skipped as
 * of the tap even if a page acts on it later. A page that applied it answers `true` on the
 * message's port. With no answer in time: the run's tab is focused, which wakes a frozen page to
 * handle the message already queued for it; with no such tab, the run's workout is opened and the
 * action posted to it until it answers. The action never travels in an address, so no link can
 * act on a run.
 *
 * The notification isn't closed here: the page replaces it, and a tap that changes nothing (an
 * out-of-date Pause) leaves it showing.
 */

/* global self */

// Keep in step with TIMER_ACTION_MESSAGE in packages/view-models/src/timerNotification.ts.
const TIMER_MESSAGE = 'll-timer-action';
// Under the second Firefox allows `focus()` and `openWindow()` after a click.
const ANSWER_MS = 800;
// A page just opened answers once it has read its saved run: asked every 2 s (up to 1 s for its
// answer, then a 1 s wait), 10 times, so a slow cold start still gets the tap within about 20 s.
const OPENED_TRIES = 10;
const OPENED_RETRY_MS = 1000;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/** Sends the action to one window and resolves `true` if it answers yes within `ms`. */
function ask(client, message, ms) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), ms);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data === true);
    };
    client.postMessage(message, [channel.port2]);
  });
}

/** Resolves `true` as soon as any window answers yes, `false` once all said no or time ran out. */
function anyAnswers(windows, message) {
  if (windows.length === 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    let left = windows.length;
    for (const client of windows) {
      ask(client, message, ANSWER_MS).then((yes) => {
        left -= 1;
        if (yes) resolve(true);
        else if (left === 0) resolve(false);
      });
    }
  });
}

/** A window op the browser may refuse (no user activation left): a refusal is the same as none. */
function attempt(promise) {
  return promise.catch(() => null);
}

async function handleClick(event) {
  const data = event.notification.data || {};
  const url = typeof data.url === 'string' ? data.url : '/';
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // The page the run is on, by its path: `data.url` is that page's `location.pathname`.
  const ofWorkout = windows.filter((client) => new URL(client.url).pathname === url);

  // The notification itself, not a button: go to the timer.
  if (!event.action) {
    return ofWorkout[0] ? attempt(ofWorkout[0].focus()) : attempt(self.clients.openWindow(url));
  }

  const message = { type: TIMER_MESSAGE, action: event.action, at: Date.now(), id: `${Date.now()}-${Math.random()}` };
  if (await anyAnswers(windows, message)) return undefined;
  if (ofWorkout[0]) return attempt(ofWorkout[0].focus());
  const opened = await attempt(self.clients.openWindow(url));
  if (!opened) return undefined;
  // Looked up again each time: a page that redirects while it loads is a new window.
  for (let i = 0; i < OPENED_TRIES; i += 1) {
    const current = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(
      (client) => new URL(client.url).pathname === url,
    );
    if (await anyAnswers(current.length > 0 ? current : [opened], message)) return undefined;
    await new Promise((resolve) => setTimeout(resolve, OPENED_RETRY_MS));
  }
  return undefined;
}

self.addEventListener('notificationclick', (event) => {
  event.waitUntil(handleClick(event));
});
