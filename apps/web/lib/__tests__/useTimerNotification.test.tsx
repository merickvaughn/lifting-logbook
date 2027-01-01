import { act, renderHook, waitFor } from '@testing-library/react';
import { buildTimerQueue, defaultTimerSettings } from '@lifting-logbook/core';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import { logClientError } from '../log-client-error';
import { TIMER_ACTION_MESSAGE, TIMER_NOTIFICATION_TAG } from '@lifting-logbook/view-models/timer';
import {
  NOTIFY_ASKED_KEY,
  UNFINISHED_NOTIFICATION_TAG,
  closeUnfinishedNotification,
  showUnfinishedNotification,
  useTimerNotification,
} from '../useTimerNotification';
import type { UseTimerNotificationArgs } from '../useTimerNotification';
import { makeRun } from '@lifting-logbook/view-models/test-support/timerRunFixture';

jest.mock('../log-client-error', () => ({ logClientError: jest.fn() }));

const LIFTS: TimerLiftPlan[] = [
  {
    lift: 'Bench Press',
    sets: [
      { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
      { type: 'work', setLabel: 'Set 2', spec: '5 × 200 lbs' },
    ],
  },
];
const queue = buildTimerQueue(LIFTS, defaultTimerSettings());
const [first, second] = queue;
if (!first || !second) throw new Error('the fixture plan has two phases');

// The browser pieces jsdom lacks: Notification, and a service worker that records what it shows.
// `data` is the notification's own copy of `options.data`, as on a real Notification.
type Shown = { title: string; options: Record<string, unknown>; data?: unknown; close: jest.Mock };
const shown: Shown[] = [];
const showNotification = async (title: string, options: Record<string, unknown>) => {
  shown.push({ title, options, data: options.data, close: jest.fn() });
};
const registration = {
  showNotification: jest.fn(showNotification),
  getNotifications: jest.fn(async ({ tag }: { tag: string }) => shown.filter((n) => n.options.tag === tag)),
};
const messageListeners = new Set<(event: MessageEvent) => void>();
let permission: NotificationPermission = 'granted';
const requestPermission = jest.fn(async () => {
  permission = 'granted';
  return permission;
});
const register = jest.fn(async (_url: string) => registration);

beforeAll(() => {
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: {
      get permission() {
        return permission;
      },
      requestPermission: () => requestPermission(),
    },
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register: (url: string) => register(url),
      ready: Promise.resolve(registration),
      getRegistration: jest.fn(async () => registration),
      addEventListener: (_type: string, listener: (event: MessageEvent) => void) => messageListeners.add(listener),
      removeEventListener: (_type: string, listener: (event: MessageEvent) => void) =>
        messageListeners.delete(listener),
    },
  });
});

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}

beforeEach(() => {
  shown.length = 0;
  permission = 'granted';
  localStorage.clear();
  setVisibility('visible');
  jest.clearAllMocks();
  // A visible page is in front only with its window focused (#3387).
  jest.spyOn(document, 'hasFocus').mockReturnValue(true);
  // Reset, not cleared: a test that failed before using a `…Once` would leave it for the next.
  register.mockReset().mockImplementation(async () => registration);
  registration.showNotification.mockReset().mockImplementation(showNotification);
  registration.getNotifications
    .mockReset()
    .mockImplementation(async ({ tag }: { tag: string }) => shown.filter((n) => n.options.tag === tag));
  requestPermission.mockReset().mockImplementation(async () => {
    permission = 'granted';
    return permission;
  });
});

afterEach(() => jest.restoreAllMocks());

function args(overrides: Partial<UseTimerNotificationArgs> = {}): UseTimerNotificationArgs {
  return {
    enabled: true,
    run: makeRun({ idx: 0, startedAt: Date.now() }),
    phase: first,
    fromOtherTab: false,
    apply: jest.fn(),
    ...overrides,
  };
}

function mount(initial: UseTimerNotificationArgs = args()) {
  return renderHook((props: UseTimerNotificationArgs) => useTimerNotification(props), { initialProps: initial });
}

/** Sends a button tap as `public/sw.js` does, and returns what the page answered on the port. */
function tap(action: string, id = 'tap-1', at = 1234): boolean | undefined {
  let answer: boolean | undefined;
  const port = { postMessage: (value: boolean) => (answer = value) };
  act(() => {
    messageListeners.forEach((listener) =>
      listener({ data: { type: TIMER_ACTION_MESSAGE, action, at, id }, ports: [port] } as unknown as MessageEvent),
    );
  });
  return answer;
}

