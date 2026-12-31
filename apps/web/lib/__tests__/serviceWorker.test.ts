import { readFileSync } from 'fs';
import { join } from 'path';
import { TIMER_ACTION_MESSAGE } from '@lifting-logbook/view-models/timer';

/**
 * `public/sw.js` (#3081), run against a stand-in for the service worker's global: what a tap on the
 * timer's notification, or on one of its buttons, does.
 */

const SOURCE = readFileSync(join(__dirname, '../../public/sw.js'), 'utf8');

type Listener = (event: unknown) => void;

interface FakeClient {
  url: string;
  focus: jest.Mock;
  postMessage: jest.Mock;
}

/** A window that answers a button message on its port with `answer`, or never when `null`. */
function windowAt(path: string, answer: boolean | null): FakeClient {
  return {
    url: `https://logbook.test${path}`,
    focus: jest.fn(async () => undefined),
    postMessage: jest.fn((_message: unknown, ports: { postMessage: (value: unknown) => void }[]) => {
      if (answer !== null) ports[0]?.postMessage(answer);
    }),
  };
}

/** A MessageChannel whose second port delivers straight to the first's `onmessage`. */
class FakeChannel {
  port1: { onmessage: ((event: { data: unknown }) => void) | null } = { onmessage: null };
  port2 = { postMessage: (data: unknown) => this.port1.onmessage?.({ data }) };
}

function load(windows: FakeClient[]) {
  const listeners = new Map<string, Listener>();
  const self = {
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: jest.fn(),
    clients: {
      claim: jest.fn(async () => undefined),
      matchAll: jest.fn(async () => windows),
      openWindow: jest.fn(async (_url: string) => null),
    },
  };
  new Function('self', 'MessageChannel', SOURCE)(self, FakeChannel);
  async function click(action: string) {
    let done: Promise<unknown> = Promise.resolve();
    const notification = { close: jest.fn(), data: { url: '/macrocycle/1/workout/3/timer' } };
    listeners.get('notificationclick')?.({
      action,
      notification,
      waitUntil: (promise: Promise<unknown>) => {
        done = promise;
      },
    });
    return { notification, done };
  }
  return { self, listeners, click };
}

// spec: rule-334
describe('public/sw.js (#3081)', () => {
  afterEach(() => jest.useRealTimers());

  it('caches nothing: it has no fetch handler, and takes over at once', () => {
    const { self, listeners } = load([]);
    expect(listeners.has('fetch')).toBe(false);
    listeners.get('install')?.({});
    expect(self.skipWaiting).toHaveBeenCalled();
  });

  it('passes a button to the page with the tap time, and opens nothing when the page answers', async () => {
    const page = windowAt('/macrocycle/1/workout/3/timer', true);
    const { self, click } = load([page]);
    const before = Date.now();
    const { notification, done } = await click('pause');
    await done;

    // Left showing: the page replaces it, and a tap that changed nothing keeps it.
    expect(notification.close).not.toHaveBeenCalled();
    expect(page.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: TIMER_ACTION_MESSAGE, action: 'pause', at: expect.any(Number) }),
      expect.anything(),
    );
    expect(page.postMessage.mock.calls[0][0].at).toBeGreaterThanOrEqual(before);
    expect(page.focus).not.toHaveBeenCalled();
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it("wakes the run's page by focusing it when it doesn't answer (a frozen page)", async () => {
    jest.useFakeTimers();
    const page = windowAt('/macrocycle/1/workout/3/timer', null);
    const { self, click } = load([page]);
    const { done } = await click('skip');
    await jest.advanceTimersByTimeAsync(2000);
    await done;

    expect(page.focus).toHaveBeenCalled();
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it('settles on the first page that applies it, without waiting on pages that never answer', async () => {
    jest.useFakeTimers();
    const silent = windowAt('/settings', null);
    const page = windowAt('/macrocycle/1/workout/3/timer', true);
    const { self, click } = load([silent, page]);
    const { done } = await click('pause');
    let settled = false;
    void done.then(() => (settled = true));
    await jest.advanceTimersByTimeAsync(0);

    expect(settled).toBe(true);
    expect(page.focus).not.toHaveBeenCalled();
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it('opens the run’s workout when no page takes it, and posts the action to it until it applies it', async () => {
    jest.useFakeTimers();
    const other = windowAt('/dashboard', false);
    const opened = windowAt('/macrocycle/1/workout/3/timer', null);
    let answers = 0;
    // Still reading its saved run for the first two asks, then applies it.
    opened.postMessage.mockImplementation((_message: unknown, ports: { postMessage: (value: unknown) => void }[]) => {
      answers += 1;
      ports[0]?.postMessage(answers >= 3);
    });
    const { self, click } = load([other]);
    self.clients.openWindow.mockResolvedValue(opened as never);
    const { done } = await click('resume');
    await jest.advanceTimersByTimeAsync(5000);
    await done;

    // The address carries no action: no link can act on a run.
    expect(self.clients.openWindow).toHaveBeenCalledWith('/macrocycle/1/workout/3/timer');
    expect(opened.postMessage).toHaveBeenCalledTimes(3);
    expect(opened.postMessage.mock.calls[0]?.[0]).toMatchObject({ type: TIMER_ACTION_MESSAGE, action: 'resume' });
    expect(other.focus).not.toHaveBeenCalled();
  });

  it('gives up quietly when the browser refuses to focus or open a window', async () => {
    jest.useFakeTimers();
    const page = windowAt('/macrocycle/1/workout/3/timer', null);
    page.focus.mockRejectedValue(new Error('not allowed'));
    const { click } = load([page]);
    const { done } = await click('skip');
    await jest.advanceTimersByTimeAsync(1000);
    await expect(done).resolves.toBeNull();
  });

  it('a tap on the notification itself goes to the timer', async () => {
    const page = windowAt('/macrocycle/1/workout/3/timer', true);
    const { self, click } = load([page]);
    const { done } = await click('');
    await done;

    expect(page.focus).toHaveBeenCalled();
    expect(page.postMessage).not.toHaveBeenCalled();
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });
});
