/* The site's service worker (#3081). It exists only for the workout timer's phone notification:
 * Chrome shows a page's notification, with buttons, only through a service worker. It has no fetch
 * handler and caches nothing, so every page and API call goes to the network as before.
 *
 * Update path: the browser checks this file on navigation and at registration (served from
 * /public, outside Clerk, with no long cache). A new copy takes over at once: `skipWaiting` and
 * `clients.claim`, since it holds no state an old page depends on.
 *
 * A button tap is passed to the page running the timer, with the tap's time, so the run is paused
 * or skipped as of the tap even if the page wakes later. A page that handles it answers on the
 * message's port. With no answer: a tab of the run's workout is focused, which wakes a frozen
 * page to handle the queued message; with no such tab, the timer page opens with the action in
 * its address, and applies it.
 */

/* global self */

const TIMER_MESSAGE = 'll-timer-action';
const ANSWER_MS = 1500;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/** Sends the action to one window and resolves `true` if it answers in time. */
function ask(client, message) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), ANSWER_MS);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data === true);
    };
    client.postMessage(message, [channel.port2]);
  });
}

async function handleClick(event) {
  const data = event.notification.data || {};
  const url = typeof data.url === 'string' ? data.url : '/';
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // The page the run is on, by its path: `data.url` is that page's `location.pathname`.
  const ofWorkout = windows.filter((client) => new URL(client.url).pathname === url);

  // The notification itself, not a button: go to the timer.
  if (!event.action) {
    if (ofWorkout[0]) return ofWorkout[0].focus();
    return self.clients.openWindow(url);
  }

  const message = { type: TIMER_MESSAGE, action: event.action, at: Date.now(), id: `${Date.now()}-${Math.random()}` };
  const answers = await Promise.all(windows.map((client) => ask(client, message)));
  if (answers.some(Boolean)) return undefined;
  if (ofWorkout[0]) return ofWorkout[0].focus();
  const params = new URLSearchParams({ timerAction: message.action, at: String(message.at), id: message.id });
  return self.clients.openWindow(`${url}?${params}`);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(handleClick(event));
});