/** A promise held open until `release` is called. */
function held() {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

// spec: rule-334
describe('useTimerNotification (#3081)', () => {
  it('shows the phase while a run is active, replaced in place at the next phase', async () => {
    const { rerender } = mount();
    await waitFor(() => expect(shown).toHaveLength(1));
    expect(shown[0]?.title).toContain(first.label);
    expect(shown[0]?.options).toMatchObject({ tag: TIMER_NOTIFICATION_TAG, silent: true });

    rerender(args({ run: makeRun({ idx: 1, startedAt: Date.now() }), phase: second }));
    await waitFor(() => expect(shown).toHaveLength(2));
    expect(shown[1]?.title).toContain(second.label);
    expect(shown[1]?.options.tag).toBe(TIMER_NOTIFICATION_TAG);
  });

  it('removes it when the run ends, and when the setting is turned off', async () => {
    const { rerender } = mount();
    await waitFor(() => expect(shown).toHaveLength(1));
    rerender(args({ enabled: false }));
    await waitFor(() => expect(shown[0]?.close).toHaveBeenCalled());

    shown.length = 0;
    rerender(args());
    await waitFor(() => expect(shown).toHaveLength(1));
    rerender(args({ run: null, phase: null }));
    await waitFor(() => expect(shown[0]?.close).toHaveBeenCalled());
  });

  it("leaves another page's notification alone: one that never showed it doesn't close it", async () => {
    const running: Shown = { title: 'Set · ends 10:05', options: { tag: TIMER_NOTIFICATION_TAG }, close: jest.fn() };
    shown.push(running);
    // Another workout's page, or a page still reading its run: no run here.
    const { rerender } = mount(args({ run: null, phase: null }));
    rerender(args({ run: null, phase: null, enabled: false }));
    await act(async () => undefined);
    expect(running.close).not.toHaveBeenCalled();
  });

  it("removes only its own: another tab's notification for a run that replaced this one stays", async () => {
    const { rerender } = mount();
    await waitFor(() => expect(shown).toHaveLength(1));
    // Another tab started another workout and showed its own; this tab's run ends.
    const theirs: Shown = { title: 'Rest · ends 10:05', options: { tag: TIMER_NOTIFICATION_TAG }, data: { owner: 'tab-b' }, close: jest.fn() };
    shown.push(theirs);
    rerender(args({ run: null, phase: null }));
    await waitFor(() => expect(shown[0]?.close).toHaveBeenCalled());
    expect(theirs.close).not.toHaveBeenCalled();
  });

  it('gives up a show when the service worker never activates, and registers again next time', async () => {
    jest.useFakeTimers();
    const container = navigator.serviceWorker as unknown as { ready: Promise<unknown> };
    const ready = container.ready;
    container.ready = new Promise(() => undefined);
    try {
      const { rerender } = mount();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      expect(logClientError).toHaveBeenCalledWith('timerNotificationShow', expect.any(Error));

      container.ready = ready;
      rerender(args({ run: makeRun({ idx: 1, startedAt: Date.now() }), phase: second }));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(shown).toHaveLength(1);
      expect(register).toHaveBeenCalledTimes(2);
    } finally {
      container.ready = ready;
      jest.useRealTimers();
    }
  });

  it('removes it even when the run ends while it is still being shown', async () => {
    const showing = held();
    registration.showNotification.mockImplementationOnce(async (title: string, options: Record<string, unknown>) => {
      await showing.promise;
      shown.push({ title, options, data: options.data, close: jest.fn() });
    });
    const { rerender } = mount();
    rerender(args({ run: null, phase: null }));
    await act(async () => showing.release());
    await waitFor(() => expect(shown[0]?.close).toHaveBeenCalled());
  });

  it('sounds for a phase this page began while hidden, never for one another tab began', async () => {
    const { rerender } = mount();
    await waitFor(() => expect(shown).toHaveLength(1));
    setVisibility('hidden');

    rerender(args({ run: makeRun({ idx: 1, startedAt: Date.now() + 1 }), phase: second, fromOtherTab: true }));
    await waitFor(() => expect(shown).toHaveLength(2));
    expect(shown[1]?.options).toMatchObject({ silent: true });

    rerender(args({ run: makeRun({ idx: 0, startedAt: Date.now() + 2 }), phase: first }));
    await waitFor(() => expect(shown).toHaveLength(3));
    expect(shown[2]?.options).toMatchObject({ silent: false, renotify: true });
  });

  it('sounds for a phase begun while the page is visible but its window not focused (#3387)', async () => {
    const hasFocus = jest.spyOn(document, 'hasFocus').mockReturnValue(true);
    const { rerender } = mount();
    await waitFor(() => expect(shown).toHaveLength(1));

    rerender(args({ run: makeRun({ idx: 1, startedAt: Date.now() + 1 }), phase: second }));
    await waitFor(() => expect(shown).toHaveLength(2));
    expect(shown[1]?.options).toMatchObject({ silent: true });

    hasFocus.mockReturnValue(false);
    rerender(args({ run: makeRun({ idx: 0, startedAt: Date.now() + 2 }), phase: first }));
    await waitFor(() => expect(shown).toHaveLength(3));
    expect(shown[2]?.options).toMatchObject({ silent: false, renotify: true });

    rerender(args({ run: makeRun({ idx: 1, startedAt: Date.now() + 3 }), phase: second, fromOtherTab: true }));
    await waitFor(() => expect(shown).toHaveLength(4));
    expect(shown[3]?.options).toMatchObject({ silent: true });
  });

  it('shows nothing without the permission', async () => {
    permission = 'denied';
    const { result } = mount();
    await waitFor(() => expect(result.current.permission).toBe('denied'));
    expect(registration.showNotification).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it('registers again at the next change when registering failed, and logs the failure once', async () => {
    register.mockRejectedValueOnce(new Error('offline'));
    const { rerender } = mount();
    await waitFor(() => expect(logClientError).toHaveBeenCalledWith('timerNotificationRegister', expect.any(Error)));
    expect(shown).toHaveLength(0);

    rerender(args({ run: makeRun({ idx: 1, startedAt: Date.now() }), phase: second }));
    await waitFor(() => expect(shown).toHaveLength(1));
    expect(logClientError).toHaveBeenCalledTimes(1);
  });

  it('logs a notification it could not show or remove', async () => {
    registration.showNotification.mockRejectedValueOnce(new Error('show failed'));
    const { rerender } = mount();
    await waitFor(() => expect(logClientError).toHaveBeenCalledWith('timerNotificationShow', expect.any(Error)));

    registration.getNotifications.mockRejectedValueOnce(new Error('close failed'));
    rerender(args({ run: null, phase: null }));
    await waitFor(() => expect(logClientError).toHaveBeenCalledWith('timerNotificationClose', expect.any(Error)));
  });

  it('asks the permission at most once from a Start, and again only when turned on', async () => {
    permission = 'default';
    const { result } = mount();
    act(() => result.current.askPermission({ once: true }));
    // Answered "not now" in the browser: the next Start doesn't ask again.
    permission = 'default';
    act(() => result.current.askPermission({ once: true }));
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(NOTIFY_ASKED_KEY)).not.toBeNull();
    // Turning the setting on asks again, while the browser still hasn't been answered.
    act(() => result.current.askPermission());
    expect(requestPermission).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.permission).toBe('granted'));
  });

  it('keeps the once for a tapped start when a start comes with no tap, such as a link’s on load (#3067)', () => {
    permission = 'default';
    const activation = { isActive: false };
    Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => activation });
    try {
      const { result } = mount();
      act(() => result.current.askPermission({ once: true }));
      expect(requestPermission).not.toHaveBeenCalled();
      expect(localStorage.getItem(NOTIFY_ASKED_KEY)).toBeNull();

      activation.isActive = true;
      act(() => result.current.askPermission({ once: true }));
      expect(requestPermission).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(NOTIFY_ASKED_KEY)).not.toBeNull();
    } finally {
      delete (navigator as unknown as { userActivation?: unknown }).userActivation;
    }
  });

  it('never throws from asking, so a Start goes ahead where storage is blocked', () => {
    permission = 'default';
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const { result } = mount();
    expect(() => act(() => result.current.askPermission({ once: true }))).not.toThrow();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(logClientError).toHaveBeenCalledWith('timerNotificationStorage', expect.any(DOMException), {
      key: NOTIFY_ASKED_KEY,
    });
  });

  it('logs a permission request the browser refused', async () => {
    permission = 'default';
    requestPermission.mockRejectedValueOnce(new Error('refused'));
    const { result } = mount();
    act(() => result.current.askPermission());
    await waitFor(() => expect(logClientError).toHaveBeenCalledWith('timerNotificationPermission', expect.any(Error)));
  });

  it('applies each button tap once, as of the tap, and tells the service worker it did', async () => {
    const apply = jest.fn();
    mount(args({ apply }));
    await waitFor(() => expect(shown).toHaveLength(1));

    expect(tap('pause', 'tap-1')).toBe(true);
    expect(apply).toHaveBeenCalledWith('pause', 1234);
    expect(tap('resume', 'tap-2')).toBe(true);
    // Both taps reaching this page again, in order (a page woken with both queued), do nothing more.
    expect(tap('pause', 'tap-1')).toBe(true);
    expect(tap('resume', 'tap-2')).toBe(true);
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('counts a tap as handled only once it applied', async () => {
    const apply = jest.fn().mockImplementationOnce(() => {
      throw new Error('apply failed');
    });
    mount(args({ apply }));
    expect(() => tap('skip', 'tap-7')).toThrow('apply failed');
    // Asked again (the service worker had no answer): applied this time.
    expect(tap('skip', 'tap-7')).toBe(true);
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it("doesn't sound for a phase the lifter's own tap began", async () => {
    // A Skip on the lock screen: the page applies it, and the next phase is shown silently.
    const skipped: { rerender?: (props: UseTimerNotificationArgs) => void } = {};
    const apply: jest.Mock<void, []> = jest.fn((): void =>
      skipped.rerender?.(args({ apply, run: makeRun({ idx: 1, startedAt: Date.now() + 1 }), phase: second })),
    );
    const { rerender } = mount(args({ apply }));
    skipped.rerender = rerender;
    await waitFor(() => expect(shown).toHaveLength(1));
    setVisibility('hidden');
    tap('skip', 'tap-8');
    await waitFor(() => expect(shown.some((n) => n.title.includes(second.label))).toBe(true));
    expect(shown.at(-1)?.options).toMatchObject({ silent: true });
  });

  it('shows the notification again after a tap, which the service worker leaves in place', async () => {
    mount();
    await waitFor(() => expect(shown).toHaveLength(1));
    // A tap that changed nothing (an out-of-date Pause): the run is the same, the notification redrawn.
    tap('pause');
    await waitFor(() => expect(shown).toHaveLength(2));
  });

  it('answers no when it has no run, so the service worker opens or wakes the timer', () => {
    const apply = jest.fn();
    mount(args({ apply, run: null, phase: null }));
    expect(tap('skip')).toBe(false);
    expect(apply).not.toHaveBeenCalled();
  });
});

// spec: requirement-334
describe('the unfinished-workout reminder (#3395)', () => {
  const content = { title: "Workout 3 isn't finished.", body: '2 sets are left to log.', url: '/macrocycle/1/workout/3' };

  it('shows under its own tag, opening the workout when tapped', async () => {
    await showUnfinishedNotification(content);
    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toBe(content.title);
    expect(shown[0]?.options).toMatchObject({ body: content.body, tag: UNFINISHED_NOTIFICATION_TAG, data: { url: content.url } });
    expect(shown[0]?.options.tag).not.toBe(TIMER_NOTIFICATION_TAG);
  });

  it('shows nothing, and asks nothing, without the permission', async () => {
    permission = 'default';
    await showUnfinishedNotification(content);
    expect(shown).toHaveLength(0);
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('logs a failed show', async () => {
    registration.showNotification.mockRejectedValueOnce(new Error('blocked'));
    await showUnfinishedNotification(content);
    expect(logClientError).toHaveBeenCalledWith('unfinishedNotificationShow', expect.any(Error));
  });

  it('closes the finished workout’s reminder and leaves the timer’s', async () => {
    await showUnfinishedNotification(content);
    await registration.showNotification('Rest', { tag: TIMER_NOTIFICATION_TAG, data: { url: content.url } });
    await closeUnfinishedNotification(content.url);
    expect(shown.map((n) => n.close.mock.calls.length)).toEqual([1, 0]);
  });

  it('leaves the reminder for a newer workout, which replaced the finished one’s under the shared tag', async () => {
    await showUnfinishedNotification({ ...content, url: '/macrocycle/1/workout/4' });
    await closeUnfinishedNotification(content.url);
    expect(shown.map((n) => n.close.mock.calls.length)).toEqual([0]);
  });
});
