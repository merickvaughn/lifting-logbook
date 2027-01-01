import type { LiftRecordResponse, TrainingMaxHistoryEntryResponse, TrainingMaxResponse } from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { AppState, Linking } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import LiftDetailScreen from './app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/lift/[lift]';
import RootLayout from './app/_layout';

// spec: requirement-355
// The web's lift page under a workout, on the phone (#3522, part of #3423).

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const PROGRAM = 'lg';
const LINK = 'https://www.instagram.com/p/form/';

const set = (over: Partial<LiftRecordResponse> & { id: string }): LiftRecordResponse =>
  ({
    program: PROGRAM,
    macrocycleNum: 1,
    workoutNum: 3,
    date: '2026-12-01',
    lift: 'Squat',
    setNum: 1,
    weight: 225,
    reps: 5,
    amrap: false,
    notes: '',
    ...over,
  }) as LiftRecordResponse;

const tmEntry = (over: Partial<TrainingMaxHistoryEntryResponse> & { id: string }): TrainingMaxHistoryEntryResponse =>
  ({ date: '2026-11-01', lift: 'Squat', weight: 250, unit: 'lbs', source: 'program', isPR: false, goalMet: false, ...over }) as TrainingMaxHistoryEntryResponse;

let maxes: TrainingMaxResponse[];
let history: TrainingMaxHistoryEntryResponse[];
let records: LiftRecordResponse[];
let customLifts: { id: string; name: string; isCustom: true; createdAt: string; archivedAt?: string }[] | 'fails';
let metadata: { lift: string; demoUrl: string | null }[];
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

