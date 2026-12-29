import type {
  CustomProgramSummaryResponse,
  LiftRecordResponse,
  MacrocycleSummaryResponse,
  TrainingMaxHistoryEntryResponse,
} from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { router, Slot, Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { RefreshControl, Text } from 'react-native';

import HistoryScreen from './app/(authed)/(tabs)/history';
import { ThemeProvider } from './theme';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const set = (over: Partial<LiftRecordResponse> & { id: string }): LiftRecordResponse =>
  ({
    program: 'lg',
    macrocycleNum: 2,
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

const macrocycle = (num: number, over: Partial<MacrocycleSummaryResponse> = {}): MacrocycleSummaryResponse => ({
  id: `m${num}`,
  macrocycleNum: num,
  startDate: `2026-0${num}-01`,
  endDate: null,
  status: 'completed',
  origin: 'live',
  current: false,
  unmatched: false,
  ...over,
});

const program = (id: string, name: string): CustomProgramSummaryResponse => ({
  id,
  name,
  description: null,
  baseTemplate: null,
  createdAt: '2026-01-01',
});

let records: Record<string, LiftRecordResponse[]>;
let nonCycle: LiftRecordResponse[];
let tm: TrainingMaxHistoryEntryResponse[];
let macrocycles: MacrocycleSummaryResponse[];
let failing: boolean;
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

beforeEach(() => {
  records = {
    lg: [
      set({ id: 's1', date: '2026-11-10', weight: 200, notes: 'felt easy' }),
      set({ id: 's2', date: '2026-12-01', weight: 225 }),
      set({ id: 'b1', lift: 'Bench Press', date: '2026-11-20', weight: 155, complex: 'Bear Complex', complexRound: 1 }),
    ],
    other: [set({ id: 'o1', program: 'other', lift: 'Deadlift', weight: 315 })],
  };
  nonCycle = [set({ id: 'n1', program: NON_CYCLE_PROGRAM, lift: 'Row', weight: 135, workoutNum: 4, date: '2026-12-05' })];
  tm = [
    tmEntry({ id: 't1', date: '2026-11-01', weight: 250, isPR: true }),
    tmEntry({ id: 't2', date: '2026-10-01', weight: 240 }),
    tmEntry({ id: 't3', lift: 'Bench Press', weight: 180, source: 'test' }),
  ];
  macrocycles = [macrocycle(1), macrocycle(2, { current: true, status: 'in-progress', origin: 'imported' })];
  failing = false;
  global.fetch = jest.fn(async (input: unknown) => {
    const url = String(input);
    if (url.endsWith('/web-sign-in-tokens')) return json({ token: 'ticket-1' }, 201);
    if (failing) return json({ code: 'internal-error', message: 'x' }, 500);
    if (url.endsWith('/users/me/settings')) return json({ unit: 'lbs', activeProgram: 'lg' });
    if (url.endsWith('/programs/custom')) return json([program('lg', 'LG'), program('other', 'Other')]);
    if (url.includes('/users/me/recorded-programs')) return json(['lg', 'other']);
    if (url.includes('/lifts/custom')) return json([]);
    if (url.endsWith('/phases')) return json([]);
    if (url.endsWith('/non-cycle-workouts')) return json(nonCycle);
    const lifted = /\/programs\/([^/]+)\/lift-records$/.exec(url);
    if (lifted) return json(records[lifted[1]!] ?? []);
    if (/\/programs\/lg\/training-maxes\/history$/.test(url)) return json({ entries: tm });
    if (/\/training-maxes\/history$/.test(url)) return json({ entries: [] });
    if (/\/programs\/lg\/macrocycles$/.test(url)) return json(macrocycles);
    if (/\/macrocycles$/.test(url)) return json([]);
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function show(url = '/history') {
  renderRouter(
    {
      _layout: () => (
        <ThemeProvider>
          <Slot />
        </ThemeProvider>
      ),
      history: HistoryScreen,
    },
    { initialUrl: url },
  );
  await screen.findByTestId('history-screen');
}

/** Each listed set's lift, in screen order. */
const setLifts = () => screen.queryAllByText(/^(Squat|Bench Press|Row|Deadlift)$/).map((t) => t.props.children as string);

// spec: requirement-286
describe('the History tab (#3148)', () => {
  it('lists every set newest first, with its weight × reps, TM, % of TM, PR and where it was done', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    expect(setLifts()).toEqual(['Row', 'Squat', 'Bench Press', 'Squat']);
    // The heavier Squat is the PR, at 90% of the 250 lbs max it was done against.
    expect(screen.getByText('2026-12-01 · TM 250 lbs · 90% of TM')).toBeTruthy();
    expect(screen.getAllByLabelText('Personal record')).toHaveLength(3);
    expect(screen.getAllByText('Macrocycle 2, Workout 3').length).toBeGreaterThan(0);
    expect(screen.getByText('Complex: Bear Complex, round 1')).toBeTruthy();
    expect(screen.getByText('felt easy')).toBeTruthy();
    // A non-cycle set has no max, and its workout opens in the app (#3240).
    expect(screen.getByText('2026-12-05')).toBeTruthy();
    const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
    fireEvent.press(screen.getByRole('link', { name: 'Non-cycle workout 4' }));
    expect(push).toHaveBeenCalledWith({ pathname: '/non-cycle/[workoutNum]', params: { workoutNum: '4' } });
    push.mockRestore();
  });

  it('reads each set to a screen reader as one item', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    expect(
      screen.getByLabelText('Squat, personal record, 225 lbs for 5 reps, 2026-12-01, TM 250 lbs, 90% of TM, Macrocycle 2, Workout 3'),
    ).toBeTruthy();
    expect(screen.getByLabelText(/^Squat, 200 lbs for 5 reps, 2026-11-10, .*, felt easy$/)).toBeTruthy();
  });

  it('searches and filters by lift, and clears a search that hides everything', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    fireEvent.changeText(screen.getByLabelText('Search'), 'easy');
    expect(setLifts()).toEqual(['Squat']);
    fireEvent.changeText(screen.getByLabelText('Search'), 'zercher');
    expect(screen.getByText('No records match “zercher”.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
    expect(setLifts()).toHaveLength(4);

    fireEvent.press(screen.getByRole('button', { name: 'Lift: All lifts' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Bench Press' }));
    expect(setLifts()).toEqual(['Bench Press']);
  });

  it('offers to clear a search that still has results', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Search'), 'easy');
    expect(setLifts()).toEqual(['Squat']);
    fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByLabelText('Search').props.value).toBe('');
    expect(setLifts()).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('shows each lift’s training maxes under it, newest first, with source and PR', async () => {
    await show('/history?tab=timeline');
    const squat = await screen.findByRole('header', { name: 'Squat' });
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['Bench Press', 'Squat']);
    expect(screen.getByText('Test Week')).toBeTruthy();
    const card = squat.parent!.parent!;
    expect(within(card).getAllByText(/^2026-/).map((t) => t.props.children)).toEqual(['2026-11-01', '2026-10-01']);
    expect(within(card).getByLabelText('Personal record')).toBeTruthy();
  });

  it('lists the macrocycles newest first, with dates, status and source', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    fireEvent.press(screen.getByRole('tab', { name: 'Macrocycles' }));
    const headers = screen.getAllByRole('header').map((h) => [h.props.children].flat().join(''));
    expect(headers).toEqual(['Macrocycle 2 (current)', 'Macrocycle 1']);
    // The mark beside the status, so it isn't told by color alone.
    expect(screen.getByText('▶ In progress')).toBeTruthy();
    expect(screen.getByText('Imported')).toBeTruthy();
    expect(screen.getByText('2026-01-01 to —')).toBeTruthy();
  });

  it('shows another program’s history when it is chosen', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    fireEvent.press(screen.getByRole('button', { name: 'Program: LG (active)' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Other' }));
    await screen.findByText('315 lbs × 5');
    expect(setLifts()).toEqual(['Row', 'Deadlift']);
  });

  it('keeps the search but starts the lift filter over when another program is chosen', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    fireEvent.press(screen.getByRole('button', { name: 'Lift: All lifts' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Bench Press' }));
    fireEvent.press(screen.getByRole('button', { name: 'Program: LG (active)' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Other' }));
    await screen.findByText('315 lbs × 5');
    expect(screen.getByRole('button', { name: 'Lift: All lifts' })).toBeTruthy();
  });

  it('keeps the program shown, and says so, when another can’t be read', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    failing = true;
    fireEvent.press(screen.getByRole('button', { name: 'Program: LG (active)' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Other' }));
    expect(await screen.findByText('That program couldn’t be loaded just now, so this is still LG. Pull down to try again.')).toBeTruthy();
    expect(screen.getByText('225 lbs × 5')).toBeTruthy();
  });

  it('keeps what was shown, and says it is older, when a refresh fails', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    failing = true;
    await act(async () => screen.UNSAFE_getByType(RefreshControl).props.onRefresh());
    expect(await screen.findByText('Couldn’t refresh, so this is what was loaded before. Pull down to try again.')).toBeTruthy();
    expect(screen.getByText('225 lbs × 5')).toBeTruthy();
  });

  it('reads again when the tab is opened again', async () => {
    renderRouter(
      {
        _layout: () => (
          <ThemeProvider>
            <Stack />
          </ThemeProvider>
        ),
        history: HistoryScreen,
        glossary: () => <Text>Elsewhere</Text>,
      },
      { initialUrl: '/history' },
    );
    await screen.findByText('225 lbs × 5');
    records.lg = [...records.lg!, set({ id: 's3', date: '2026-12-20', weight: 245 })];
    act(() => router.push('/glossary'));
    await screen.findByText('Elsewhere');
    act(() => router.back());
    expect(await screen.findByText('245 lbs × 5')).toBeTruthy();
  });

  it('opens the view a later link names while the tab is open', async () => {
    await show();
    await screen.findByText('225 lbs × 5');
    act(() => router.setParams({ tab: 'timeline' }));
    expect(await screen.findByRole('header', { name: 'Bench Press' })).toBeTruthy();
  });

  it('says so when nothing is logged', async () => {
    records = {};
    nonCycle = [];
    await show();
    expect(await screen.findByText('No lifts logged yet.')).toBeTruthy();
  });

  it('shows an error with Retry when the history can’t be read, and reads again', async () => {
    failing = true;
    await show();
    expect(await screen.findByText('Your history couldn’t be loaded. Check your connection and try again.')).toBeTruthy();
    failing = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('225 lbs × 5')).toBeTruthy();
  });

  it('opens Measurements on the web until it is in the app', async () => {
    await show('/history?tab=measurements');
    expect(await screen.findByRole('header', { name: 'Measurements isn’t in the app yet' })).toBeTruthy();
  });
});
