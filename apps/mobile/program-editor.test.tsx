import type { CustomProgramResponse, CustomProgramSummaryResponse, UserSettingsResponse } from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, type AlertButton } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import ProgramEditorScreen from './app/(authed)/program-editor';
import ProgramsScreen from './app/(authed)/programs';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const row = (offset: number, lift: string, week: 1 | 2 | 3, sets = 3) => ({
  lift,
  offset,
  week,
  order: 1,
  sets,
  reps: 5,
  amrap: false,
  increment: 5,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0.1,
  activation: '',
  // Not edited on the phone: carried through a save unchanged.
  progression: 'amrap_gated',
  warmUpBasis: 'top_set',
});

const MINE: CustomProgramResponse = {
  id: 'custom-1',
  name: 'My Squat Plan',
  description: 'Twice a week',
  baseTemplate: null,
  lengthWeeks: null,
  specs: [1, 2, 3].map((w) => row(0, 'Squat', w as 1 | 2 | 3)),
} as unknown as CustomProgramResponse;

/** Two days, a superset with its timing on day 1 and a last-set plan on day 2: settings the phone keeps. */
const ADVANCED = {
  id: 'custom-3',
  name: 'Two Day Plan',
  description: '',
  baseTemplate: null,
  lengthWeeks: null,
  specs: [1, 2, 3].flatMap((w) => [
    { ...row(0, 'Back Squat', w as 1 | 2 | 3), group: 'A', groupTiming: { kind: 'cap', seconds: 600 } },
    { ...row(0, 'Front Squat', w as 1 | 2 | 3), order: 2, group: 'A', groupTiming: { kind: 'cap', seconds: 600 } },
    {
      ...row(2, 'Bench Press', w as 1 | 2 | 3, w === 2 ? 4 : 3),
      lastSet: { style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'first' },
    },
  ]),
} as unknown as CustomProgramResponse;

/** The lifter's proposed additions, and how many of the next PATCHes to them fail. */
let proposed: { id: string; lift: string; liftName: string; programId: string | null; day: number | null }[];
let failPatches: number;

let programs: CustomProgramSummaryResponse[];
let activeProgram: string | null;
/** The writes sent: method, path and body. */
let writes: { method: string; path: string; body: unknown }[];

