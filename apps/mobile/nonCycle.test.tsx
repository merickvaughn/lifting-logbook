import { localToday } from '@lifting-logbook/core';
import type {
  LiftingProgramSpecResponse,
  LiftRecordResponse,
  MacrocycleDashboardResponse,
  NonCycleWorkoutResponse,
  TrainingMaxResponse,
} from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Stack, router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Text } from 'react-native';

import NonCycleWorkoutScreen from './app/(authed)/non-cycle/[workoutNum]';
import { ThemeProvider } from './theme';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// The native module isn't there under Jest; the platform's own random UUID stands in, as in workout.test.tsx.
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

const PROGRAM = '5-3-1';
const CATALOG = ['Back Squat', 'Bench Press', 'Romanian Deadlift'];
const MC = 'nc-mc-1';

const set = (over: Partial<LiftRecordResponse> & { id: string }): LiftRecordResponse =>
  ({
    program: NON_CYCLE_PROGRAM,
    macrocycleNum: 1,
    workoutNum: 7,
    date: '2026-12-20',
    lift: 'Back Squat',
    setNum: 1,
    weight: 225,
    reps: 5,
    ...over,
  }) as LiftRecordResponse;

/** The stored workout 7, changed by the writes the stub accepts; null once deleted. */
let workout: NonCycleWorkoutResponse | null;
/** How the next set write answers. */
let writeAnswer: 'ok' | 'offline';
let nextId: number;
/** The lifter's active program, null for none. */
let activeProgram: string | null;
/** The active program's maxes, which a max write changes. */
let maxes: TrainingMaxResponse[];
/** How a max write answers: stored, stored but answered 500, or refused with a 500 and not stored. */
let maxWrite: 'ok' | 'landed-500' | 'fail' | 'refused';
/** A set whose hold (holdsMax: true) fails. */
let holdFails: string | null;
/** Holds a new set's POST until released, to press Finish while it's sending. */
let postGate: Promise<void> | null;
/** The current macrocycle's dashboard, or null for none. */
let dashboard: MacrocycleDashboardResponse | null;

const SPEC: LiftingProgramSpecResponse[] = [
  {
    week: 1,
    lift: 'Back Squat',
    order: 1,
    offset: 0,
    increment: 5,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: '',
    wtDecrementPct: 0,
    activation: 'none',
    progression: 'linear',
  },
];
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** The writes sent, with their path, body and headers. */
const writes = (method: string) =>
  jest
    .mocked(global.fetch)
    .mock.calls.filter(([, init]) => init?.method === method)
    .map(([url, init]) => {
      const headers = new Headers(init?.headers);
      return {
        path: String(url).replace(/^.*\/v1/, ''),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        key: headers.get('Idempotency-Key'),
        macrocycleId: headers.get('X-Macrocycle-Id'),
      };
    });

