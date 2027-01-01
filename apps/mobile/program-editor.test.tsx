import { PROPOSED_ADDITION_LIMITS } from '@lifting-logbook/types/values';
import type { CustomProgramResponse, CustomProgramSummaryResponse, UserSettingsResponse } from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router as appRouter } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Platform, type AlertButton } from 'react-native';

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
let proposed: {
  id: string;
  lift: string;
  liftName: string;
  programId: string | null;
  day: number | null;
  note?: string | null;
  createdAt?: string;
}[];
let failPatches: number;
/** Holds the next read of the list until it settles; the read answers with the list as it was asked. */
let listHeld: Promise<void> | null;
/** Requests, as "METHOD /path", whose next call fails with a 500. */
let failNext: Set<string>;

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
  listHeld = null;
  failNext = new Set();
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const path = new URL(url).pathname.replace(/^\/v1/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') writes.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (failNext.delete(`${method} ${path}`)) return json({ code: 'internal', message: 'down' }, 500);
    if (path.endsWith('/users/me/settings'))
      return json({ activeProgram, workoutSchedule: null, unit: 'lbs', defaultWeightIncrement: 5 } as unknown as UserSettingsResponse);
    if (path.endsWith('/body-weight/latest')) return new Response(null, { status: 204 });
    if (path.endsWith('/lifts/custom')) return json([{ id: 'cl-1', name: 'Sled Push', archivedAt: null }]);
    if (path.endsWith('/lifts/complexes')) return json([{ id: 'cx-1', name: 'Bear Complex' }]);
    if (path.endsWith('/proposed-additions') && method === 'GET') {
      const asked = proposed.map((e) => ({ ...e }));
      const held = listHeld;
      listHeld = null;
      if (held) await held;
      return json(asked);
    }
    if (path.endsWith('/proposed-additions') && method === 'POST') {
      const body = JSON.parse(String(init?.body)) as { lift: string };
      return json({ id: 'pa-new', liftName: body.lift, note: null, createdAt: '2026-12-29T00:00:00.000Z', ...body }, 201);
    }
    const entry = /\/proposed-additions\/([^/]+)$/.exec(path)?.[1];
    if (entry && method === 'DELETE') return new Response(null, { status: 204 });
    if (entry && method === 'PATCH') {
      if (failPatches > 0) {
        failPatches--;
        return json({ code: 'internal', message: 'down' }, 500);
      }
      proposed = proposed.map((e) => (e.id === entry ? { ...e, ...JSON.parse(String(init?.body)) } : e));
      return json(proposed.find((e) => e.id === entry));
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
/** How many times the list of proposed additions has been read. */
const listReads = () =>
  (global.fetch as jest.Mock).mock.calls.filter(
    ([url, init]: [unknown, RequestInit | undefined]) => String(url).endsWith('/proposed-additions') && (init?.method ?? 'GET') === 'GET',
  ).length;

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
    // A boolean, not `toBeNull()`: each failed check of the latter prints the card it found, which
    // took 1.9 s here locally and ran this test past its 15 s limit on a loaded CI runner (#3433).
    await waitFor(() => expect(screen.queryByTestId('my-program-custom-1') === null).toBe(true));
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

  // Android holds Back with a listener and iOS with usePreventRemove (#3459), so the leave tests run on both.
  it.each(['ios', 'android'] as const)('asks before leaving with unsaved changes, and leaves without asking when nothing changed, on %s', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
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

  it.each(['ios', 'android'] as const)('leaves without asking once the changes are saved, on %s', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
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
    await waitFor(() => expect(screen.queryByRole('header', { name: 'Add a lift to Day 1' }) === null).toBe(true));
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

  it('saves again after a failed switch without moving a proposed addition on the new day', async () => {
    proposed = [{ id: 'pa-3', lift: 'Row', liftName: 'Row', programId: 'custom-3', day: 3 }];
    failNext.add('POST /programs/custom-3/switch');
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Add day' }));
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 3' }));
    fireEvent.changeText(await screen.findByLabelText(/Search/), 'bench');
    fireEvent.press(await screen.findByText('Bench Press'));
    fireEvent.press(screen.getByRole('button', { name: 'Save and switch to it' }));
    expect(await screen.findByText(/is saved\./)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(saves().filter((w) => w.method === 'PUT')).toHaveLength(2));
    await act(async () => {});
    // Day 3 was stored at offset 2 both times, so the entry naming it keeps its day.
    expect(writes.filter((w) => w.method === 'PATCH')).toEqual([]);
  });

  it.each(['ios', 'android'] as const)('holds Save while a proposed addition’s day is unsent, and goes on without it when asked, on %s', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    proposed = [{ id: 'pa-2', lift: 'Curl', liftName: 'Curl', programId: 'custom-3', day: 1 }];
    failPatches = 1;
    const router = renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Remove Day 1' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    expect(await screen.findByText(/^The program is saved\./)).toBeTruthy();
    // As on web, only the list's own choices are offered until it's settled.
    expect(screen.queryByRole('button', { name: 'Save program' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save and switch to it' })).toBeNull();
    expect(screen.getByText(/Going on without trying again/)).toBeTruthy();

    // Leaving another way asks first.
    jest.mocked(Alert.alert).mockClear();
    act(() => appRouter.back());
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe('Leave without updating the list?');
    answer('Keep editing');
    expect(router.getPathname()).toBe('/program-editor');

    fireEvent.press(screen.getByRole('button', { name: 'Go on without' }));
    await waitFor(() => expect(router.getPathname()).not.toBe('/program-editor'));
    expect(writes.filter((w) => w.method === 'PATCH')).toHaveLength(1);
    expect(saves().filter((w) => w.method === 'PUT')).toHaveLength(1);
  });

  it('leaves without asking when a switch or a load % is turned back to how it was', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/programs' });
    fireEvent.press(await screen.findByRole('tab', { name: 'My Programs' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Edit My Squat Plan' }));
    await screen.findByDisplayValue('My Squat Plan');
    const lift = screen.getByTestId('day-1-lift-1');
    const holds = () => within(lift).getByRole('switch', { name: /^Holds max: / });
    fireEvent.press(holds());
    fireEvent.press(holds());
    fireEvent.changeText(within(lift).getByLabelText(/^Load %, /), '80');
    fireEvent.changeText(within(lift).getByLabelText(/^Load %, /), '');
    jest.mocked(Alert.alert).mockClear();
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(router.getPathname()).toBe('/programs'));
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('marks a number out of range and saves nothing until it’s fixed', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    const lift = screen.getByTestId('day-1-lift-1');
    fireEvent.changeText(within(lift).getByLabelText(/^Sets, /), '25');
    expect(within(lift).getByText('From 1 to 20.')).toBeTruthy();
    fireEvent.changeText(within(lift).getByLabelText(/^Load %, /), '0');
    expect(within(lift).getByText('From 1 to 100.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    expect(await screen.findByText(/A number is out of range/)).toBeTruthy();
    await act(async () => {});
    expect(saves()).toEqual([]);

    fireEvent.changeText(within(lift).getByLabelText(/^Sets, /), '4');
    fireEvent.changeText(within(lift).getByLabelText(/^Load %, /), '90');
    expect(within(lift).queryByText('From 1 to 20.')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    const week1 = (saves()[0]?.body as { specs: { week: number; sets: number; loadPct?: number }[] }).specs.find(
      (s) => s.week === 1,
    );
    expect(week1).toMatchObject({ sets: 4, loadPct: 0.9 });
  });

  it('saves every number and switch of a week as the web stores it', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.press(screen.getByRole('tab', { name: 'Week 2' }));
    const lift = screen.getByTestId('day-1-lift-1');
    fireEvent.changeText(within(lift).getByLabelText(/^Reps, /), '8');
    fireEvent.changeText(within(lift).getByLabelText(/^Increment, /), '2.5');
    fireEvent.changeText(within(lift).getByLabelText(/^Load %, /), '85');
    fireEvent.changeText(within(lift).getByLabelText(/^Back-off %, /), '5');
    fireEvent.press(within(lift).getByRole('switch', { name: /^AMRAP: / }));
    fireEvent.press(within(lift).getByRole('switch', { name: /^Holds max: / }));
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    const specs = (saves()[0]?.body as { specs: Record<string, unknown>[] }).specs;
    expect(specs.find((s) => s.week === 2)).toMatchObject({
      reps: 8,
      increment: 2.5,
      loadPct: 0.85,
      wtDecrementPct: 0.05,
      amrap: true,
      holdsMax: true,
    });
    // The other weeks are left as they were.
    expect(specs.find((s) => s.week === 1)).toMatchObject({ amrap: false });
    expect(specs.find((s) => s.week === 1)?.holdsMax ?? false).toBe(false);
  });

  it('starts a new program with one empty day, and stops adding days at seven', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=new' });
    await screen.findByLabelText('Program name');
    expect(screen.getByTestId('day-1')).toBeTruthy();
    expect(screen.queryByTestId('day-2')).toBeNull();
    expect(within(screen.getByTestId('day-1')).getByText('No lifts yet.')).toBeTruthy();
    for (let i = 0; i < 6; i++) fireEvent.press(screen.getByRole('button', { name: 'Add day' }));
    expect(screen.getByTestId('day-7')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add day' })).toBeDisabled();
  });

  it('names a copy after its program, notes the weeks it leaves out, and saves it as a copy', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=clone&template=531-bbb' });
    expect(await screen.findByDisplayValue('5/3/1 Boring But Big (copy)')).toBeTruthy();
    expect(screen.getByText(/This program plans 4 weeks, but a copy holds 3\./)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toMatchObject({
      method: 'POST',
      body: { name: '5/3/1 Boring But Big (copy)', baseTemplate: '531-bbb' },
    });
  });

  it('keeps the edits and says so when a save fails', async () => {
    failNext.add('PUT /programs/custom/custom-1');
    const router = renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.changeText(within(screen.getByTestId('day-1-lift-1')).getByLabelText(/^Sets, /), '4');
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(router.getPathname()).toBe('/program-editor');
    expect(within(screen.getByTestId('day-1-lift-1')).getByLabelText(/^Sets, /).props.value).toBe('4');
    // Trying again sends the same edit.
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(router.getPathname()).not.toBe('/program-editor'));
    expect(saves()).toHaveLength(2);
  });

  it('keeps the save when the re-date fails', async () => {
    failNext.add('POST /programs/custom-1/macrocycles/current/redate');
    const router = renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Add day' }));
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 2' }));
    fireEvent.changeText(await screen.findByLabelText(/Search/), 'bench');
    fireEvent.press(await screen.findByText('Bench Press'));
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(router.getPathname()).not.toBe('/program-editor'));
    expect(writes.map((w) => `${w.method} ${w.path}`)).toEqual([
      'PUT /programs/custom/custom-1',
      'POST /programs/custom-1/macrocycles/current/redate',
    ]);
  });

  it('offers a retry when the program couldn’t be read', async () => {
    let reads = 0;
    const served = global.fetch;
    global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
      if (String(input).endsWith('/programs/custom/custom-1') && (init?.method ?? 'GET') === 'GET' && reads++ === 0)
        return json({ code: 'internal', message: 'down' }, 500);
      return served(input as RequestInfo, init);
    }) as typeof fetch;
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    expect(await screen.findByText(/Couldn’t load the program/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: /Try again|Retry/ }));
    // The second read shows the loading sign while it runs.
    expect(screen.getByLabelText('Loading the program')).toBeTruthy();
    expect(await screen.findByDisplayValue('My Squat Plan')).toBeTruthy();
  });

  it('closes the lift picker with the system Back, adding nothing', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 1' }));
    await screen.findByRole('header', { name: 'Add a lift to Day 1' });
    act(() => screen.UNSAFE_getByProps({ testID: 'lift-picker-modal' }).props.onRequestClose());
    await waitFor(() => expect(screen.queryByRole('header', { name: 'Add a lift to Day 1' }) === null).toBe(true));
    expect(screen.queryByTestId('day-1-lift-2')).toBeNull();
  });

  it('keeps a switch made on Programs after the editor’s re-read of the settings failed', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/programs' });
    fireEvent.press(await screen.findByRole('tab', { name: 'My Programs' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Edit My Squat Plan' }));
    await screen.findByDisplayValue('My Squat Plan');
    fireEvent.changeText(within(screen.getByTestId('day-1-lift-1')).getByLabelText(/^Sets, /), '4');
    failNext.add('GET /users/me/settings');
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(router.getPathname()).toBe('/programs'));
    await waitFor(() => expect(failNext.size).toBe(0));
    fireEvent.press(screen.getByRole('tab', { name: 'Browse programs' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Choose Leangains (Berkhan)' }));
    answer('Confirm switch');
    const done = await within(screen.getByTestId('program-leangains')).findByTestId('switched');
    // The switch's own re-read of the settings lands without clearing what it just said.
    await act(async () => {});
    await act(async () => {});
    expect(within(done).getByText('You’re now on Leangains (Berkhan)')).toBeTruthy();
    expect(within(screen.getByTestId('program-leangains')).getByTestId('switched')).toBeTruthy();
  });

  it('starts afresh when My Programs opens a different program into the open editor', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/programs' });
    await screen.findByRole('tab', { name: 'My Programs' });
    const open = (params: Record<string, string>) =>
      act(() => appRouter.push({ pathname: '/program-editor', params }, { dangerouslySingular: true }));
    // Edit, then New before the program has loaded: no spinner left waiting.
    open({ mode: 'edit', id: 'custom-1' });
    open({ mode: 'new' });
    expect((await screen.findByLabelText('Program name')).props.value).toBe('');
    // New, then Edit once it shows: the saved program, saved in place.
    open({ mode: 'edit', id: 'custom-1' });
    expect(await screen.findByDisplayValue('My Squat Plan')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(router.getPathname()).not.toBe('/program-editor'));
    expect(saves().map((w) => `${w.method} ${w.path}`)).toEqual(['PUT /programs/custom/custom-1']);
  });

  it('reads a comma as a decimal point', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    const lift = screen.getByTestId('day-1-lift-1');
    fireEvent.changeText(within(lift).getByLabelText(/^Increment, /), '2,5');
    fireEvent.changeText(within(lift).getByLabelText(/^Back-off %, /), '7,5');
    expect(within(lift).queryByText('Zero or more.')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    const week1 = (saves()[0]?.body as { specs: Record<string, unknown>[] }).specs.find((s) => s.week === 1);
    expect(week1).toMatchObject({ increment: 2.5, wtDecrementPct: 0.075 });
  });

  it('holds Save while Go on without finishes a switch', async () => {
    proposed = [{ id: 'pa-2', lift: 'Curl', liftName: 'Curl', programId: 'custom-3', day: 1 }];
    failPatches = 1;
    const router = renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Remove Day 1' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save and switch to it' }));
    expect(await screen.findByText(/^The program is saved\./)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Go on without' }));
    // The switch is under way: nothing can start a second save or leave over it.
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save program' })).toBeNull();
    await waitFor(() => expect(router.getPathname()).toBe('/workout'));
    expect(writes.filter((w) => w.path === '/programs/custom-3/switch')).toHaveLength(1);
  });

  it('opens one editor when Edit is pressed twice before it shows', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/programs' });
    fireEvent.press(await screen.findByRole('tab', { name: 'My Programs' }));
    const edit = await screen.findByRole('button', { name: 'Edit My Squat Plan' });
    fireEvent.press(edit);
    fireEvent.press(edit);
    await screen.findByDisplayValue('My Squat Plan');
    act(() => appRouter.back());
    await waitFor(() => expect(router.getPathname()).toBe('/programs'));
  });

  it('says so when a delete fails, and keeps the program', async () => {
    failNext.add('DELETE /programs/custom/custom-1');
    renderRouter(ROUTES, { initialUrl: '/programs' });
    fireEvent.press(await screen.findByRole('tab', { name: 'My Programs' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Delete My Squat Plan' }));
    answer('Delete');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByTestId('my-program-custom-1')).toBeTruthy();
  });
});

// spec: requirement-311
describe('promoting a proposed addition and moving a lift out (#3327)', () => {
  const ROW = { id: 'pa-1', lift: 'Row', liftName: 'Row', programId: 'custom-3', day: 3, note: null, createdAt: '2026-12-01T00:00:00.000Z' };
  const listWrites = () => writes.filter((w) => w.path.startsWith('/proposed-additions'));
  const savedLifts = () => {
    const put = saves().find((w) => w.method === 'PUT')?.body as { specs: { lift: string; offset: number; week: number }[] };
    return put.specs.filter((s) => s.week === 1).map((s) => `${s.offset} ${s.lift}`);
  };

  it('promotes an entry into its own day, and the save adds the lift and takes it off the list', async () => {
    proposed = [ROW];
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    // Day 3 as stored is the day saved at offset 2: the editor's Day 2.
    expect(await screen.findByText('This program, Day 2')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Promote Row into a day' }));
    expect(await screen.findByRole('header', { name: 'Add Row to which day?' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Day 2 (its day)' }));
    expect(await screen.findByText('Added to Day 2; leaves this list when you save the program.')).toBeTruthy();
    expect(screen.getByTestId('day-2-lift-2')).toBeTruthy();
    expect(listWrites()).toEqual([]);

    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(listWrites()).toHaveLength(1));
    expect(listWrites()[0]).toMatchObject({ method: 'DELETE', path: '/proposed-additions/pa-1' });
    expect(savedLifts()).toEqual(['0 Back Squat', '0 Front Squat', '2 Bench Press', '2 Row']);
  });

  it('moves a lift out of every week, and the save lists it without a day when its day goes', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    expect(await screen.findByText('None yet.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Move Bench Press from Day 2 to proposed additions' }));
    expect(
      await screen.findByText(/Day 2 \(no lifts left, so saving removes this day\): moves to proposed additions/),
    ).toBeTruthy();
    expect(screen.queryByTestId('day-2-lift-1')).toBeNull();
    // Said in the day it left too, and the empty list no longer reads "None yet." beside the move.
    expect(screen.getByRole('button', { name: 'Undo moving Bench Press out of Day 2' })).toBeTruthy();
    expect(screen.queryByText('None yet.')).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(listWrites()).toHaveLength(1));
    expect(listWrites()[0]).toEqual({
      method: 'POST',
      path: '/proposed-additions',
      body: { lift: 'Bench Press', day: null, programId: 'custom-3' },
    });
    expect(savedLifts()).toEqual(['0 Back Squat', '0 Front Squat']);
  });

  it('names the day a moved lift was on when that day is saved', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-1' });
    await screen.findByDisplayValue('My Squat Plan');
    await screen.findByText('None yet.');
    fireEvent.press(screen.getByRole('button', { name: 'Add a lift to Day 1' }));
    fireEvent.changeText(await screen.findByLabelText(/Search/), 'bench');
    fireEvent.press(await screen.findByText('Bench Press'));
    await screen.findByTestId('day-1-lift-2');
    // The first lift, the stored Squat.
    const [moveFirst] = await screen.findAllByRole('button', { name: /^Move .* from Day 1 to proposed additions$/ });
    if (!moveFirst) throw new Error('expected a Move button');
    fireEvent.press(moveFirst);
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(listWrites()).toHaveLength(1));
    expect(listWrites()[0]?.body).toEqual({ lift: 'Squat', day: 1, programId: 'custom-1' });
  });

  it('undoes a promote and a move, leaving the program and the list as they were', async () => {
    proposed = [ROW];
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    fireEvent.press(await screen.findByRole('button', { name: 'Promote Row into a day' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Day 1' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo promoting Row' }));
    expect(screen.queryByTestId('day-1-lift-3')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Move Front Squat from Day 1 to proposed additions' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo moving Front Squat to proposed additions' }));
    // Back where it was: second on Day 1.
    expect(within(screen.getByTestId('day-1-lift-2')).getByText('2. Front Squat')).toBeTruthy();
    // The Undo in the day it left does the same.
    fireEvent.press(screen.getByRole('button', { name: 'Move Front Squat from Day 1 to proposed additions' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo moving Front Squat out of Day 1' }));
    expect(within(screen.getByTestId('day-1-lift-2')).getByText('2. Front Squat')).toBeTruthy();
    expect(screen.queryByTestId(/^moved-out-/)).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(saves().filter((w) => w.method === 'PUT')).toHaveLength(1));
    await act(async () => {});
    expect(savedLifts()).toEqual(['0 Back Squat', '0 Front Squat', '2 Bench Press']);
    expect(listWrites()).toEqual([]);
  });

  it('turns Move to proposed additions off when the list is full', async () => {
    proposed = Array.from({ length: PROPOSED_ADDITION_LIMITS.MAX_ENTRIES }, (_, i) => ({
      id: `pa-${i}`,
      lift: 'Row',
      liftName: 'Row',
      programId: null,
      day: null,
      note: null,
      createdAt: `2026-12-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
    }));
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    expect(await screen.findByText(/the most it can, so Move to proposed additions is off/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Move Bench Press from Day 2 to proposed additions' })).toBeDisabled();
  });

  it('offers Try again when the list update fails, and sends only what failed', async () => {
    failNext.add('POST /proposed-additions');
    proposed = [ROW];
    const router = renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    // A promote, whose delete lands, and a move, whose create fails. Promote shows once the list is read.
    fireEvent.press(await screen.findByRole('button', { name: 'Promote Row into a day' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Day 1' }));
    fireEvent.press(screen.getByRole('button', { name: 'Move Bench Press from Day 2 to proposed additions' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    expect(await screen.findByText(/^The program is saved\. Couldn’t add a moved lift to the list\./)).toBeTruthy();
    expect(router.getPathname()).toBe('/program-editor');
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(listWrites().filter((w) => w.method === 'POST')).toHaveLength(2));
    expect(saves().filter((w) => w.method === 'PUT')).toHaveLength(1);
    await waitFor(() => expect(router.getPathname()).not.toBe('/program-editor'));
    // The retry resent the create only, not the delete that had landed.
    expect(listWrites().filter((w) => w.method === 'DELETE')).toHaveLength(1);
  });

  it('stages a lift once when Move is tapped twice before the screen updates', async () => {
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    await screen.findByText('None yet.');
    const move = screen.getByRole('button', { name: 'Move Bench Press from Day 2 to proposed additions' });
    act(() => {
      fireEvent.press(move);
      fireEvent.press(move);
    });
    expect(screen.getAllByTestId(/^moved-out-/)).toHaveLength(1);
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    await waitFor(() => expect(listWrites()).toHaveLength(1));
    await act(async () => {});
    expect(listWrites().filter((w) => w.method === 'POST')).toHaveLength(1);
  });

  it('adds a promoted lift once when a day is tapped twice before the screen updates', async () => {
    proposed = [ROW];
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    fireEvent.press(await screen.findByRole('button', { name: 'Promote Row into a day' }));
    const day = await screen.findByRole('button', { name: 'Day 1' });
    act(() => {
      fireEvent.press(day);
      fireEvent.press(day);
    });
    expect(screen.getByTestId('day-1-lift-3')).toBeTruthy();
    expect(screen.queryByTestId('day-1-lift-4')).toBeNull();
  });

  it('keeps Move off until the list is read', async () => {
    let release = () => {};
    listHeld = new Promise<void>((r) => (release = r));
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    const move = () => screen.getByRole('button', { name: 'Move Bench Press from Day 2 to proposed additions' });
    expect(move()).toBeDisabled();
    await act(async () => release());
    await waitFor(() => expect(move()).toBeEnabled());
  });

  it('reads the list again when a save’s list update lands while an earlier read is out', async () => {
    // Both name Day 1, which the save removes; the first fix fails, so the editor stays open.
    proposed = [
      { id: 'pa-2', lift: 'Curl', liftName: 'Curl', programId: 'custom-3', day: 1 },
      { id: 'pa-4', lift: 'Dip', liftName: 'Dip', programId: 'custom-3', day: 1 },
    ];
    failPatches = 1;
    let release = () => {};
    listHeld = new Promise<void>((r) => (release = r));
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    fireEvent.press(screen.getByRole('button', { name: 'Remove Day 1' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save program' }));
    expect(await screen.findByText(/^The program is saved\./)).toBeTruthy();
    // The save's update: Dip lost its day, Curl's fix failed.
    expect(await screen.findAllByText('This program, a removed day')).toHaveLength(1);
    // The read from before the save answers with both on Day 1; it mustn't put that back.
    await act(async () => release());
    await waitFor(() => expect(listReads()).toBe(3));
    expect(await screen.findAllByText('This program, a removed day')).toHaveLength(1);
  });

  it('offers to read the list again when it couldn’t be read', async () => {
    failNext.add('GET /proposed-additions');
    proposed = [ROW];
    renderRouter(ROUTES, { initialUrl: '/program-editor?mode=edit&id=custom-3' });
    await screen.findByDisplayValue('Two Day Plan');
    expect(await screen.findByText(/Couldn’t load your proposed additions/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Promote Row into a day' })).toBeTruthy();
  });
});