beforeEach(() => {
  resetClerk();
  programs = [{ id: 'custom-1', name: 'My Squat Plan', description: 'Twice a week' } as CustomProgramSummaryResponse];
  activeProgram = 'custom-1';
  writes = [];
  proposed = [];
  failPatches = 0;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const path = new URL(url).pathname.replace(/^\/v1/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') writes.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (path.endsWith('/users/me/settings'))
      return json({ activeProgram, workoutSchedule: null, unit: 'lbs', defaultWeightIncrement: 5 } as unknown as UserSettingsResponse);
    if (path.endsWith('/body-weight/latest')) return new Response(null, { status: 204 });
    if (path.endsWith('/lifts/custom')) return json([{ id: 'cl-1', name: 'Sled Push', archivedAt: null }]);
    if (path.endsWith('/lifts/complexes')) return json([{ id: 'cx-1', name: 'Bear Complex' }]);
    if (path.endsWith('/proposed-additions') && method === 'GET') return json(proposed);
    const entry = /\/proposed-additions\/([^/]+)$/.exec(path)?.[1];
    if (entry && method === 'PATCH') {
      if (failPatches > 0) {
        failPatches--;
        return json({ code: 'internal', message: 'down' }, 500);
      }
      return json({ ...proposed.find((e) => e.id === entry), ...JSON.parse(String(init?.body)) });
    }
    if (path.endsWith('/programs/custom') && method === 'GET') return json(programs);
    if (path.endsWith('/programs/custom') && method === 'POST') {
      const body = JSON.parse(String(init?.body)) as { name: string };
      programs = [...programs, { id: 'custom-2', name: body.name } as CustomProgramSummaryResponse];
      return json({ ...MINE, ...body, id: 'custom-2' }, 201);
    }
    if (path.endsWith('/programs/custom/custom-3') && method === 'GET') return json(ADVANCED);
    if (path.endsWith('/programs/custom/custom-3') && method === 'PUT') return json({ ...ADVANCED, ...JSON.parse(String(init?.body)) });
    if (path.endsWith('/macrocycles/current/redate') && method === 'POST') return json({});
    if (path.endsWith('/programs/custom/custom-1') && method === 'GET') return json(MINE);
    if (path.endsWith('/programs/custom/custom-1') && method !== 'DELETE') return json({ ...MINE, ...JSON.parse(String(init?.body)) });
    if (path.endsWith('/programs/custom/custom-1') && method === 'DELETE') {
      programs = [];
      return new Response(null, { status: 204 });
    }
    const switching = /\/programs\/([^/]+)\/switch$/.exec(path)?.[1];
    if (method === 'POST' && switching) {
      activeProgram = switching;
      return json({ activeProgram: switching, macrocycleNum: 1 }, 201);
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  // Where Save and switch goes; the workout screen itself is tested elsewhere.
  '(authed)/(tabs)/workout': () => null,
  '(authed)/programs': ProgramsScreen,
  '(authed)/program-editor': ProgramEditorScreen,
};

/** Presses the confirm alert's button called `text`. */
function answer(text: string) {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] as AlertButton[];
  act(() => buttons.find((b) => b.text === text)?.onPress?.());
}

const saves = () => writes.filter((w) => w.path.startsWith('/programs/custom'));

// spec: requirement-310
describe('My Programs (#3251)', () => {
  it('lists the lifter’s programs, marks the active one, and deletes one after a confirm', async () => {
    renderRouter(ROUTES, { initialUrl: '/programs' });
    fireEvent.press(await screen.findByRole('tab', { name: 'My Programs' }));
    const card = await screen.findByTestId('my-program-custom-1');
    expect(within(card).getByText('My Squat Plan')).toBeTruthy();
    await waitFor(() => expect(within(card).getByText('Active')).toBeTruthy());
    fireEvent.press(within(card).getByRole('button', { name: 'Delete My Squat Plan' }));
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe('Delete My Squat Plan?');
    answer('Cancel');
    expect(saves()).toEqual([]);
    fireEvent.press(within(card).getByRole('button', { name: 'Delete My Squat Plan' }));
    answer('Delete');
    await waitFor(() => expect(screen.queryByTestId('my-program-custom-1')).toBeNull());
    expect(saves()).toEqual([{ method: 'DELETE', path: '/programs/custom/custom-1', body: undefined }]);
    expect(screen.getByText(/No programs of your own yet/)).toBeTruthy();
  });

  it('lists every program with its own Edit and Delete, and marks only the active one', async () => {
    programs = [...programs, { id: 'custom-9', name: 'Upper Lower', description: 'Four days' } as CustomProgramSummaryResponse];
    renderRouter(ROUTES, { initialUrl: '/programs' });
    fireEvent.press(await screen.findByRole('tab', { name: 'My Programs' }));
    const mine = await screen.findByTestId('my-program-custom-1');
    const other = screen.getByTestId('my-program-custom-9');
    expect(within(other).getByText('Upper Lower')).toBeTruthy();
    expect(within(other).getByText('Four days')).toBeTruthy();
    await waitFor(() => expect(within(mine).getByText('Active')).toBeTruthy());
    expect(within(other).queryByText('Active')).toBeNull();
    for (const name of ['My Squat Plan', 'Upper Lower']) {
      expect(screen.getByRole('button', { name: `Edit ${name}` })).toBeTruthy();
      expect(screen.getByRole('button', { name: `Delete ${name}` })).toBeTruthy();
    }
  });

  it('opens the editor on a program, and a save goes back to the list', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/programs' });
    fireEvent.press(await screen.findByRole('tab', { name: 'My Programs' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Edit My Squat Plan' }));
    expect(await screen.findByDisplayValue('My Squat Plan')).toBeTruthy();
    expect(router.getPathname()).toBe('/program-editor');
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(router.getPathname()).toBe('/programs'));
  });
});

// spec: requirement-310
describe('the program editor (#3251)', () => {
  it('edits a week’s sets and saves the program, keeping fields it doesn’t edit', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.press(screen.getByRole('tab', { name: 'Week 2' }));
    fireEvent.changeText(within(screen.getByTestId('day-1-lift-1')).getByLabelText(/^Sets, /), '4');
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    const [put] = saves();
    expect(put?.path).toBe('/programs/custom/custom-1');
    const specs = (put?.body as { specs: { week: number; sets: number; progression?: string }[] }).specs;
    expect(specs.map((s) => [s.week, s.sets])).toEqual([
      [1, 3],
      [2, 4],
      [3, 3],
    ]);
    expect(specs.every((s) => s.progression === 'amrap_gated')).toBe(true);
    expect(put?.body).toMatchObject({ name: 'My Squat Plan', description: 'Twice a week', lengthWeeks: null });
  });

  it('opens a saved program with its days, lifts and weeks, and keeps its groups and last-set plans', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    expect(within(screen.getByTestId('day-1')).getByText('1. Back Squat')).toBeTruthy();
    expect(within(screen.getByTestId('day-1')).getByText('2. Front Squat')).toBeTruthy();
    expect(within(screen.getByTestId('day-2')).getByText('1. Bench Press')).toBeTruthy();
    expect(screen.getByText(/change them in the web editor/)).toBeTruthy();
    fireEvent.press(screen.getByRole('tab', { name: 'Week 2' }));
    expect(within(screen.getByTestId('day-2-lift-1')).getByLabelText(/^Sets, /).props.value).toBe('4');
    fireEvent.changeText(within(screen.getByTestId('day-1-lift-1')).getByLabelText(/^Reps, /), '8');
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    type Sent = { lift: string; week: number; reps: number; group?: string; groupTiming?: unknown; lastSet?: unknown };
    const specs = (saves()[0]?.body as { specs: Sent[] }).specs;
    expect(specs.find((s) => s.lift === 'Back Squat' && s.week === 2)?.reps).toBe(8);
    expect(specs.find((s) => s.lift === 'Back Squat' && s.week === 1)?.reps).toBe(5);
    for (const lift of ['Back Squat', 'Front Squat']) {
      expect(specs.filter((s) => s.lift === lift).every((s) => s.group === 'A')).toBe(true);
      expect(specs.filter((s) => s.lift === lift).every((s) => JSON.stringify(s.groupTiming) === '{"kind":"cap","seconds":600}')).toBe(true);
    }
    expect(specs.filter((s) => s.lift === 'Bench Press').map((s) => s.lastSet)).toEqual(
      [1, 2, 3].map(() => ({ style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'first' })),
    );
    // The same two workouts a week, so nothing is re-dated.
    expect(writes.some((w) => w.path.endsWith('/redate'))).toBe(false);
  });

  it('re-dates the current macrocycle when an edit changes the workout count, as the web does', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Add day' }));
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 2' }));
    fireEvent.changeText(await screen.findByLabelText(/Search/), 'bench');
    fireEvent.press(await screen.findByText('Bench Press'));
    fireEvent.press(await screen.findByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(writes.some((w) => w.path === '/programs/custom-1/macrocycles/current/redate')).toBe(true));
  });

  it('does not re-date when Save and switch changes the workout count, as the web does', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Add day' }));
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 2' }));
    fireEvent.changeText(await screen.findByLabelText(/Search/), 'bench');
    fireEvent.press(await screen.findByText('Bench Press'));
    fireEvent.press(await screen.findByRole('button', { name: 'Save and switch to it' }));
    await waitFor(() => expect(writes.some((w) => w.path === '/programs/custom-1/switch')).toBe(true));
    expect(writes.some((w) => w.path.endsWith('/redate'))).toBe(false);
  });

  it('moves the lifter’s proposed additions with their day, and drops the day of a removed one', async () => {
    proposed = [
      { id: 'pa-1', lift: 'Row', liftName: 'Row', programId: 'custom-3', day: 3 },
      { id: 'pa-2', lift: 'Curl', liftName: 'Curl', programId: 'custom-3', day: 1 },
      { id: 'pa-3', lift: 'Dip', liftName: 'Dip', programId: 'other', day: 1 },
    ];
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Remove Day 1' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(writes.filter((w) => w.method === 'PATCH')).toHaveLength(1));
    // Day 3 (offset 2) stays at offset 2, so only Day 1's entry changes: it loses its day.
    expect(writes.filter((w) => w.method === 'PATCH')).toEqual([
      { method: 'PATCH', path: '/proposed-additions/pa-2', body: { day: null } },
    ]);
  });

  it('offers a retry when a proposed addition’s day couldn’t be updated', async () => {
    proposed = [{ id: 'pa-2', lift: 'Curl', liftName: 'Curl', programId: 'custom-3', day: 1 }];
    failPatches = 1;
    const router = renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Remove Day 1' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    expect(await screen.findByText(/^The program is saved\./)).toBeTruthy();
    expect(router.getPathname()).toBe('/program-editor');
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(writes.filter((w) => w.method === 'PATCH')).toHaveLength(2));
    // The retry resends the fix only, not the program.
    expect(writes.filter((w) => w.method === 'PUT')).toHaveLength(1);
    // Then the editor closes, as a save with nothing left over does.
    await waitFor(() => expect(router.getPathname()).not.toBe('/program-editor'));
  });

  it('adds the lifter’s own lift by its id, and a complex', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=new' });
    fireEvent.changeText(await screen.findByLabelText('Program name'), 'Mine');
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 1' }));
    fireEvent.changeText(await screen.findByLabelText(/Search/), 'sled');
    fireEvent.press(await screen.findByText('Sled Push'));
    expect(await screen.findByText('1. Sled Push')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 1' }));
    fireEvent.changeText(await screen.findByLabelText(/Search/), 'bear');
    fireEvent.press(await screen.findByText('Bear Complex'));
    expect(await screen.findByText('2. Bear Complex')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    const lifts = new Set((saves()[0]?.body as { specs: { lift: string }[] }).specs.map((s) => s.lift));
    expect(lifts.has('cl-1')).toBe(true);
    expect([...lifts].some((l) => l.includes('cx-1'))).toBe(true);
  });

  it('sends one create when Save is pressed twice before the screen updates', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=new' });
    fireEvent.changeText(await screen.findByLabelText('Program name'), 'Fresh');
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 1' }));
    fireEvent.changeText(await screen.findByLabelText(/Search/), 'bench');
    fireEvent.press(await screen.findByText('Bench Press'));
    const save = await screen.findByRole('button', { name: 'Save program' });
    act(() => {
      fireEvent.press(save);
      fireEvent.press(save);
    });
    await waitFor(() => expect(saves()).toHaveLength(1));
    await act(async () => {});
    expect(saves().filter((w) => w.method === 'POST')).toHaveLength(1);
  });

  it('points a group left with one lift to the web editor', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Remove Front Squat from Day 1' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    expect(await screen.findByText(/has only one lift\..*Groups are changed in the web editor\./)).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Open the web editor' })).toHaveLength(2);
    expect(saves()).toEqual([]);
  });

  it('asks before leaving with unsaved changes, and leaves without asking when nothing changed', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/programs' });
    fireEvent.press(await screen.findByRole('tab', { name: 'My Programs' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Edit My Squat Plan' }));
    await screen.findByDisplayValue('My Squat Plan');
    jest.mocked(Alert.alert).mockClear();
    fireEvent.changeText(within(screen.getByTestId('day-1-lift-1')).getByLabelText(/^Sets, /), '4');
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe('Leave without saving?');
    answer('Keep editing');
    expect(router.getPathname()).toBe('/program-editor');
    expect(within(screen.getByTestId('day-1-lift-1')).getByLabelText(/^Sets, /).props.value).toBe('4');
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    answer('Leave');
    await waitFor(() => expect(router.getPathname()).toBe('/programs'));
    expect(saves()).toEqual([]);

    // Opened again and left untouched, it closes with no question.
    jest.mocked(Alert.alert).mockClear();
    fireEvent.press(await screen.findByRole('button', { name: 'Edit My Squat Plan' }));
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(router.getPathname()).toBe('/programs'));
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('leaves without asking once the changes are saved', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/programs' });
    fireEvent.press(await screen.findByRole('tab', { name: 'My Programs' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Edit My Squat Plan' }));
    await screen.findByDisplayValue('My Squat Plan');
    jest.mocked(Alert.alert).mockClear();
    fireEvent.changeText(within(screen.getByTestId('day-1-lift-1')).getByLabelText(/^Sets, /), '4');
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(router.getPathname()).toBe('/programs'));
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('names each box and switch with its lift, day and week, and makes the switch’s row the control', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.press(screen.getByRole('tab', { name: 'Week 2' }));
    const lift = screen.getByTestId('day-1-lift-1');
    for (const field of ['Sets', 'Reps', 'Increment', 'Load %', 'Back-off %']) {
      expect(within(lift).getByLabelText(`${field}, Back Squat, Day 1, Week 2`)).toBeTruthy();
    }
    const amrap = within(lift).getByRole('switch', {
      name: 'AMRAP: as many reps as possible on the last set, Back Squat, Day 1, Week 2',
    });
    expect(amrap.props.accessibilityState).toEqual({ checked: false });
    fireEvent.press(amrap);
    expect(
      within(lift).getByRole('switch', { name: /^AMRAP: .*, Week 2$/ }).props.accessibilityState,
    ).toEqual({ checked: true });
    expect(within(lift).getByRole('switch', { name: /^Holds max: .*, Back Squat, Day 1, Week 2$/ })).toBeTruthy();
  });

  it('opens the lift picker over the days, which stay as they were', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 1' }));
    expect(await screen.findByRole('header', { name: 'Add a lift to Day 1' })).toBeTruthy();
    // The days are still there under the picker, so closing it doesn't move them.
    expect(screen.getByTestId('day-1-lift-1')).toBeTruthy();
    fireEvent.press(within(screen.getByTestId('lift-picker-sheet')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('header', { name: 'Add a lift to Day 1' })).toBeNull());
  });

  it('refuses a back-off past its bound before sending anything', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    const lift = screen.getByTestId('day-1-lift-1');
    fireEvent.changeText(within(lift).getByLabelText(/^Sets, /), '7');
    fireEvent.changeText(within(lift).getByLabelText(/^Back-off %, /), '20');
    expect(await within(lift).findByText('At most 16.6666% with 7 sets')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await act(async () => {});
    expect(saves()).toEqual([]);
  });

  it('refuses a save with the web’s messages', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=new' });
    fireEvent.press(await screen.findByRole('button', { name: 'Save program' }));
    expect(await screen.findByText('Name is required.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Program name'), 'Fresh');
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    expect(await screen.findByText('Add at least one lift to a workout day.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Macrocycle length in weeks (optional)'), '60');
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    expect(await screen.findByText(/whole number/)).toBeTruthy();
    expect(saves()).toEqual([]);
  });

  it('builds a new program: adds a day and a lift, then saves and switches to it', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/program-editor?mode=new' });
    fireEvent.changeText(await screen.findByLabelText('Program name'), 'Fresh');
    fireEvent.press(screen.getByRole('button', { name: 'Add day' }));
    expect(screen.getByTestId('day-2')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Remove Day 2' }));
    expect(screen.queryByTestId('day-2')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 1' }));
    fireEvent.changeText(await screen.findByLabelText(/Search/), 'bench');
    fireEvent.press(await screen.findByText('Bench Press'));
    expect(await screen.findByText('1. Bench Press')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save and switch to it' }));
    await waitFor(() => expect(writes.some((w) => w.path === '/programs/custom-2/switch')).toBe(true));
    const post = saves()[0];
    expect(post?.method).toBe('POST');
    expect(post?.body).toMatchObject({ name: 'Fresh' });
    expect((post?.body as { specs: unknown[] }).specs).toHaveLength(3);
    await waitFor(() => expect(router.getPathname()).toBe('/workout'));
  });

  it('starts a copy of a built-in program from its weeks, named as a copy', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=clone&template=rpt' });
    expect(await screen.findByDisplayValue(/\(copy\)$/)).toBeTruthy();
    expect(screen.getByTestId('day-1-lift-1')).toBeTruthy();
  });
});
