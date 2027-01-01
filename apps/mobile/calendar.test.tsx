import type { FocusBlockResponse, LiftingProgramSpecResponse, PhaseStretchResponse } from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Linking, ScrollView, View } from 'react-native';

import { makeBlock } from '../../packages/view-models/src/focusBlockFixture.test-support';
import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import CalendarScreen from './app/(authed)/calendar';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
// A fixed day, so the window is Oct 2026 – Apr 2027 and which blocks run doesn't depend on the day it runs.
jest.mock('@lifting-logbook/core', () => ({ ...jest.requireActual('@lifting-logbook/core'), localToday: () => '2026-11-22' }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

// The screens the calendar opens are tested with themselves; here they only need to be somewhere.
const Elsewhere = () => null;
const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/calendar': CalendarScreen,
  '(authed)/programs': Elsewhere,
  '(authed)/programs/focus': Elsewhere,
  '(authed)/settings/phases': Elsewhere,
};

// One workout a week: 5-3-1's twelve weeks in four three-week mesocycles.
const SPEC: LiftingProgramSpecResponse[] = [
  { week: 1, lift: 'Squat', order: 1, offset: 0, increment: 5, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4', wtDecrementPct: 0, activation: 'none' },
];
const DASHBOARD = {
  program: '5-3-1',
  macrocycleNum: 1,
  macrocycleStartDate: '2026-11-02',
  weeks: [],
  dateOverrides: {},
  loggedDates: {},
  skippedWorkoutNums: [],
  completedWorkoutNums: [],
};

// Ends in eight days, so its card asks what follows.
const SHOULDERS = makeBlock({ id: 'b-sh', series: 's1', start: '2026-11-01', rangeStart: '2026-11-01', rangeEnd: '2026-11-30' });
const BACK = makeBlock({
  id: 'b-back',
  series: 's2',
  area: 'Back',
  priority: 2,
  status: 'queued',
  start: '2026-12-01',
  rangeStart: '2026-12-01',
  rangeEnd: '2026-12-31',
});
const BICEPS = makeBlock({ id: 'b-bi', series: 's3', area: 'Biceps', priority: 3, status: 'ended', start: '2026-10-01' });
const CUT = { id: 'cut', setting: 'diet', phase: 'cut', startDate: '2026-11-01', endDate: null, createdAt: '' } as PhaseStretchResponse;
const STRENGTH = { id: 'str', setting: 'training', phase: 'strength', startDate: '2026-10-05', endDate: '2026-11-15', createdAt: '' } as PhaseStretchResponse;

let stored: FocusBlockResponse[];
let dashboard: typeof DASHBOARD | null;
/** Reads answered with a 500, by path; writes by method and path (`POST /focus/blocks`). */
let down: Set<string>;
/** Reads never answered, by path. */
let unanswered: Set<string>;
let stretches: PhaseStretchResponse[];
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const writes = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET')
    .map(([url, init]) => ({
      method: init?.method,
      path: String(url).replace(/^.*\/v1/, '').replace(/\?.*$/, ''),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }));

beforeEach(() => {
  resetClerk();
  stored = [SHOULDERS, BACK, BICEPS];
  dashboard = DASHBOARD;
  down = new Set();
  unanswered = new Set();
  stretches = [CUT, STRENGTH];
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const path = url.replace(/^.*\/v1/, '').replace(/\?.*$/, '');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (down.has(method === 'GET' ? path : `${method} ${path}`)) return json({ code: 'internal-error', message: 'x' }, 500);
    if (unanswered.has(path)) return new Promise<Response>(() => {});
    if (path === '/users/me/settings') return json({ activeProgram: '5-3-1', unit: 'lbs', phaseSuggestionDays: 14 });
    if (path === '/programs/5-3-1/macrocycles/current') return dashboard ? json(dashboard) : new Response(null, { status: 204 });
    if (path === '/programs/5-3-1/spec') return json(SPEC);
    if (path === '/body-weight') return json([{ date: '2026-11-01', weight: 184, unit: 'lbs' }, { date: '2026-11-20', weight: 180, unit: 'lbs' }]);
    if (path === '/phases') return json(stretches);
    if (path === '/equipment') return json({ equipment: null });
    if (path === '/focus/blocks' && method === 'GET') return json(stored);
    if (path === '/focus/blocks' && method === 'POST') {
      const created = { ...makeBlock(), ...body, id: 'b-new', status: 'queued', rangeStart: body.start, rangeEnd: '2026-12-31', version: 1 };
      stored = [...stored, created];
      return json(created, 201);
    }
    if (path === `/focus/blocks/${BICEPS.id}/summary`) {
      return json({ sessions: 8, sets: 24, volume: 12000, prs: [{ lift: 'Hammer Curl', weight: 35, reps: 10, previousWeight: 30, previousReps: 10 }] });
    }
    const id = /^\/focus\/blocks\/([^/]+)$/.exec(path)?.[1];
    if (id && method === 'DELETE') {
      stored = stored.filter((block) => block.id !== id);
      return new Response(null, { status: 204 });
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function open() {
  const router = renderRouter(ROUTES, { initialUrl: '/calendar' });
  await screen.findByRole('button', { name: /^Shoulders focus block, / });
  return router;
}

const detail = () => within(screen.getByTestId('calendar-detail'));

// spec: requirement-356
describe('the calendar on the phone (#3542)', () => {
  it('draws the program, the phases, the weigh-ins and the focus lanes on one window', async () => {
    await open();
    for (const row of ['Program', 'Diet phase', 'Training phase', 'Body weight', 'Focus', 'Monthly']) {
      expect(screen.getAllByRole('header', { name: row }).length).toBeGreaterThan(0);
    }
    expect(screen.getByRole('button', { name: 'Mesocycle 1, Nov 2 – Nov 16, 2026' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Cut, Nov 1, 2026 onward$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Strength, Oct 5 – Nov 15, 2026$/ })).toBeTruthy();
    expect(screen.getByLabelText('Body weight, 2 weigh-ins, Nov 1 – Nov 20, 2026, between 180 lbs and 184 lbs')).toBeTruthy();
    // Written under the line too, with no hover on a phone; hidden from TalkBack, which reads the label.
    expect(screen.queryByText('2 weigh-ins, Nov 1 – Nov 20, 2026, between 180 lbs and 184 lbs')).toBeNull();
    expect(screen.getByText('2 weigh-ins, Nov 1 – Nov 20, 2026, between 180 lbs and 184 lbs', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Back focus block, .*, queued$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Biceps focus block, .*, ended$/ })).toBeTruthy();
    // The window's months, with the year on January, and Today: drawn, and hidden from a screen
    // reader, since each bar's name carries its dates.
    for (const month of ['Oct', 'Nov', 'Dec', 'Jan ’27', 'Feb', 'Mar', 'Apr', 'Today']) {
      expect(screen.queryByText(month)).toBeNull();
      expect(screen.getAllByText(month, { includeHiddenElements: true }).length).toBeGreaterThan(0);
    }
    // Reading writes nothing, and nothing opens the browser.
    expect(writes()).toEqual([]);
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('shows a program phase’s dates and weeks when it is tapped', async () => {
    await open();
    fireEvent.press(screen.getByRole('button', { name: 'Mesocycle 2, Nov 23 – Dec 7, 2026' }));
    expect(detail().getByRole('header', { name: 'Mesocycle 2' })).toBeTruthy();
    expect(detail().getByText('Nov 23 – Dec 7, 2026 · 3 weeks')).toBeTruthy();
  });

  it('shows a phase’s dates and opens Settings → Phases to change it', async () => {
    const router = await open();
    fireEvent.press(screen.getByRole('button', { name: /^Cut, / }));
    expect(detail().getByRole('header', { name: 'Cut · diet phase' })).toBeTruthy();
    expect(detail().getByText(/^Nov 1, 2026 onward, with no end date yet$/)).toBeTruthy();
    fireEvent.press(detail().getByRole('button', { name: 'Change it in Settings → Phases' }));
    await waitFor(() => expect(router.getPathname()).toBe('/settings/phases'));
  });

  it('shows a running block’s settings and renews it in its series, keeping its priority', async () => {
    await open();
    fireEvent.press(screen.getByRole('button', { name: /^Shoulders focus block, / }));
    expect(detail().getByText('Week 4 of 5')).toBeTruthy();
    expect(detail().getByLabelText('When it ends: Prompt me')).toBeTruthy();
    fireEvent.press(detail().getByRole('button', { name: 'Renew for December' }));
    expect(await within(screen.getByTestId('calendar-status')).findByText(/^Queued a focus block: Shoulders, /)).toBeTruthy();
    expect(writes()).toEqual([
      expect.objectContaining({ method: 'POST', path: '/focus/blocks', body: expect.objectContaining({ series: 's1', priority: 1, area: 'Shoulders', start: '2026-12-01' }) }),
    ]);
  });

  it('queues a new area when the equipment read fails, picking from every lift', async () => {
    down = new Set(['/equipment']);
    await open();
    fireEvent.press(screen.getByRole('button', { name: /^Shoulders focus block, / }));
    fireEvent.press(detail().getByRole('button', { name: /^Queue / }));
    expect(await within(screen.getByTestId('calendar-status')).findByText(/^Queued a focus block: /)).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[calendar] equipment read failed, picking from every lift', { series: 's1' }, expect.anything());
  });

  it('queues a new area without the equipment when its read is slow', async () => {
    unanswered = new Set(['/equipment']);
    await open();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      fireEvent.press(screen.getByRole('button', { name: /^Shoulders focus block, / }));
      fireEvent.press(detail().getByRole('button', { name: /^Queue / }));
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
    } finally {
      jest.useRealTimers();
    }
    expect(await within(screen.getByTestId('calendar-status')).findByText(/^Queued a focus block: /)).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[calendar] equipment read slow, picking from every lift', { series: 's1' });
  });

  it('sends a new key for a renewal once a block is removed after it failed', async () => {
    await open();
    down = new Set(['POST /focus/blocks']);
    fireEvent.press(screen.getByRole('button', { name: /^Shoulders focus block, / }));
    fireEvent.press(detail().getByRole('button', { name: 'Renew for December' }));
    expect(await screen.findByText('Couldn’t queue the next focus block. Please try again.')).toBeTruthy();
    down = new Set();
    fireEvent.press(screen.getByRole('button', { name: /^Back focus block, / }));
    fireEvent.press(detail().getByRole('button', { name: /^Remove this focus block: Back / }));
    fireEvent.press(screen.getByRole('button', { name: /^Confirm remove: Back / }));
    expect(await within(screen.getByTestId('calendar-status')).findByText(/^Removed the Back /)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: /^Shoulders focus block, / }));
    fireEvent.press(detail().getByRole('button', { name: 'Renew for December' }));
    expect(await within(screen.getByTestId('calendar-status')).findByText(/^Queued a focus block: Shoulders, /)).toBeTruthy();
    const keys = jest
      .mocked(global.fetch)
      .mock.calls.filter(([, init]) => init?.method === 'POST')
      .map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'));
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('opens a running block in Focus work', async () => {
    const router = await open();
    fireEvent.press(screen.getByRole('button', { name: /^Shoulders focus block, / }));
    fireEvent.press(detail().getByRole('button', { name: 'Edit in Programs' }));
    await waitFor(() => expect(router.getPathname()).toBe('/programs/focus'));
    expect(router.getSearchParams()).toEqual({ block: 'b-sh' });
  });

  it('removes a queued block once confirmed, and says so', async () => {
    await open();
    fireEvent.press(screen.getByRole('button', { name: /^Back focus block, / }));
    expect(detail().getByText('Queued. Starts Tue, Dec 1.')).toBeTruthy();
    fireEvent.press(detail().getByRole('button', { name: /^Remove this focus block: Back / }));
    fireEvent.press(screen.getByRole('button', { name: /^Confirm remove: Back / }));
    expect(await within(screen.getByTestId('calendar-status')).findByText(/^Removed the Back \(.*\) focus block\.$/)).toBeTruthy();
    expect(writes()).toEqual([{ method: 'DELETE', path: '/focus/blocks/b-back', body: undefined }]);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Back focus block, / }) === null).toBe(true));
  });

  it('sends one delete when Confirm remove is pressed twice', async () => {
    await open();
    fireEvent.press(screen.getByRole('button', { name: /^Back focus block, / }));
    fireEvent.press(detail().getByRole('button', { name: /^Remove this focus block: Back / }));
    const confirm = screen.getByRole('button', { name: /^Confirm remove: Back / });
    // Both presses land before React draws again, as two taps in one frame do.
    act(() => {
      fireEvent.press(confirm);
      fireEvent.press(confirm);
    });
    expect(screen.getByRole('button', { name: /^Confirm remove: Back / }).props.accessibilityState).toMatchObject({ disabled: true });
    expect(await within(screen.getByTestId('calendar-status')).findByText(/^Removed the Back /)).toBeTruthy();
    expect(writes()).toEqual([{ method: 'DELETE', path: '/focus/blocks/b-back', body: undefined }]);
  });

  it('keeps what it shows when the read on return fails', async () => {
    const rendered = await open();
    fireEvent.press(screen.getByRole('button', { name: /^Cut, / }));
    fireEvent.press(detail().getByRole('button', { name: 'Change it in Settings → Phases' }));
    await waitFor(() => expect(rendered.getPathname()).toBe('/settings/phases'));
    down = new Set(['/users/me/settings']);
    act(() => router.back());
    await waitFor(() =>
      expect(jest.mocked(console.warn).mock.calls.some(([m, data]) => m === '[calendar] program read failed' && (data as { quiet: boolean }).quiet)).toBe(true),
    );
    expect(screen.queryByLabelText('Loading the calendar') === null).toBe(true);
    expect(screen.queryByText(/^Couldn’t load your program for the calendar/) === null).toBe(true);
    expect(screen.getByRole('button', { name: /^Cut, / })).toBeTruthy();
    expect(detail().getByRole('button', { name: 'Change it in Settings → Phases' })).toBeTruthy();
  });

  it('says so when the read on return fails before the calendar was drawn', async () => {
    unanswered = new Set(['/users/me/settings']);
    const rendered = renderRouter(ROUTES, { initialUrl: '/calendar' });
    expect(await screen.findByLabelText('Loading the calendar')).toBeTruthy();
    act(() => router.push('/settings/phases'));
    await waitFor(() => expect(rendered.getPathname()).toBe('/settings/phases'));
    unanswered = new Set();
    down = new Set(['/users/me/settings']);
    act(() => router.back());
    expect(await screen.findByText(/^Couldn’t load your program for the calendar/)).toBeTruthy();
  });

  it('shows what changed elsewhere when the lifter comes back to it', async () => {
    const rendered = await open();
    fireEvent.press(screen.getByRole('button', { name: /^Cut, / }));
    fireEvent.press(detail().getByRole('button', { name: 'Change it in Settings → Phases' }));
    await waitFor(() => expect(rendered.getPathname()).toBe('/settings/phases'));
    stretches = [STRENGTH];
    stored = [SHOULDERS, BICEPS];
    act(() => router.back());
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Cut, / }) === null).toBe(true));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Back focus block, / }) === null).toBe(true));
    expect(screen.getByRole('button', { name: /^Strength, / })).toBeTruthy();
  });

  it('shows the rest when the spec can’t be read and no macrocycle is in progress', async () => {
    dashboard = null;
    down = new Set(['/programs/5-3-1/spec']);
    await open();
    expect(screen.getByText('No current macrocycle.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Cut, / })).toBeTruthy();
  });

  it('says so when the spec of the macrocycle in progress can’t be read', async () => {
    down = new Set(['/programs/5-3-1/spec']);
    renderRouter(ROUTES, { initialUrl: '/calendar' });
    expect(await screen.findByText(/^Couldn’t load your program for the calendar/)).toBeTruthy();
  });

  it('shows an ended block’s summary and PRs', async () => {
    await open();
    fireEvent.press(screen.getByRole('button', { name: /^Biceps focus block, / }));
    expect(await detail().findByText('• Hammer Curl: 35 lbs × 10 (+5 lbs)')).toBeTruthy();
    expect(detail().getByLabelText('Volume: 12,000 lbs')).toBeTruthy();
  });

  it('says on each row when its read fails, and draws the rest', async () => {
    down = new Set(['/body-weight', '/phases']);
    await open();
    expect(screen.getByText('Couldn’t load your weigh-ins.')).toBeTruthy();
    expect(screen.getAllByText('Couldn’t load your phases.')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Mesocycle 1, Nov 2 – Nov 16, 2026' })).toBeTruthy();
  });

  it('says when the focus blocks can’t be read, and tries again', async () => {
    down = new Set(['/focus/blocks']);
    renderRouter(ROUTES, { initialUrl: '/calendar' });
    expect(await screen.findByText('Couldn’t load your focus blocks.')).toBeTruthy();
    down = new Set();
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Retry' })));
    expect(await screen.findByRole('button', { name: /^Shoulders focus block, / })).toBeTruthy();
  });

  it('offers to choose a program when there is no current macrocycle', async () => {
    dashboard = null;
    const router = await open();
    expect(screen.getByText('No current macrocycle.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Choose a program' }));
    await waitFor(() => expect(router.getPathname()).toBe('/programs'));
  });

  it('says so when the program can’t be read, and tries again', async () => {
    down = new Set(['/users/me/settings']);
    renderRouter(ROUTES, { initialUrl: '/calendar' });
    expect(await screen.findByText(/^Couldn’t load your program for the calendar/)).toBeTruthy();
    down = new Set();
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: /^Shoulders focus block, / })).toBeTruthy();
  });

  // The card opens under the timeline; a measure beside `<Screen>` did nothing (usability test).
  it('scrolls a tapped bar’s card into view', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const measured: (string | undefined)[] = [];
    let card = { y: 900, height: 200 };
    jest.spyOn(View.prototype, 'measureLayout').mockImplementation(function (this: { props: { testID?: string } }, _relative, onSuccess) {
      measured.push(this.props.testID);
      onSuccess(0, card.y, 320, card.height);
    });
    const layOut = (next: typeof card) => {
      card = next;
      fireEvent(screen.getByTestId('calendar-card'), 'layout', { nativeEvent: { layout: { x: 0, width: 320, ...next } } });
    };
    try {
      await open();
      // The calendar's own, not that of the tab still mounted under it.
      const scroll = within(screen.getByTestId('calendar-screen')).UNSAFE_getByType(ScrollView);
      // Jest's ScrollView doesn't render the content view the real one hands its `innerViewRef`.
      scroll.props.innerViewRef.current = {};
      fireEvent(scroll, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 500 } } });
      fireEvent.press(screen.getByRole('button', { name: 'Mesocycle 1, Nov 2 – Nov 16, 2026' }));
      expect(measured).toContain('calendar-card');
      // 900 + 200 - (500 - 16): the card's end 16 dp above the edge (no inset under Jest).
      expect(scrollTo).toHaveBeenCalledWith({ y: 616, animated: true });
      // Laid out where it was measured, then moved by what is above it: the lifter's scroll stays.
      layOut({ y: 900, height: 200 });
      scrollTo.mockClear();
      layOut({ y: 940, height: 200 });
      expect(scrollTo).not.toHaveBeenCalled();
      // Grown (a summary loading), it is shown again: 940 + 260 - 484.
      layOut({ y: 940, height: 260 });
      expect(scrollTo).toHaveBeenCalledWith({ y: 716, animated: true });
    } finally {
      jest.restoreAllMocks();
    }
  });
});
