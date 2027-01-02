import type {
  BodyFatMethod,
  BodyMeasurementResponse,
  BodyWeightResponse,
  ComplianceResponse,
  CustomProgramSummaryResponse,
  ImportBatchSummary,
  LiftRecordResponse,
  MacrocycleSummaryResponse,
  TrainingMaxHistoryEntryResponse,
} from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router, Slot, Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { AccessibilityInfo, Alert, DeviceEventEmitter, FlatList, RefreshControl, Text } from 'react-native';
import { Text as SvgText } from 'react-native-svg';

import HistoryScreen from './app/(authed)/(tabs)/history';
import { GOAL_HREF } from './components/Compliance';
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
let weighIns: BodyWeightResponse[] | 'fail';
let importBatches: ImportBatchSummary[] | 'fail';
let measurements: BodyMeasurementResponse[] | 'fail';
/** What `GET /measurements/body-fat` lists, and each calculated method's readings by `?method=`. */
let bodyFat:
  | { formula: null; methods: BodyFatMethod[]; method: null; byMethod: Record<string, { date: string; method: BodyFatMethod; percent: number; calculated: boolean }[]> }
  | 'fail';
/** The methods whose own read fails. */
let failingMethods: string[];
let writes: { method: string; url: string; body: unknown }[];
let writeFailure: { status: number; body: unknown } | null;
/** While set, every write waits for it before answering. */
let holdWrites: Promise<void> | null;
/** While set, a weigh-in read waits for it, then answers with the weigh-ins as they were when asked. */
let holdReads: Promise<void> | null;
/** What `GET /compliance` answers (#3489), or a failure. */
let compliance: ComplianceResponse | 'fail';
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
  weighIns = [
    { date: '2026-12-01', weight: 181, unit: 'lbs' },
    { date: '2026-12-08', weight: 180, unit: 'lbs' },
    { date: '2026-12-15', weight: 82, unit: 'kg' },
  ];
  importBatches = [];
  measurements = [];
  bodyFat = { formula: null, methods: [], method: null, byMethod: {} };
  failingMethods = [];
  writes = [];
  writeFailure = null;
  holdWrites = null;
  holdReads = null;
  compliance = {
    windowStart: '2026-10-02',
    windowEnd: '2026-12-31',
    due: 14,
    done: 12,
    missed: 2,
    legitimateMisses: 1,
    percent: 86,
    goal: 90,
    reasons: [
      { reason: 'injury', count: 3, macrocycles: 2, recurring: true },
      { reason: 'travel', count: 1, macrocycles: 1, recurring: false },
    ],
    missedWorkouts: [
      { date: '2026-12-28', program: 'lg', macrocycleNum: 2, workoutNum: 4, skipReason: null, skipped: false, current: true },
      { date: '2026-11-04', program: 'rpt', macrocycleNum: 1, workoutNum: 2, skipReason: 'travel', skipped: true, current: false },
    ],
  };
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/web-sign-in-tokens')) return json({ token: 'ticket-1' }, 201);
    if (failing) return json({ code: 'internal-error', message: 'x' }, 500);
    if (method !== 'GET') {
      writes.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (holdWrites) await holdWrites;
      if (writeFailure) return json(writeFailure.body, writeFailure.status);
      if (method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }));
      if (/\/undo\?today=/.test(url)) return json({ restored: 3, removed: 0, skipped: 1, flagged: [] });
      const id = /\/lift-records\/([^/?]+)$/.exec(url)?.[1];
      return json({ ...records.lg!.find((r) => r.id === id), ...(init?.body ? JSON.parse(String(init.body)) : {}) });
    }
    if (/\/body-weight(\?|$)/.test(url)) {
      const answer = weighIns;
      if (holdReads) await holdReads;
      return answer === 'fail' ? json({ code: 'internal-error', message: 'x' }, 500) : json(answer);
    }
    if (url.includes('/measurements/body-fat')) {
      if (bodyFat === 'fail') return json({ code: 'internal-error', message: 'x' }, 500);
      const method = /[?&]method=([^&]+)/.exec(url)?.[1];
      if (method !== undefined && failingMethods.includes(method)) return json({ code: 'internal-error', message: 'x' }, 500);
      return json({ ...bodyFat, readings: method === undefined ? [] : (bodyFat.byMethod[method] ?? []) });
    }
    if (/\/measurements(\?|$)/.test(url)) return measurements === 'fail' ? json({ code: 'internal-error', message: 'x' }, 500) : json(measurements);
    if (url.includes('/compliance?today=')) return compliance === 'fail' ? json({ code: 'internal-error', message: 'x' }, 500) : json(compliance);
    if (url.includes('/import/batches')) return importBatches === 'fail' ? json({ code: 'internal-error', message: 'x' }, 500) : json(importBatches);
    if (url.endsWith('/users/me/settings')) return json({ unit: 'lbs', lengthUnit: 'in', activeProgram: 'lg' });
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
    // Program compliance heads the screen above every view (#3489).
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['Program compliance', 'Bench Press', 'Squat']);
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
    expect(headers).toEqual(['Program compliance', 'Macrocycle 2 (current)', 'Macrocycle 1']);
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

});