beforeEach(() => {
  resetClerk();
  maxes = [{ lift: 'Squat', weight: 315, unit: 'lbs', dateUpdated: '2026-12-01' } as TrainingMaxResponse];
  history = [tmEntry({ id: 't1', date: '2026-10-01', weight: 240 }), tmEntry({ id: 't2', date: '2026-11-01', weight: 250, isPR: true })];
  records = [
    set({ id: 's1', date: '2026-11-20', weight: 205, workoutNum: 1 }),
    set({ id: 's2', date: '2026-12-01', weight: 235, setGroup: 'g1' }),
    set({ id: 'b1', date: '2026-12-01', lift: 'Bench Press', weight: 155, setGroup: 'g1' }),
  ];
  customLifts = [{ id: 'c-7', name: 'Landmine Press', isCustom: true, createdAt: '2026-01-01' }];
  metadata = [];
  global.fetch = jest.fn((input: unknown) => {
    const url = String(input);
    if (url.endsWith('/body-weight/latest')) return Promise.resolve(new Response(null, { status: 204 }));
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: PROGRAM, unit: 'lbs', workoutSchedule: null });
    if (url.endsWith(`/programs/${PROGRAM}/training-maxes`)) return json(maxes);
    if (url.endsWith(`/programs/${PROGRAM}/training-maxes/history`)) return json({ entries: history });
    if (url.endsWith(`/programs/${PROGRAM}/lift-records`)) return json(records);
    if (url.includes('/lifts/custom')) return customLifts === 'fails' ? json({ code: 'internal', message: 'x' }, 500) : json(customLifts);
    if (url.endsWith('/lifts/metadata')) return json(metadata);
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

function open(lift: string) {
  return renderRouter(
    {
      _layout: RootLayout,
      '(authed)/_layout': { default: AuthedLayout, unstable_settings },
      '(authed)/(tabs)/_layout': TabsLayout,
      '(authed)/(tabs)/index': () => null,
      '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/lift/[lift]': LiftDetailScreen,
    },
    { initialUrl: `/macrocycle/1/workout/3/lift/${encodeURIComponent(lift)}` },
  );
}

describe('a lift’s detail on the phone (#3423)', () => {
  it('shows a catalog lift’s max, its max history with the record marked, and its sets newest first', async () => {
    open('Squat');
    expect(await screen.findByRole('header', { name: 'Squat' })).toBeTruthy();
    expect(screen.getByText('315 lbs')).toBeTruthy();
    const maxRows = screen.getAllByLabelText(/^2026-1\d-01: \d+ lbs/);
    expect(maxRows.map((r) => r.props.accessibilityLabel)).toEqual(['2026-11-01: 250 lbs, a record', '2026-10-01: 240 lbs']);
    const sets = screen.getAllByTestId(/^set-/);
    expect(sets.map((s) => s.props.testID)).toEqual(['set-s2', 'set-s1']);
    // A grouped set names its partner, from the other lift's sets.
    expect(screen.getByLabelText('2026-12-01, Workout 3, Set 1, 235 lbs × 5, Superset with Bench Press, round 1')).toBeTruthy();
  });

  it('opens the catalog’s how-to video, or the lifter’s own link when they set one', async () => {
    open('Squat');
    fireEvent.press(await screen.findByRole('link', { name: /^How to: Squat, / }));
    expect(String(jest.mocked(Linking.openURL).mock.calls.at(-1)?.[0])).toMatch(/^https:\/\/www\.youtube\.com\//);
    // The button says it opens the browser, so its name doesn't say "a new tab".
    expect(screen.queryByRole('link', { name: /new tab/ })).toBeNull();
  });

  it('names a custom lift stored by its id, with its own how-to link, before its first set', async () => {
    metadata = [{ lift: 'c-7', demoUrl: LINK }];
    open('c-7');
    expect(await screen.findByRole('header', { name: 'Landmine Press' })).toBeTruthy();
    expect(screen.getByText('No training max set.')).toBeTruthy();
    expect(screen.getByText('No sets logged yet.')).toBeTruthy();
    fireEvent.press(screen.getByRole('link', { name: 'How to (instagram.com): Landmine Press, your video link' }));
    expect(Linking.openURL).toHaveBeenCalledWith(LINK);
  });

  it('narrows the sets by a lightest weight and by date', async () => {
    open('Squat');
    await screen.findByTestId('set-s1');
    fireEvent.changeText(screen.getByLabelText('Min weight (lbs)'), '230');
    expect(screen.queryByTestId('set-s1')).toBeNull();
    expect(screen.getByTestId('set-s2')).toBeTruthy();
    expect(screen.getByText('1 of 2 sets')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Date contains'), '2025');
    expect(screen.getByText('No sets match the current filters.')).toBeTruthy();
  });

  it('opens a lift whose name has a space, and reads another lift when the route’s lift changes', async () => {
    records = [set({ id: 'b2', lift: 'Bench Press', weight: 185 })];
    open('Bench Press');
    expect(await screen.findByRole('header', { name: 'Bench Press' })).toBeTruthy();
    expect(screen.getByTestId('set-b2')).toBeTruthy();
    act(() => router.setParams({ lift: 'Squat' }));
    expect(await screen.findByRole('header', { name: 'Squat' })).toBeTruthy();
  });

  it('doesn’t read the program’s sets again on coming back from the browser', async () => {
    const add = jest.spyOn(AppState, 'addEventListener');
    open('Squat');
    await screen.findByRole('header', { name: 'Squat' });
    const reads = () => jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).endsWith('/lift-records')).length;
    const before = reads();
    act(() => {
      for (const [event, listener] of add.mock.calls) if (event === 'change') listener('active');
    });
    await act(async () => {});
    expect(reads()).toBe(before);
  });

  it('offers Retry, and logs under [lift detail], when the sets can’t be read', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const stub = global.fetch;
    global.fetch = jest.fn((input: unknown, init?: RequestInit) =>
      String(input).endsWith('/lift-records') ? json({ code: 'internal', message: 'x' }, 500) : stub(input as RequestInfo, init),
    ) as typeof fetch;
    open('Squat');
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(warn).toHaveBeenCalledWith('[lift detail] lift detail read failed', expect.anything());
  });

  it('says so for a lift that isn’t in the logbook, as the web’s page is not found', async () => {
    open('Nope');
    expect(await screen.findByText('There’s no lift called “Nope” in your logbook.')).toBeTruthy();
  });

  it('shows a custom lift as stored, and warns, when the custom lifts can’t be read', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    customLifts = 'fails';
    records = [set({ id: 's9', lift: 'c-7' })];
    open('c-7');
    expect(await screen.findByTestId('set-s9')).toBeTruthy();
    expect(screen.queryByText('Landmine Press')).toBeNull();
    await waitFor(() => expect(warn).toHaveBeenCalledWith('[lift detail] the custom lifts read failed: the lift shows as stored', expect.anything()));
  });
});
