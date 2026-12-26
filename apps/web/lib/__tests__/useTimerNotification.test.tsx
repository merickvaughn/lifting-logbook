import { act, renderHook, waitFor } from '@testing-library/react';
import { buildTimerQueue, defaultTimerSettings } from '@lifting-logbook/core';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import { TIMER_ACTION_MESSAGE, TIMER_NOTIFICATION_TAG } from '../timerNotification';
import { NOTIFY_ASKED_KEY, useTimerNotification } from '../useTimerNotification';
import type { UseTimerNotificationArgs } from '../useTimerNotification';
import { makeRun } from './support/timerRunFixture';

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
const shown: { title: string; options: Record<string, unknown>; close: jest.Mock }[] = [];
const registration = {
  showNotification: jest.fn(async (title: string, options: Record<string, unknown>) => {
    shown.push({ title, options, close: jest.fn() });
  }),
  getNotifications: jest.fn(async ({ tag }: { tag: string }) => shown.filter((n) => n.options.tag === tag)),
};
const messageListeners = new Set<(event: MessageEvent) => void>();
const requestPermission = jest.fn(async () => 'granted' as NotificationPermission);
let permission: NotificationPermission = 'granted';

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
      register: jest.fn(async () => registration),
      ready: Promise.resolve(registration),
      getRegistration: jest.fn(async () => registration),
      addEventListener: (_type: string, listener: (event: MessageEvent) => void) => messageListeners.add(listener),
      removeEventListener: (_type: string, listener: (event: MessageEvent) => void) =>
        messageListeners.delete(listener),
    },
  });
});

beforeEach(() => {
  shown.length = 0;
  permission = 'granted';
  localStorage.clear();
  jest.clearAllMocks();
});

function args(overrides: Partial<UseTimerNotificationArgs> = {}): UseTimerNotificationArgs {
  return {
    enabled: true,
    run: makeRun({ idx: 0, startedAt: Date.now() }),
    phase: first ?? null,
    hydrated: true,
    apply: jest.fn(),
    ...overrides,
  };
}

/** Sends a button tap as `public/sw.js` does, and returns what the page answered on the port. */
function tap(action: string, id = 'tap-1'): boolean | undefined {
  let answer: boolean | undefined;
  const port = { postMessage: (value: boolean) => (answer = value) };
  act(() => {
    messageListeners.forEach((listener) =>
      listener({ data: { type: TIMER_ACTION_MESSAGE, action, at: 1234, id }, ports: [port] } as unknown as MessageEvent),
    );
  });
  return answer;
}

// spec: rule-330
describe('useTimerNotification (#3081)', () => {
  it('shows the phase while a run is active, replaced in place at the next phase', async () => {
    const { rerender } = renderHook((props: UseTimerNotificationArgs) => useTimerNotification(props), {
      initialProps: args(),
    });
    await waitFor(() => expect(shown).toHaveLength(1));
    expect(shown[0]?.title).toContain(first?.label);
    expect(shown[0]?.options).toMatchObject({ tag: TIMER_NOTIFICATION_TAG, silent: true });

    rerender(args({ run: makeRun({ idx: 1, startedAt: Date.now() }), phase: second ?? null }));
    await waitFor(() => expect(shown).toHaveLength(2));
    expect(shown[1]?.title).toContain(second?.label);
    expect(shown[1]?.options.tag).toBe(TIMER_NOTIFICATION_TAG);
  });

  it('removes it when the run ends, and when the setting is turned off', async () => {
    const { rerender } = renderHook((props: UseTimerNotificationArgs) => useTimerNotification(props), {
      initialProps: args(),
    });
    await waitFor(() => expect(shown).toHaveLength(1));
    rerender(args({ enabled: false }));
    await waitFor(() => expect(shown[0]?.close).toHaveBeenCalled());

    shown.length = 0;
    rerender(args());
    await waitFor(() => expect(shown).toHaveLength(1));
    rerender(args({ run: null, phase: null }));
    await waitFor(() => expect(shown[0]?.close).toHaveBeenCalled());
  });

  it('shows nothing without the permission', async () => {
    permission = 'denied';
    const { result } = renderHook(() => useTimerNotification(args()));
    await waitFor(() => expect(result.current.permission).toBe('denied'));
    expect(registration.showNotification).not.toHaveBeenCalled();
    expect(navigator.serviceWorker.register).not.toHaveBeenCalled();
  });

  it('asks the permission at most once from a Start, and again only when turned on', async () => {
    permission = 'default';
    const { result } = renderHook(() => useTimerNotification(args()));
    act(() => result.current.askPermission({ once: true }));
    act(() => result.current.askPermission({ once: true }));
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(NOTIFY_ASKED_KEY)).not.toBeNull();
    // Turning the setting on asks again, while the browser still hasn't been answered.
    act(() => result.current.askPermission());
    expect(requestPermission).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.permission).toBe('granted'));
  });

  it('applies a button tap once, as of the tap, and tells the service worker it did', async () => {
    const apply = jest.fn();
    renderHook(() => useTimerNotification(args({ apply })));
    await waitFor(() => expect(shown).toHaveLength(1));

    expect(tap('pause')).toBe(true);
    expect(apply).toHaveBeenCalledWith('pause', 1234);
    // The same tap reaching this page again (another tab, a woken page) does nothing more.
    expect(tap('pause')).toBe(true);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('answers no when it has no run, so the service worker opens the timer', () => {
    const apply = jest.fn();
    renderHook(() => useTimerNotification(args({ apply, run: null, phase: null })));
    expect(tap('skip')).toBe(false);
    expect(apply).not.toHaveBeenCalled();
  });

  it('applies a tap carried in the address once the saved run is read, and clears the address', () => {
    window.history.replaceState(null, '', '/macrocycle/1/workout/3/timer?timerAction=skip&at=999&id=tap-9');
    const apply = jest.fn();
    const { rerender } = renderHook((props: UseTimerNotificationArgs) => useTimerNotification(props), {
      initialProps: args({ apply, hydrated: false }),
    });
    expect(apply).not.toHaveBeenCalled();

    rerender(args({ apply, hydrated: true }));
    expect(apply).toHaveBeenCalledWith('skip', 999);
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/macrocycle/1/workout/3/timer');
  });
});