// spec: requirement-314
describe('weigh-ins in Measurements (#3284)', () => {
  beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  /** The weigh-in dates in the list, top to bottom. */
  const listed = () => screen.getAllByTestId(/^weigh-in-/).map((v) => v.props.testID as string);

  it('lists the weigh-ins newest first in the lifter’s unit, under a chart whose labels carry the unit and dates', async () => {
    await show('/history?tab=measurements');
    expect(await screen.findByTestId('weigh-in-2026-12-15')).toBeTruthy();
    expect(listed()).toEqual(['weigh-in-2026-12-15', 'weigh-in-2026-12-08', 'weigh-in-2026-12-01']);
    // 82 kg shows in pounds, the lifter's unit.
    expect(within(screen.getByTestId('weigh-in-2026-12-15')).getByText('180.78 lbs')).toBeTruthy();
    const chart = screen.getByTestId('weight-chart');
    expect(chart.props.accessibilityLabel).toBe('Body weight from 2026-12-01 to 2026-12-15, between 180 and 181 lbs: 3 weigh-ins, the latest 180.78 lbs');
    // The svg's labels aren't host text, so they're read from its Text elements.
    expect(within(chart).UNSAFE_getAllByType(SvgText).map((t) => t.props.children)).toEqual(['181 lbs', '180 lbs', '2026-12-01', '2026-12-15']);
    // The readout starts at the newest weigh-in.
    expect(screen.getByText('2026-12-15: 180.78 lbs')).toBeTruthy();
    // Weigh-ins belong to no program, so there's no program to choose.
    expect(screen.queryByRole('button', { name: 'Program: LG (active)' })).toBeNull();
  });

  it('moves the readout with Earlier and Later, stopping at the ends', async () => {
    await show('/history?tab=measurements');
    const later = await screen.findByRole('button', { name: 'Later weigh-in' });
    expect(later.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(screen.getByRole('button', { name: 'Earlier weigh-in' }));
    expect(screen.getByText('2026-12-08: 180 lbs')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Earlier weigh-in' }));
    expect(screen.getByText('2026-12-01: 181 lbs')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Earlier weigh-in' }).props.accessibilityState?.disabled).toBe(true);
  });

  it('moves the readout to the weigh-in nearest a tap, at the chart’s laid-out width (#3361)', async () => {
    await show('/history?tab=measurements');
    const chart = await screen.findByTestId('weight-chart');
    // At 1000 wide, x 512 is the middle date; at the 320 start width it would be past the newest.
    fireEvent(chart, 'layout', { nativeEvent: { layout: { width: 1000 } } });
    fireEvent.press(chart, { nativeEvent: { locationX: 512 } });
    expect(screen.getByText('2026-12-08: 180 lbs')).toBeTruthy();
  });

  it('draws no chart for one weigh-in', async () => {
    weighIns = [{ date: '2026-12-01', weight: 181, unit: 'lbs' }];
    await show('/history?tab=measurements');
    expect(await screen.findByTestId('weigh-in-2026-12-01')).toBeTruthy();
    expect(screen.queryByTestId('weight-chart')).toBeNull();
    expect(screen.getByText('The chart starts once there are two weigh-ins.')).toBeTruthy();
  });

  it('saves a corrected weight in the lifter’s unit, and saves nothing when it is unchanged', async () => {
    await show('/history?tab=measurements');
    fireEvent.press(await screen.findByRole('button', { name: 'Edit the weigh-in of 2026-12-08' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(writes).toEqual([]);
    expect(await screen.findByRole('button', { name: 'Edit the weigh-in of 2026-12-08' })).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Edit the weigh-in of 2026-12-08' }));
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '0');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a weight above 0.')).toBeTruthy();
    expect(writes).toEqual([]);

    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '179.5');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved 179.5 lbs for 2026-12-08, replacing 180 lbs.')).toBeTruthy();
    expect(writes).toEqual([{ method: 'PUT', url: expect.stringMatching(/\/body-weight\/2026-12-08$/), body: { weight: 179.5, unit: 'lbs' } }]);
    expect(within(screen.getByTestId('weigh-in-2026-12-08')).getByText('179.5 lbs')).toBeTruthy();
    // The card says so too, since the note above can be scrolled out of view.
    expect(within(screen.getByTestId('weigh-in-2026-12-08')).getByText('Saved.')).toBeTruthy();
  });

  it('shows the API’s reason when a save is refused', async () => {
    writeFailure = { status: 422, body: { code: 'validation-failed', message: 'Weight must be under 1500 lbs.' } };
    await show('/history?tab=measurements');
    fireEvent.press(await screen.findByRole('button', { name: 'Edit the weigh-in of 2026-12-08' }));
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '2000');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Weight must be under 1500 lbs.')).toBeTruthy();
  });

  it('deletes a weigh-in only once the confirmation’s Delete is pressed', async () => {
    await show('/history?tab=measurements');
    fireEvent.press(await screen.findByRole('button', { name: 'Delete the weigh-in of 2026-12-08' }));
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe('Delete the weigh-in of 2026-12-08?');
    expect(writes).toEqual([]);
    confirmAlert();
    expect(await screen.findByText('Deleted the weigh-in of 2026-12-08.')).toBeTruthy();
    expect(writes).toEqual([{ method: 'DELETE', url: expect.stringMatching(/\/body-weight\/2026-12-08$/), body: undefined }]);
    expect(listed()).toEqual(['weigh-in-2026-12-15', 'weigh-in-2026-12-01']);
  });

  it('says so when the weigh-ins can’t be read, and reads again on Retry', async () => {
    weighIns = 'fail';
    await show('/history?tab=measurements');
    expect(await screen.findByText('Your weigh-ins couldn’t be loaded. Check your connection and try again.')).toBeTruthy();
    weighIns = [{ date: '2026-12-01', weight: 181, unit: 'lbs' }];
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('weigh-in-2026-12-01')).toBeTruthy();
  });

  it('saves once when the keyboard’s return key is pressed again while saving', async () => {
    let answer!: () => void;
    holdWrites = new Promise((resolve) => {
      answer = resolve;
    });
    await show('/history?tab=measurements');
    fireEvent.press(await screen.findByRole('button', { name: 'Edit the weigh-in of 2026-12-08' }));
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '179.5');
    fireEvent(screen.getByLabelText('Weight (lbs)'), 'submitEditing');
    fireEvent(screen.getByLabelText('Weight (lbs)'), 'submitEditing');
    await act(async () => answer());
    expect(await screen.findByText('Saved 179.5 lbs for 2026-12-08, replacing 180 lbs.')).toBeTruthy();
    expect(writes).toHaveLength(1);
  });

  it('keeps a delete when a refresh asked before it answers after it, and still shows what else changed', async () => {
    let answer!: () => void;
    await show('/history?tab=measurements');
    await screen.findByTestId('weigh-in-2026-12-08');
    holdReads = new Promise((resolve) => {
      answer = resolve;
    });
    await act(async () => screen.UNSAFE_getByType(RefreshControl).props.onRefresh());
    // The server after the delete, with a weigh-in recorded meanwhile on another screen. The read
    // already asked still has 2026-12-08 and not 2026-12-22.
    weighIns = [
      { date: '2026-12-01', weight: 181, unit: 'lbs' },
      { date: '2026-12-15', weight: 82, unit: 'kg' },
      { date: '2026-12-22', weight: 179, unit: 'lbs' },
    ];
    fireEvent.press(screen.getByRole('button', { name: 'Delete the weigh-in of 2026-12-08' }));
    confirmAlert();
    expect(await screen.findByText('Deleted the weigh-in of 2026-12-08.')).toBeTruthy();
    await act(async () => answer());
    await waitFor(() => expect(listed()).toEqual(['weigh-in-2026-12-22', 'weigh-in-2026-12-15', 'weigh-in-2026-12-01']));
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
      { initialUrl: '/history?tab=measurements' },
    );
    await screen.findByTestId('weigh-in-2026-12-08');
    weighIns = [
      { date: '2026-12-01', weight: 181, unit: 'lbs' },
      { date: '2026-12-08', weight: 180, unit: 'lbs' },
      { date: '2026-12-15', weight: 82, unit: 'kg' },
      { date: '2026-12-22', weight: 179, unit: 'lbs' },
    ];
    act(() => router.push('/glossary'));
    await screen.findByText('Elsewhere');
    act(() => router.back());
    expect(await screen.findByTestId('weigh-in-2026-12-22')).toBeTruthy();
  });

  it('opens nothing on the web', async () => {
    await show('/history?tab=measurements');
    expect(await screen.findByTestId('weigh-in-2026-12-15')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(jest.mocked(global.fetch).mock.calls.some(([u]) => String(u).endsWith('/web-sign-in-tokens'))).toBe(false);
  });
});

// spec: requirement-317
describe('body measurement charts in Measurements (#3353)', () => {
  const m = (date: string, kind: string, value: number, side: BodyMeasurementResponse['side'] = 'none', unit: BodyMeasurementResponse['unit'] = 'in'): BodyMeasurementResponse => ({
    date,
    kind,
    side,
    value,
    unit,
  });
  const fat = (date: string, percent: number, method: BodyFatMethod): BodyMeasurementResponse => ({ ...m(date, 'body_fat', percent, 'none', '%'), method });
  /** The svg's labels aren't host text, so they're read from its Text elements. */
  const chartLabels = () => within(screen.getByTestId('measurement-chart')).UNSAFE_getAllByType(SvgText).map((t) => t.props.children);
  const byDate = () => screen.getAllByTestId(/^measurement-\d/).map((v) => v.props.children as string);
  const readout = () => screen.getByTestId('measurement-readout').props.children as string;
  async function choose(current: string, option: string) {
    fireEvent.press(await screen.findByRole('button', { name: current }));
    fireEvent.press(screen.getByRole('radio', { name: option }));
  }

  beforeEach(() => {
    measurements = [
      m('2026-12-01', 'chest', 40),
      m('2026-12-01', 'upper_arm', 14, 'left'),
      m('2026-12-11', 'upper_arm', 15, 'left'),
      // Stored in cm, shown in the lifter's inches.
      m('2026-12-11', 'upper_arm', 36.83, 'right', 'cm'),
    ];
  });

  it('charts a measurement one line per side, names them, and reads out the newest date', async () => {
    await show('/history?tab=measurements');
    await choose('Chart: Chest', 'Upper arm');
    const chart = await screen.findByTestId('measurement-chart');
    expect(chart.props.accessibilityLabel).toBe('Upper arm over time, left and right, between 14 and 15 in');
    expect(chartLabels()).toEqual(['15 in', '14 in', '2026-12-01', '2026-12-11']);
    expect(screen.getByLabelText('Left, dotted line, round points')).toBeTruthy();
    expect(screen.getByLabelText('Right, dashed line, hollow square points')).toBeTruthy();
    expect(readout()).toBe('2026-12-11: Left 15 in, Right 14.5 in');
    expect(byDate()).toEqual(['2026-12-11: Left 15 in, Right 14.5 in', '2026-12-01: Left 14 in']);
  });

  it('moves the readout with Earlier and Later', async () => {
    await show('/history?tab=measurements');
    await choose('Chart: Chest', 'Upper arm');
    expect(screen.getByRole('button', { name: 'Later date' }).props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(screen.getByRole('button', { name: 'Earlier date' }));
    expect(readout()).toBe('2026-12-01: Left 14 in');
    expect(screen.getByRole('button', { name: 'Earlier date' }).props.accessibilityState?.disabled).toBe(true);
  });

  it('moves the readout to the date nearest a tap, at the chart’s laid-out width (#3361)', async () => {
    await show('/history?tab=measurements');
    await choose('Chart: Chest', 'Upper arm');
    const chart = await screen.findByTestId('measurement-chart');
    // At 1000 wide, x 300 is nearest the first date; at the 320 start width it would be nearest the last.
    fireEvent(chart, 'layout', { nativeEvent: { layout: { width: 1000 } } });
    fireEvent.press(chart, { nativeEvent: { locationX: 300 } });
    expect(readout()).toBe('2026-12-01: Left 14 in');
  });

  it('draws no chart for readings on one date, and still lists them (#2862)', async () => {
    await show('/history?tab=measurements');
    expect(await screen.findByText('The chart starts once readings are on two dates.')).toBeTruthy();
    expect(screen.queryByTestId('measurement-chart')).toBeNull();
    expect(byDate()).toEqual(['2026-12-01: 40 in']);
  });

  it('offers the recorded and calculated body-fat methods, starts on the API’s newest, and reads a calculated one', async () => {
    measurements = [fat('2026-12-01', 20, 'dexa'), fat('2026-12-11', 19, 'dexa')];
    bodyFat = {
      formula: null,
      methods: ['us_navy', 'dexa'],
      method: null,
      byMethod: {
        us_navy: [
          { date: '2026-12-02', method: 'us_navy', percent: 18, calculated: true },
          { date: '2026-12-09', method: 'us_navy', percent: 17.5, calculated: true },
        ],
      },
    };
    await show('/history?tab=measurements');
    await waitFor(() => expect(readout()).toBe('2026-12-09: 17.5 %'));
    expect(jest.mocked(global.fetch).mock.calls.some(([u]) => String(u).endsWith('/measurements/body-fat?method=us_navy'))).toBe(true);
    expect(screen.getByTestId('measurement-chart').props.accessibilityLabel).toBe(
      'Body fat, US Navy tape method, over time, between 17.5 and 18 %',
    );
    fireEvent.press(screen.getByRole('button', { name: 'Body-fat method: US Navy tape method (calculated)' }));
    expect(screen.getAllByRole('radio').map((r) => r.props.accessibilityLabel)).toEqual([
      'US Navy tape method (calculated)',
      'DEXA (dual-energy X-ray absorptiometry)',
    ]);
    fireEvent.press(screen.getByRole('radio', { name: 'DEXA (dual-energy X-ray absorptiometry)' }));
    await waitFor(() => expect(readout()).toBe('2026-12-11: 19 %'));
  });

  it('says so when a calculated method’s readings can’t be read', async () => {
    measurements = [fat('2026-12-01', 20, 'dexa')];
    bodyFat = { formula: null, methods: ['us_navy', 'dexa'], method: null, byMethod: {} };
    failingMethods = ['us_navy'];
    await show('/history?tab=measurements');
    expect(await screen.findByText('We couldn’t load this method’s readings just now. Try again in a moment.')).toBeTruthy();
  });

  it('charts the recorded methods when the body-fat methods can’t be read', async () => {
    measurements = [fat('2026-12-01', 20, 'dexa'), fat('2026-12-11', 19, 'dexa')];
    bodyFat = 'fail';
    await show('/history?tab=measurements');
    await waitFor(() => expect(readout()).toBe('2026-12-11: 19 %'));
    expect(screen.queryByRole('button', { name: /^Body-fat method/ })).toBeNull();
  });

  it('keeps a calculated method on a refresh whose methods read fails, as the web does', async () => {
    measurements = [fat('2026-12-01', 20, 'dexa'), fat('2026-12-11', 19, 'dexa')];
    bodyFat = {
      formula: null,
      methods: ['us_navy', 'dexa'],
      method: null,
      byMethod: { us_navy: [{ date: '2026-12-09', method: 'us_navy', percent: 17.5, calculated: true }, { date: '2026-12-02', method: 'us_navy', percent: 18, calculated: true }] },
    };
    await show('/history?tab=measurements');
    await waitFor(() => expect(readout()).toBe('2026-12-09: 17.5 %'));
    bodyFat = 'fail';
    await act(async () => screen.UNSAFE_getByType(RefreshControl).props.onRefresh());
    expect(readout()).toBe('2026-12-09: 17.5 %');
    expect(screen.getByRole('button', { name: 'Body-fat method: US Navy tape method (calculated)' })).toBeTruthy();
  });

  it('keeps the picked date on a refresh when only the body-fat methods change', async () => {
    await show('/history?tab=measurements');
    await choose('Chart: Chest', 'Upper arm');
    fireEvent.press(screen.getByRole('button', { name: 'Earlier date' }));
    expect(readout()).toBe('2026-12-01: Left 14 in');
    bodyFat = { formula: null, methods: ['us_navy'], method: null, byMethod: {} };
    await act(async () => screen.UNSAFE_getByType(RefreshControl).props.onRefresh());
    expect(readout()).toBe('2026-12-01: Left 14 in');
  });

  it('says where to record one when there are none', async () => {
    measurements = [];
    await show('/history?tab=measurements');
    expect(await screen.findByText('No body measurements yet. Record them on Physique.')).toBeTruthy();
  });

  it('says so when the measurements can’t be read, and reads again on Retry', async () => {
    measurements = 'fail';
    await show('/history?tab=measurements');
    expect(await screen.findByText('Your body measurements couldn’t be loaded. Check your connection and try again.')).toBeTruthy();
    measurements = [m('2026-12-01', 'chest', 40)];
    // The weigh-ins loaded, so the only Retry is the measurements'.
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('2026-12-01: 40 in')).toBeTruthy();
  });
});

// spec: requirement-339
describe('finding body measurements in Measurements (#3367)', () => {
  beforeEach(() => {
    measurements = [{ date: '2026-12-01', kind: 'chest', side: 'none', value: 40, unit: 'in' }];
  });

  it('jumps from the top of the weigh-ins to the body measurements', async () => {
    const offset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    const end = jest.spyOn(FlatList.prototype, 'scrollToEnd').mockImplementation(() => {});
    await show('/history?tab=measurements');
    await screen.findByTestId('weigh-in-2026-12-15');
    // Before anything is measured it can only go to the end, where the section is.
    fireEvent.press(screen.getByRole('button', { name: 'Jump to body measurements' }));
    expect(end).toHaveBeenCalledTimes(1);
    // Measured: the section starts its height, and the list's padding, above the end.
    fireEvent(screen.UNSAFE_getByType(FlatList), 'contentSizeChange', 400, 2000);
    fireEvent(screen.getByTestId('weigh-ins-footer'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } } });
    fireEvent.press(screen.getByRole('button', { name: 'Jump to body measurements' }));
    expect(offset).toHaveBeenCalledWith({ offset: 2000 - 16 - 600, animated: true });
  });

  it('takes a screen reader to the body measurements’ heading when it jumps', async () => {
    jest.spyOn(FlatList.prototype, 'scrollToEnd').mockImplementation(() => {});
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
    await show('/history?tab=measurements');
    await screen.findByTestId('weigh-in-2026-12-15');
    // Other parts of the screen send focus events as they load: only the press's own call counts.
    const before = focus.mock.calls.length;
    fireEvent.press(screen.getByRole('button', { name: 'Jump to body measurements' }));
    expect(focus.mock.calls.slice(before)).toEqual([
      [expect.objectContaining({ props: expect.objectContaining({ children: 'Body measurements' }) }), 'focus'],
    ]);
  });

  it('offers no jump when there are no weigh-ins to pass', async () => {
    weighIns = [];
    await show('/history?tab=measurements');
    expect(await screen.findByTestId('measurement-chart-section')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Jump to body measurements' })).toBeNull();
  });

  it('says where to record new measurements, and opens Physique', async () => {
    const navigate = jest.spyOn(router, 'navigate').mockImplementation(() => undefined);
    await show('/history?tab=measurements');
    expect(await screen.findByText('Record new measurements on Physique.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Open Physique' }));
    // With the measurements form asked for, open and in view (#3367 usability run).
    expect(navigate).toHaveBeenCalledWith({ pathname: '/physique', params: { record: '1' } });
  });
});