beforeEach(() => {
  workout = { workoutNum: 7, date: '2026-12-20', macrocycleId: MC, records: [set({ id: 'r1' }), set({ id: 'r2', lift: 'custom-1', setNum: 1, weight: 40, reps: 10 })] };
  writeAnswer = 'ok';
  nextId = 10;
  activeProgram = PROGRAM;
  maxes = [{ lift: 'Back Squat', weight: 300, unit: 'lbs', dateUpdated: '2026-11-01' }];
  maxWrite = 'ok';
  holdFails = null;
  postGate = null;
  dashboard = null;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/users/me/settings')) return json({ activeProgram, unit: 'lbs' });
    if (url.endsWith(`/programs/${PROGRAM}/spec`)) return json(SPEC);
    if (url.endsWith('/lifts/metadata')) return json([]);
    if (url.endsWith(`/programs/${PROGRAM}/training-maxes`)) {
      if (method === 'PATCH') {
        const [sent] = JSON.parse(String(init?.body)).maxes;
        if (maxWrite === 'refused') return json({ code: 'validation', message: 'Refused' }, 400);
        if (maxWrite !== 'fail') maxes = maxes.map((m) => (m.lift === sent.lift ? { ...m, weight: sent.weight } : m));
        if (maxWrite !== 'ok') return json({ code: 'internal', message: 'Internal server error' }, 500);
      }
      return json(maxes);
    }
    if (url.endsWith(`/programs/${PROGRAM}/macrocycles/current`)) {
      return dashboard ? json(dashboard) : json({ code: 'not-found', message: 'No macrocycle' }, 404);
    }
    if (url.endsWith(`/programs/${PROGRAM}/macrocycles`)) {
      return json(dashboard ? [{ id: 'mc-old', current: false }, { id: 'mc-3', current: true }] : []);
    }
    if (url.endsWith('/attach') && method === 'POST') return new Response(null, { status: 204 });
    if (url.includes('/lifts/custom')) return json([{ id: 'custom-1', name: 'Yoke Walk', isCustom: true, createdAt: '2026-01-01' }]);
    if (url.endsWith(`/programs/${PROGRAM}/lifts`)) return json(CATALOG);
    if (url.endsWith('/equipment')) return json({ equipment: null });
    if (url.includes('/non-cycle-reference')) {
      return json({ lift: 'Back Squat', reference: { trainingMax: 300, previous: { weight: 270, reps: 6 } } });
    }
    if (url.endsWith('/non-cycle-workouts') && method === 'POST') {
      const body = JSON.parse(String(init?.body));
      workout = { workoutNum: 8, date: body.date, macrocycleId: MC, records: [set({ id: 'new-1', workoutNum: 8, ...body })] };
      return json(workout, 201);
    }
    if (url.endsWith('/non-cycle-workouts/7')) {
      if (method === 'DELETE') {
        workout = null;
        return new Response(null, { status: 204 });
      }
      return workout ? json(workout) : json({ statusCode: 404, message: 'Not Found' }, 404);
    }
    if (url.includes(`/programs/${NON_CYCLE_PROGRAM}/lift-records`)) {
      if (method === 'POST' && postGate) await postGate;
      if (writeAnswer === 'offline') throw new TypeError('Network request failed');
      if (method === 'POST') {
        return json(set({ id: `r${nextId++}`, ...JSON.parse(String(init?.body)) }), 201);
      }
      if (method === 'PATCH') {
        const id = url.split('/').at(-1);
        const before = workout?.records.find((r) => r.id === id);
        const { holdsMax, ...changes } = JSON.parse(String(init?.body));
        if (holdsMax === true && id === holdFails) return json({ code: 'internal', message: 'Internal server error' }, 500);
        // The API sends holdsMax only when true.
        return json({ ...before, ...changes, ...(holdsMax === true && { holdsMax }) });
      }
      if (method === 'DELETE') return new Response(null, { status: 204 });
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function open(url: string) {
  renderRouter(
    {
      _layout: () => (
        <ThemeProvider>
          <Stack />
        </ThemeProvider>
      ),
      'non-cycle/[workoutNum]': NonCycleWorkoutScreen,
      history: () => <Text>History list</Text>,
      workout: () => <Text>Workout tab</Text>,
    },
    { initialUrl: url },
  );
  await screen.findByTestId('non-cycle-screen');
  // The container is drawn while the workout loads, so wait for the read to settle before any
  // test queries the form synchronously; on a loaded runner it hadn't yet (#3308). A boolean, as
  // in chooseLift, so a failed check doesn't print the whole fiber.
  await waitFor(() => expect(screen.queryByLabelText('Loading the workout') === null).toBe(true));
}

/** Picks `lift` from the lift sheet. */
async function chooseLift(lift: string, current = 'Choose a lift') {
  fireEvent.press(screen.getByRole('button', { name: current }));
  const sheet = await screen.findByTestId('non-cycle-lift-sheet');
  fireEvent.press(within(sheet).getByRole('button', { name: lift }));
  // A boolean, not `expect(element).toBeNull()`: each failed check of that prints the element's
  // whole React fiber, which holds up the screen while it waits (#3262).
  await waitFor(() => expect(screen.queryByTestId('non-cycle-lift-sheet') === null).toBe(true));
}

/** Presses the destructive button of the confirmation `Alert.alert` was last called with. */
function confirmAlert() {
  const call = jest.mocked(Alert.alert).mock.calls.at(-1);
  const destructive = call?.[2]?.find((b) => b.style === 'destructive');
  act(() => destructive?.onPress?.());
}

// spec: requirement-309
describe('a non-cycle workout on the phone (#3240)', () => {
  it('starts a workout with its first set, then shows it by number with its date fixed', async () => {
    await open('/non-cycle/new');
    expect(await screen.findByText('New non-cycle workout', { exact: true })).toBeTruthy();
    expect(screen.getByLabelText('Date (year-month-day)').props.value).toBe(localToday());
    await chooseLift('Back Squat');
    expect(await screen.findByText(/Your program’s training max: 300 lbs/)).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '185');
    fireEvent.changeText(screen.getByLabelText('Reps'), '8');
    fireEvent.press(screen.getByRole('button', { name: 'Save set' }));

    expect(await screen.findByText('Logged Back Squat set 1: 185 lbs × 8.')).toBeTruthy();
    expect(writes('POST')).toEqual([
      expect.objectContaining({ path: '/non-cycle-workouts', body: { date: localToday(), lift: 'Back Squat', setNum: 1, weight: 185, reps: 8 } }),
    ]);
    expect(screen.getAllByText('Non-cycle workout 8').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('Date (year-month-day)')).toBeNull();
    expect(screen.getByText(`Date: ${localToday()}. Fixed once the first set was saved.`)).toBeTruthy();
    // The lift and weight stay for the next set; the reps go.
    expect(screen.getByLabelText('Weight (lbs)').props.value).toBe('185');
    expect(screen.getByLabelText('Reps').props.value).toBe('');
  });

  it('refuses a date after today, or one that isn’t a day', async () => {
    await open('/non-cycle/new');
    await chooseLift('Back Squat');
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '185');
    fireEvent.changeText(screen.getByLabelText('Reps'), '8');
    fireEvent.changeText(screen.getByLabelText('Date (year-month-day)'), '2999-01-01');
    expect(screen.getByText('The date can’t be later than today.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Date (year-month-day)'), '2026-02-30');
    expect(screen.getByText(/as year-month-day/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save set' }));
    expect(writes('POST')).toEqual([]);
  });

  it('adds a later set under non-cycle, numbered for its lift, and resends a failed one under the same key', async () => {
    await open('/non-cycle/7');
    // The last set's lift, by its name though it's stored under an id (#1737).
    expect(await screen.findByRole('button', { name: 'Lift: Yoke Walk. Change the lift' })).toBeTruthy();
    await chooseLift('Back Squat', 'Lift: Yoke Walk. Change the lift');
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '235');
    fireEvent.changeText(screen.getByLabelText('Reps'), '3');
    writeAnswer = 'offline';
    fireEvent.press(screen.getByRole('button', { name: 'Save set' }));
    expect(await screen.findByText(/Couldn’t save the set/)).toBeTruthy();
    writeAnswer = 'ok';
    fireEvent.press(screen.getByRole('button', { name: 'Save set' }));
    expect(await screen.findByText('Logged Back Squat set 2: 235 lbs × 3.')).toBeTruthy();

    const sent = writes('POST');
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({
      path: `/programs/${NON_CYCLE_PROGRAM}/lift-records`,
      body: { program: NON_CYCLE_PROGRAM, macrocycleNum: 1, workoutNum: 7, date: '2026-12-20', lift: 'Back Squat', setNum: 2, weight: 235, reps: 3 },
      key: expect.any(String),
      macrocycleId: MC,
    });
    expect(sent[0]?.key).toBe(sent[1]?.key);
    expect(screen.getByText('Back Squat set 2: 235 lbs × 3')).toBeTruthy();
  });

  it('edits a set’s weight and reps, and deletes one after a confirmation', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await open('/non-cycle/7');
    expect(await screen.findByText('Yoke Walk set 1: 40 lbs × 10')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Back Squat set 1' }));
    fireEvent.changeText(screen.getByLabelText('Back Squat set 1 reps'), '6');
    fireEvent.press(screen.getByRole('button', { name: 'Save Back Squat set 1' }));
    expect(await screen.findByText('Updated Back Squat set 1: 225 lbs × 6.')).toBeTruthy();
    expect(writes('PATCH')).toEqual([
      { path: `/programs/${NON_CYCLE_PROGRAM}/lift-records/r1`, body: { weight: 225, reps: 6 }, key: null, macrocycleId: MC },
    ]);

    // Delete sits beside Edit, without opening the set first.
    fireEvent.press(screen.getByRole('button', { name: 'Delete Yoke Walk set 1' }));
    expect(Alert.alert).toHaveBeenLastCalledWith('Delete Yoke Walk set 1?', 'This can’t be undone.', expect.any(Array), expect.any(Object));
    expect(writes('DELETE')).toEqual([]);
    confirmAlert();
    expect(await screen.findByText('Deleted Yoke Walk set 1.')).toBeTruthy();
    expect(writes('DELETE')).toEqual([expect.objectContaining({ path: `/programs/${NON_CYCLE_PROGRAM}/lift-records/r2` })]);
    expect(screen.queryByText('Yoke Walk set 1: 40 lbs × 10')).toBeNull();
  });

  it('shows a set of a complex, group or drop set without Edit', async () => {
    workout = {
      workoutNum: 7,
      date: '2026-12-20',
      macrocycleId: MC,
      records: [set({ id: 'r1', setStyle: 'drop', stages: [{ weight: 185, reps: 4 }] }), set({ id: 'r3', setNum: 2, setGroup: 'A' })],
    };
    await open('/non-cycle/7');
    await screen.findByText(/^Back Squat set 1: 225 lbs × 5/);
    expect(screen.getAllByText('Part of a complex, group or drop set: edit it on the web.')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull();
  });

  it('deletes the workout after a confirmation and goes to History', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await open('/non-cycle/7');
    fireEvent.press(await screen.findByRole('button', { name: 'Delete workout' }));
    expect(Alert.alert).toHaveBeenLastCalledWith('Delete non-cycle workout 7?', 'All its sets go with it. This can’t be undone.', expect.any(Array), expect.any(Object));
    confirmAlert();
    expect(await screen.findByText('History list')).toBeTruthy();
    expect(writes('DELETE')).toEqual([{ path: '/non-cycle-workouts/7', body: undefined, key: null, macrocycleId: MC }]);
  });

  it('starts one workout however fast Save set is pressed twice', async () => {
    await open('/non-cycle/new');
    await chooseLift('Back Squat');
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '185');
    fireEvent.changeText(screen.getByLabelText('Reps'), '8');
    const save = screen.getByRole('button', { name: 'Save set' });
    // Both taps land before the screen re-renders and greys the button, as two quick taps can on a phone.
    act(() => {
      fireEvent.press(save);
      fireEvent.press(save);
    });
    expect(await screen.findByText('Logged Back Squat set 1: 185 lbs × 8.')).toBeTruthy();
    expect(writes('POST')).toHaveLength(1);
  });

  it('opens one delete confirmation however often Delete is pressed', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await open('/non-cycle/7');
    const remove = await screen.findByRole('button', { name: 'Delete workout' });
    fireEvent.press(remove);
    fireEvent.press(remove);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('says why Save set is greyed', async () => {
    await open('/non-cycle/new');
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '185');
    expect(screen.getByText('Choose a lift to save the set.')).toBeTruthy();
    await chooseLift('Back Squat');
    fireEvent.changeText(screen.getByLabelText('Reps'), '5.5');
    expect(screen.getByText('Enter a weight of 0 or more and whole reps above 0.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Reps'), '5');
    expect(screen.queryByText('Enter a weight of 0 or more and whole reps above 0.')).toBeNull();
  });

  it('follows a link to another workout while it’s open', async () => {
    await open('/non-cycle/new');
    expect(await screen.findByLabelText('Date (year-month-day)')).toBeTruthy();
    act(() => router.setParams({ workoutNum: '7' }));
    expect(await screen.findByText('Yoke Walk set 1: 40 lbs × 10')).toBeTruthy();
    expect(screen.getByText('Date: 2026-12-20. Fixed once the first set was saved.')).toBeTruthy();
  });

  it('says so when the workout is gone, and offers a new one', async () => {
    workout = null;
    await open('/non-cycle/7');
    expect(await screen.findByText('There’s no non-cycle workout 7. It may have been deleted.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Start a new one' }));
    expect(await screen.findByLabelText('Date (year-month-day)')).toBeTruthy();
  });
});