// spec: requirement-339
describe('deleting a body measurement value (#3367)', () => {
  const m = (date: string, kind: string, value: number, side: BodyMeasurementResponse['side'] = 'none', unit: BodyMeasurementResponse['unit'] = 'in'): BodyMeasurementResponse => ({
    date,
    kind,
    side,
    value,
    unit,
  });
  const byDate = () => screen.getAllByTestId(/^measurement-\d/).map((v) => v.props.children as string);
  const arms = [m('2026-12-01', 'upper_arm', 14, 'left'), m('2026-12-11', 'upper_arm', 15, 'left'), m('2026-12-11', 'upper_arm', 36.83, 'right', 'cm')];

  beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    measurements = arms;
  });

  it('deletes one side’s value only once the confirmation’s Delete is pressed', async () => {
    await show('/history?tab=measurements');
    fireEvent.press(await screen.findByRole('button', { name: 'Delete Upper arm (right) of 2026-12-11' }));
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.slice(0, 2)).toEqual(['Delete Upper arm (right) of 2026-12-11?', '14.5 in. This can’t be undone.']);
    expect(writes).toEqual([]);
    // Each side of a date has its own Delete, named by side.
    expect(screen.getAllByText(/^Delete (left|right)$/).map((t) => [t.props.children].flat().join(''))).toEqual(['Delete left', 'Delete right', 'Delete left']);
    measurements = arms.slice(0, 2);
    confirmAlert();
    expect(await screen.findByText('Deleted Upper arm (right) of 2026-12-11.')).toBeTruthy();
    expect(writes).toEqual([{ method: 'DELETE', url: expect.stringMatching(/\/measurements\/2026-12-11\/upper_arm\?side=right$/), body: undefined }]);
    expect(byDate()).toEqual(['2026-12-11: Left 15 in', '2026-12-01: Left 14 in']);
  });

  it('names a recorded body-fat method in what it deletes, and offers no Delete for a calculated one', async () => {
    measurements = [{ ...m('2026-12-01', 'body_fat', 20, 'none', '%'), method: 'dexa' }];
    bodyFat = {
      formula: null,
      methods: ['dexa', 'us_navy'],
      method: null,
      byMethod: { us_navy: [{ date: '2026-12-02', method: 'us_navy', percent: 18, calculated: true }] },
    };
    await show('/history?tab=measurements');
    fireEvent.press(await screen.findByRole('button', { name: 'Delete Body fat: DEXA (dual-energy X-ray absorptiometry) of 2026-12-01' }));
    confirmAlert();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.url).toMatch(/\/measurements\/2026-12-01\/body_fat\?side=none&method=dexa$/);
    measurements = [{ ...m('2026-12-01', 'body_fat', 20, 'none', '%'), method: 'dexa' }];
    fireEvent.press(await screen.findByRole('button', { name: /^Body-fat method/ }));
    fireEvent.press(screen.getByRole('radio', { name: 'US Navy tape method (calculated)' }));
    expect(await screen.findByText('2026-12-02: 18 %')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Delete Body fat/ })).toBeNull();
  });

  it('says so when a delete fails, and keeps the value', async () => {
    writeFailure = { status: 500, body: { code: 'internal-error', message: 'x' } };
    await show('/history?tab=measurements');
    fireEvent.press(await screen.findByRole('button', { name: 'Delete Upper arm (left) of 2026-12-01' }));
    confirmAlert();
    expect(await screen.findByText('Deleting the measurement failed. Try again in a moment.')).toBeTruthy();
    expect(byDate()).toEqual(['2026-12-11: Left 15 in, Right 14.5 in', '2026-12-01: Left 14 in']);
    expect(screen.getByRole('button', { name: 'Delete Upper arm (left) of 2026-12-01' }).props.accessibilityState?.disabled).toBeFalsy();
  });
});