/** Workout 7 with two Back Squat sets, the top one past the 300 lbs max. */
function heavyWorkout() {
  workout = {
    workoutNum: 7,
    date: '2026-12-20',
    macrocycleId: MC,
    records: [set({ id: 'r1', weight: 315 }), set({ id: 'r2', setNum: 2, weight: 295 })],
  };
}

/** The PATCHes of lift records, as [record id, holdsMax] pairs. */
const holds = () =>
  writes('PATCH')
    .filter((w) => w.path.includes('/lift-records/'))
    .map((w) => [w.path.split('/').at(-1), w.body.holdsMax]);
const maxWrites = () => writes('PATCH').filter((w) => w.path === `/programs/${PROGRAM}/training-maxes`);

async function finish() {
  fireEvent.press(await screen.findByRole('button', { name: 'Finish workout' }));
  return screen.findByTestId('max-reset-sheet');
}

// spec: requirement-312
describe('Finish workout’s training-max question on the phone (#3265)', () => {
  it('goes to History when no set went past a max', async () => {
    await open('/non-cycle/7');
    fireEvent.press(await screen.findByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    expect(writes('PATCH')).toEqual([]);
  });

  it('goes to History with no active program, reading no maxes', async () => {
    heavyWorkout();
    activeProgram = null;
    await open('/non-cycle/7');
    fireEvent.press(await screen.findByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    expect(jest.mocked(global.fetch).mock.calls.some(([url]) => String(url).includes('/training-maxes'))).toBe(false);
  });

  it('Yes holds the lift’s sets, writes the proposed max, then goes to History', async () => {
    heavyWorkout();
    await open('/non-cycle/7');
    const sheet = await finish();
    expect(within(sheet).getByText(/You hit the target reps at 315 lbs\./)).toBeTruthy();
    fireEvent.press(within(sheet).getByRole('button', { name: 'Back Squat: yes, set 320 lbs' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    expect(holds()).toEqual([['r1', true], ['r2', true]]);
    expect(maxWrites()).toEqual([expect.objectContaining({ body: { maxes: [{ lift: 'Back Squat', weight: 320, unit: 'lbs' }] } })]);
    // Held under non-cycle, in the workout's own macrocycle.
    expect(writes('PATCH')[0]).toMatchObject({ path: `/programs/${NON_CYCLE_PROGRAM}/lift-records/r1`, macrocycleId: MC });
  });

  it('No holds the sets and writes no max', async () => {
    heavyWorkout();
    await open('/non-cycle/7');
    const sheet = await finish();
    fireEvent.press(within(sheet).getByRole('button', { name: 'Back Squat: no, keep 300 lbs' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    expect(holds()).toEqual([['r1', true], ['r2', true]]);
    expect(maxWrites()).toEqual([]);
  });

  it('Not now leaves the sets unheld and goes to History', async () => {
    heavyWorkout();
    await open('/non-cycle/7');
    const sheet = await finish();
    fireEvent.press(within(sheet).getByRole('button', { name: 'Not now' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    expect(writes('PATCH')).toEqual([]);
  });

  it('releases the holds an answer made when another hold fails, and keeps the row to try again', async () => {
    heavyWorkout();
    holdFails = 'r2';
    await open('/non-cycle/7');
    const sheet = await finish();
    fireEvent.press(within(sheet).getByRole('button', { name: 'Back Squat: yes, set 320 lbs' }));
    expect(await within(sheet).findByText('Couldn’t save your answer for Back Squat. Try again, or choose Not now.')).toBeTruthy();
    expect(holds()).toEqual([['r1', true], ['r2', true], ['r1', false]]);
    expect(maxWrites()).toEqual([]);

    holdFails = null;
    fireEvent.press(within(sheet).getByRole('button', { name: 'Back Squat: yes, set 320 lbs' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    expect(maxWrites()).toHaveLength(1);
  });

  it('keeps the answer when a failed max write reads back as written', async () => {
    heavyWorkout();
    maxWrite = 'landed-500';
    await open('/non-cycle/7');
    const sheet = await finish();
    fireEvent.press(within(sheet).getByRole('button', { name: 'Back Squat: yes, set 320 lbs' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    expect(holds()).toEqual([['r1', true], ['r2', true]]);
  });

  it('releases the holds when a failed max write reads back the old max', async () => {
    heavyWorkout();
    maxWrite = 'fail';
    await open('/non-cycle/7');
    const sheet = await finish();
    fireEvent.press(within(sheet).getByRole('button', { name: 'Back Squat: yes, set 320 lbs' }));
    expect(await within(sheet).findByText(/Couldn’t save your answer for Back Squat/)).toBeTruthy();
    expect(holds()).toEqual([['r1', true], ['r2', true], ['r1', false], ['r2', false]]);
    expect(screen.getByRole('button', { name: 'Back Squat: yes, set 320 lbs' })).toBeTruthy();
  });

  it('reads no max back after a refused write, and releases the holds', async () => {
    heavyWorkout();
    maxWrite = 'refused';
    await open('/non-cycle/7');
    const sheet = await finish();
    const reads = () =>
      jest
        .mocked(global.fetch)
        .mock.calls.filter(([url, init]) => String(url).endsWith('/training-maxes') && (init?.method ?? 'GET') === 'GET').length;
    const before = reads();
    fireEvent.press(within(sheet).getByRole('button', { name: 'Back Squat: yes, set 320 lbs' }));
    expect(await within(sheet).findByText(/Couldn’t save your answer for Back Squat/)).toBeTruthy();
    expect(reads()).toBe(before);
    expect(holds()).toEqual([['r1', true], ['r2', true], ['r1', false], ['r2', false]]);
  });

  it('doesn’t ask again about sets answered, when Finish is pressed again after Back', async () => {
    heavyWorkout();
    await open('/non-cycle/7');
    const sheet = await finish();
    fireEvent.press(within(sheet).getByRole('button', { name: 'Back Squat: no, keep 300 lbs' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    act(() => router.back());
    fireEvent.press(await screen.findByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    expect(screen.queryByTestId('max-reset-sheet') === null).toBe(true);
    expect(holds()).toEqual([['r1', true], ['r2', true]]);
  });

  it('holds other writes while Finish reads the maxes', async () => {
    heavyWorkout();
    await open('/non-cycle/7');
    fireEvent.press(await screen.findByRole('button', { name: 'Finish workout' }));
    expect(screen.getByRole('button', { name: 'Delete workout' })).toBeDisabled();
    await screen.findByTestId('max-reset-sheet');
  });

  it('waits for a set being saved, and reads it too', async () => {
    let release = () => undefined as void;
    postGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await open('/non-cycle/7');
    await chooseLift('Back Squat', 'Lift: Yoke Walk. Change the lift');
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '315');
    fireEvent.changeText(screen.getByLabelText('Reps'), '5');
    fireEvent.press(screen.getByRole('button', { name: 'Save set' }));
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    act(() => release());
    const sheet = await screen.findByTestId('max-reset-sheet');
    fireEvent.press(within(sheet).getByRole('button', { name: 'Back Squat: no, keep 300 lbs' }));
    expect(await screen.findByText('History list')).toBeTruthy();
    // The new set (r10) is the one past the max, so the sheet shows only if Finish waited for it;
    // the lift's earlier set is held with it.
    expect(holds()).toEqual([['r1', true], ['r10', true]]);
  });

  it('stops when the set it waited for didn’t save', async () => {
    await open('/non-cycle/7');
    await chooseLift('Back Squat', 'Lift: Yoke Walk. Change the lift');
    fireEvent.changeText(screen.getByLabelText('Weight (lbs)'), '315');
    fireEvent.changeText(screen.getByLabelText('Reps'), '5');
    let release = () => undefined as void;
    postGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fireEvent.press(screen.getByRole('button', { name: 'Save set' }));
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    // The POST, let go, finds no connection.
    writeAnswer = 'offline';
    act(() => release());
    expect(await screen.findByText('A set didn’t save, so Finish workout stopped. Save it again, then finish.')).toBeTruthy();
    expect(screen.queryByText('History list')).toBeNull();
    expect(jest.mocked(global.fetch).mock.calls.some(([url]) => String(url).includes('/training-maxes'))).toBe(false);
  });

  it('no longer lists these as web-only', async () => {
    await open('/non-cycle/7');
    expect(await screen.findByText('On the web for now: complexes, supersets and drop sets.')).toBeTruthy();
  });
});

const DASHBOARD: MacrocycleDashboardResponse = {
  program: PROGRAM,
  macrocycleNum: 3,
  macrocycleStartDate: '2026-12-07',
  weeks: [],
  currentWeekType: 'training',
  dateOverrides: {},
  loggedDates: {},
  skippedWorkoutNums: [],
  completedWorkoutNums: [1],
  liftOverrides: {},
  loggedSetCounts: [],
};

// spec: requirement-312
describe('Add to your macrocycle on the phone (#3265)', () => {
  it('offers the workouts with nothing logged, suggests the one before its day, and moves it after a confirmation', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    dashboard = DASHBOARD;
    await open('/non-cycle/7');
    const section = await screen.findByTestId('attach-to-macrocycle');
    // Workout 1 is logged; 5-3-1's workouts run every other day from 2026-12-07, so 2026-12-20's
    // own day has none and the last one before it is offered.
    const choice = within(section).getByRole('button', { name: /^Workout: Workout \d+ · Week \d · planned 2026-12-1\d$/ });
    expect(String(choice.props.accessibilityLabel)).not.toMatch(/Workout 1 ·/);
    fireEvent.press(within(section).getByRole('button', { name: 'Move to this workout' }));
    const [title, message] = jest.mocked(Alert.alert).mock.calls.at(-1) ?? [];
    expect(title).toMatch(/^Move into workout \d+\?$/);
    expect(message).toMatch(/^This non-cycle workout’s 2 sets move into workout \d+ of your macrocycle\./);
    expect(writes('POST')).toEqual([]);
    confirmAlert();
    expect(await screen.findByText('Workout tab')).toBeTruthy();
    const target = Number(String(title).match(/\d+/)?.[0]);
    expect(writes('POST')).toEqual([
      {
        path: `/programs/${PROGRAM}/macrocycles/3/workouts/${target}/attach`,
        body: { sourceMacrocycleId: MC, sourceWorkoutNum: 7 },
        key: null,
        macrocycleId: 'mc-3',
      },
    ]);
  });

  it('says so when the macrocycle starts after this workout', async () => {
    dashboard = { ...DASHBOARD, macrocycleStartDate: '2026-12-21' };
    await open('/non-cycle/7');
    expect(
      await screen.findByText('Your current macrocycle starts on 2026-12-21, after this workout, so it can’t be added to it.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Move to this workout' })).toBeNull();
  });

  it('offers nothing with no current macrocycle', async () => {
    await open('/non-cycle/7');
    await screen.findByRole('button', { name: 'Finish workout' });
    // The offer was read, and the 404 is what hid it.
    await waitFor(() =>
      expect(jest.mocked(global.fetch).mock.calls.some(([url]) => String(url).endsWith('/macrocycles/current'))).toBe(true),
    );
    expect(screen.queryByText('Add to your macrocycle')).toBeNull();
  });
});