/** Presses the destructive button of the confirmation `Alert.alert` was last called with. */
function confirmAlert() {
  const call = jest.mocked(Alert.alert).mock.calls.at(-1);
  const destructive = call?.[2]?.find((b) => b.style === 'destructive');
  act(() => destructive?.onPress?.());
}

/** How many times the program's sets were read. */
const setReads = () => jest.mocked(global.fetch).mock.calls.filter(([u]) => /\/programs\/lg\/lift-records$/.test(String(u))).length;

// spec: requirement-313
describe('editing a set and undoing an import (#3267)', () => {
  beforeEach(() => {
    // Macrocycle 2 was logged in the app, so its sets can be edited.
    macrocycles = [macrocycle(1, { origin: 'imported' }), macrocycle(2, { current: true, status: 'in-progress' })];
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  it('saves reps and notes, leaving out a weight that wasn’t changed, then reads the history again', async () => {
    await show();
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Squat set of 2026-12-01' }));
    expect(screen.getByLabelText('Weight (lbs)').props.value).toBe('225');
    fireEvent.changeText(screen.getByLabelText('Reps'), '6');
    fireEvent.changeText(screen.getByLabelText('Notes'), 'paused');
    const reads = setReads();
    fireEvent.press(screen.getByRole('button', { name: 'Save Squat set of 2026-12-01' }));
    expect(await screen.findByText('Set saved.')).toBeTruthy();
    // The set's own card says so too, for a lifter scrolled away from the note above the list.
    expect(within(screen.getByTestId('set-s2')).getByText('Saved.')).toBeTruthy();
    expect(writes).toEqual([
      { method: 'PATCH', url: expect.stringMatching(/\/programs\/lg\/lift-records\/s2$/), body: { reps: 6, notes: 'paused' } },
    ]);
    expect(setReads()).toBeGreaterThan(reads);
    expect(screen.queryByTestId('edit-set-s2')).toBeNull();
  });

  it('says what to fix and sends nothing when the reps aren’t a whole number of 1 or more', async () => {
    await show();
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Squat set of 2026-12-01' }));
    fireEvent.changeText(screen.getByLabelText('Reps'), '0');
    fireEvent.press(screen.getByRole('button', { name: 'Save Squat set of 2026-12-01' }));
    expect(await screen.findByText('Enter reps as a whole number of 1 or more.')).toBeTruthy();
    expect(writes).toEqual([]);
  });

  it('shows the API’s own message when a save is refused, and keeps the form open', async () => {
    writeFailure = { status: 409, body: { code: 'macrocycle-read-only', message: 'Undo its import to change this set.' } };
    await show();
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Squat set of 2026-12-01' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save Squat set of 2026-12-01' }));
    expect(await screen.findByText('Undo its import to change this set.')).toBeTruthy();
    expect(screen.getByTestId('edit-set-s2')).toBeTruthy();
  });

  it('locks a complex round’s weight and says why', async () => {
    await show();
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Bench Press set of 2026-11-20' }));
    expect(screen.getByLabelText('Weight (lbs)').props.editable).toBe(false);
    expect(screen.getByText(/A complex round has one weight for every lift/)).toBeTruthy();
  });

  it('deletes a set only once the lifter confirms, and takes it off the list', async () => {
    await show();
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Squat set of 2026-11-10' }));
    fireEvent.press(screen.getByRole('button', { name: 'Delete Squat set of 2026-11-10' }));
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe('Delete Squat set of 2026-11-10 (200 lbs × 5)?');
    expect(writes).toEqual([]);
    confirmAlert();
    expect(await screen.findByText('Set deleted.')).toBeTruthy();
    expect(writes).toEqual([{ method: 'DELETE', url: expect.stringMatching(/\/lift-records\/s1$/), body: undefined }]);
    expect(screen.queryByText('felt easy')).toBeNull();
  });

  it('offers no Edit for a set in an imported macrocycle or a non-cycle set', async () => {
    records.lg!.push(set({ id: 'i1', macrocycleNum: 1, lift: 'Deadlift', date: '2026-01-15', weight: 315 }));
    await show();
    await screen.findByText('225 lbs × 5');
    expect(screen.queryByRole('button', { name: /^Edit Deadlift/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit Row/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Edit / })).toHaveLength(3);
  });

  it('undoes an import once the lifter confirms, says what it did, and reads the history again', async () => {
    importBatches = [
      { id: 'b-new', program: 'lg', createdAt: '2026-12-20T10:00:00Z', macrocycleIds: ['m1'] },
      { id: 'b-old', program: 'lg', createdAt: '2026-11-20T10:00:00Z', macrocycleIds: ['m1', 'm2'] },
      { id: 'b-none', program: 'lg', createdAt: '2026-10-01T10:00:00Z', macrocycleIds: [] },
    ];
    await show('/history?tab=macrocycles');
    // The newest import that touched each macrocycle, and the import that added none here.
    const m1 = await screen.findByRole('button', { name: 'Undo import of macrocycle 1' });
    expect(screen.getByRole('button', { name: 'Undo import of macrocycle 2' })).toBeTruthy();
    expect(screen.getByText('Import of 2026-10-01, which replaced stored history and added no macrocycle here')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo import of 2026-10-01' })).toBeTruthy();

    fireEvent.press(m1);
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe('Undo this import?');
    expect(writes).toEqual([]);
    const reads = setReads();
    confirmAlert();
    expect(await screen.findByText('Undo complete: 3 restored, 1 skipped.')).toBeTruthy();
    expect(writes).toEqual([
      { method: 'POST', url: expect.stringMatching(/\/programs\/lg\/import\/b-new\/undo\?today=/), body: undefined },
    ]);
    expect(setReads()).toBeGreaterThan(reads);
  });

  it('shows a refused undo under its own macrocycle', async () => {
    importBatches = [{ id: 'b1', program: 'lg', createdAt: '2026-12-20T10:00:00Z', macrocycleIds: ['m2'] }];
    writeFailure = { status: 409, body: { code: 'macrocycle-busy', message: 'Another change is running. Try again in a moment.' } };
    await show('/history?tab=macrocycles');
    fireEvent.press(await screen.findByRole('button', { name: 'Undo import of macrocycle 2' }));
    confirmAlert();
    expect(await screen.findByText('Another change is running. Try again in a moment.')).toBeTruthy();
  });

  it('brings the set being edited to the top when the keyboard opens', async () => {
    const scroll = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});
    await show();
    act(() => DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height: 300 } }));
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Squat set of 2026-12-01' }));
    act(() => DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height: 300 } }));
    expect(scroll).toHaveBeenCalledTimes(1);
    const { index } = scroll.mock.calls[0]![0];
    const list = screen.UNSAFE_getByType(FlatList);
    expect(list.props.data[index].key).toBe('s2');
    scroll.mockRestore();
  });

  it('keeps an edit, still waiting on its save, when the view changes and comes back', async () => {
    let answer!: () => void;
    holdWrites = new Promise((resolve) => {
      answer = resolve;
    });
    await show();
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Squat set of 2026-12-01' }));
    fireEvent.changeText(screen.getByLabelText('Notes'), 'belt');
    fireEvent.press(screen.getByRole('button', { name: 'Save Squat set of 2026-12-01' }));
    fireEvent.press(screen.getByRole('tab', { name: 'Macrocycles' }));
    fireEvent.press(screen.getByRole('tab', { name: 'Lift History' }));
    // The form came back as it was: the note typed, and no second save possible.
    expect(screen.getByLabelText('Notes').props.value).toBe('belt');
    expect(screen.getByRole('button', { name: 'Save Squat set of 2026-12-01' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit Squat set of 2026-11-10' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: 'Save Squat set of 2026-12-01' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await act(async () => answer());
    expect(writes).toHaveLength(1);
    expect(await screen.findByText('Set saved.')).toBeTruthy();
  });

  it('forgets an undo’s outcome and a saved note when another program is chosen', async () => {
    importBatches = [{ id: 'b1', program: 'lg', createdAt: '2026-12-20T10:00:00Z', macrocycleIds: ['m2'] }];
    await show('/history?tab=macrocycles');
    fireEvent.press(await screen.findByRole('button', { name: 'Undo import of macrocycle 2' }));
    confirmAlert();
    expect(await screen.findByText('Undo complete: 3 restored, 1 skipped.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Program: LG (active)' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Other' }));
    expect(await screen.findByText('No macrocycles yet.')).toBeTruthy();
    expect(screen.queryByText('Undo complete: 3 restored, 1 skipped.')).toBeNull();
  });

  it('says Undo isn’t available when the imports can’t be read', async () => {
    importBatches = 'fail';
    await show('/history?tab=macrocycles');
    expect(await screen.findByText('Undoing an import isn’t available right now. Pull down to try again.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Undo import/ })).toBeNull();
  });
});

describe('program compliance on History (#3489)', () => {
  // The card renders only once History has loaded, after `show()` returns (#3598), so a test's
  // first use of it waits for it with `findCard`; `card` is for uses after that.
  const card = () => within(screen.getByTestId('compliance-card'));
  const findCard = async () => within(await screen.findByTestId('compliance-card'));

  // spec: requirement-323
  it('shows the figure against the goal, the window and the misses, and opens the goal', async () => {
    await show();
    expect(await screen.findByText('86% of workouts done · goal 90%')).toBeTruthy();
    expect(card().getByText('Below your goal')).toBeTruthy();
    expect(
      card().getByText('12 of 14 due workouts done in the last 91 days, in all your programs. 2 workouts missed, 1 of them for injury, excessive fatigue or illness.'),
    ).toBeTruthy();
    const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
    fireEvent.press(card().getByRole('button', { name: 'Change your goal' }));
    expect(push).toHaveBeenCalledWith(GOAL_HREF);
    expect(GOAL_HREF).toEqual({ pathname: '/settings/schedule', params: { show: 'goal' } });
    push.mockRestore();
    // Above the views, so it's there whichever one is open.
    fireEvent.press(screen.getByRole('tab', { name: 'TM Timeline' }));
    expect(screen.getByText('86% of workouts done · goal 90%')).toBeTruthy();
  });

  // spec: requirement-353
  it('lists the missed workouts behind a button, opening one in the current macrocycle', async () => {
    await show();
    const open = await (await findCard()).findByRole('button', { name: 'Which workouts were missed' });
    expect(screen.queryByTestId('compliance-missed')).toBeNull();
    fireEvent.press(open);
    const missed = within(screen.getByTestId('compliance-missed'));
    const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
    fireEvent.press(missed.getByRole('link', { name: 'Mon, Dec 28, LG · macrocycle 2, workout 4, Not logged' }));
    expect(push).toHaveBeenCalledWith({
      pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]',
      params: { macrocycleNum: '2', workoutNum: '4' },
    });
    push.mockRestore();
    // Named from History's own program list: "LG" is a custom program's name there, not its id.
    // Another program's has no workout page to open, so it's listed without a link.
    expect(missed.getByLabelText(/Wed, Nov 4, .* · macrocycle 1, workout 2, Skipped: Travel/)).toBeTruthy();
    expect(missed.getAllByRole('link')).toHaveLength(1);
    expect(missed.getByText('Only your current macrocycle’s workouts can be opened.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Hide the missed workouts' }));
    expect(screen.queryByTestId('compliance-missed')).toBeNull();
  });

  // spec: requirement-324
  it('lists each reason with its count behind a button, marks the legitimate ones, and notes one that recurs', async () => {
    await show();
    const open = await screen.findByRole('button', { name: 'Why workouts were skipped' });
    expect(open.props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.queryByTestId('compliance-reasons')).toBeNull();
    fireEvent.press(open);
    const reasons = within(screen.getByTestId('compliance-reasons'));
    expect(reasons.getByText('Why workouts were skipped, in all your programs since you started')).toBeTruthy();
    expect(
      reasons.getByText('Injury, excessive fatigue and illness are legitimate reasons. Workouts skipped for them still count as missed.'),
    ).toBeTruthy();
    expect(reasons.getByText('3 workouts')).toBeTruthy();
    expect(reasons.getByText(' (legitimate)')).toBeTruthy();
    expect(reasons.getByText('Injury has come up in 2 macrocycles. This can point at training intensity and volume.')).toBeTruthy();
    expect(reasons.getByText('1 workout')).toBeTruthy();
    // Travel isn't legitimate, so only one reason is marked.
    expect(reasons.getAllByText(' (legitimate)')).toHaveLength(1);
    fireEvent.press(screen.getByRole('button', { name: 'Hide why workouts were skipped' }));
    expect(screen.queryByTestId('compliance-reasons')).toBeNull();
  });

  // spec: rule-331
  it('shows no figure when nothing was due, and no reasons when none were given', async () => {
    compliance = { ...(compliance as ComplianceResponse), due: 0, done: 0, missed: 0, legitimateMisses: 0, percent: null, reasons: [] };
    await show();
    expect(await screen.findByText('No workouts were due in the last 91 days, in all your programs.')).toBeTruthy();
    expect(screen.queryByText(/of workouts done/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Why workouts were skipped' })).toBeNull();
    expect(screen.queryByText('No reason was given for the missed workouts.')).toBeNull();
  });

  it('says no reason was given when a workout was missed without one', async () => {
    compliance = { ...(compliance as ComplianceResponse), due: 4, done: 3, missed: 1, legitimateMisses: 0, percent: 75, reasons: [] };
    await show();
    expect(await (await findCard()).findByText('No reason was given for the missed workouts.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Why workouts were skipped' })).toBeNull();
  });

  it('says so when compliance can’t be read, keeps the rest of History, and reads again on Retry', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    compliance = 'fail';
    await show();
    expect(await (await findCard()).findByText('We couldn’t load your compliance just now.')).toBeTruthy();
    expect(await screen.findByText('225 lbs × 5')).toBeTruthy();
    compliance = { windowStart: '2026-10-02', windowEnd: '2026-12-31', due: 4, done: 4, missed: 0, legitimateMisses: 0, percent: 100, goal: 90, reasons: [] };
    fireEvent.press(card().getByRole('button', { name: 'Retry compliance' }));
    expect(await screen.findByText('100% of workouts done · goal 90%')).toBeTruthy();
    expect(card().getByText('Meets your goal')).toBeTruthy();
  });

  it('keeps the figure when a pull down’s read fails, says it may be out of date, and clears that on Retry', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await show();
    await screen.findByText('86% of workouts done · goal 90%');
    compliance = 'fail';
    const list = screen.UNSAFE_getByType(FlatList);
    await act(async () => list.props.refreshControl.props.onRefresh());
    expect(await card().findByText('Couldn’t refresh your compliance, so this may be out of date.')).toBeTruthy();
    expect(card().getByText('86% of workouts done · goal 90%')).toBeTruthy();
    compliance = { windowStart: '2026-10-02', windowEnd: '2026-12-31', due: 4, done: 4, missed: 0, legitimateMisses: 0, percent: 100, goal: 90, reasons: [] };
    fireEvent.press(card().getByRole('button', { name: 'Retry compliance' }));
    expect(await screen.findByText('100% of workouts done · goal 90%')).toBeTruthy();
    expect(card().queryByText('Couldn’t refresh your compliance, so this may be out of date.')).toBeNull();
  });
});
