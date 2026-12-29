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

let programs: CustomProgramSummaryResponse[];
let activeProgram: string | null;
/** The writes sent: method, path and body. */
let writes: { method: string; path: string; body: unknown }[];

beforeEach(() => {
  resetClerk();
  programs = [{ id: 'custom-1', name: 'My Squat Plan', description: 'Twice a week' } as CustomProgramSummaryResponse];
  activeProgram = 'custom-1';
  writes = [];
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const path = new URL(url).pathname.replace(/^\/v1/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') writes.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (path.endsWith('/users/me/settings'))
      return json({ activeProgram, workoutSchedule: null, unit: 'lbs', defaultWeightIncrement: 5 } as unknown as UserSettingsResponse);
    if (path.endsWith('/body-weight/latest')) return new Response(null, { status: 204 });
    if (path.endsWith('/lifts/custom')) return json([]);
    if (path.endsWith('/barbell-complexes')) return json([]);
    if (path.endsWith('/programs/custom') && method === 'GET') return json(programs);
    if (path.endsWith('/programs/custom') && method === 'POST') {
      const body = JSON.parse(String(init?.body)) as { name: string };
      programs = [...programs, { id: 'custom-2', name: body.name } as CustomProgramSummaryResponse];
      return json({ ...MINE, ...body, id: 'custom-2' }, 201);
    }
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

  it('opens the editor on a program, and a save goes back to the list', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/programs' });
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
    fireEvent.changeText(within(screen.getByTestId('day-1-lift-1')).getByLabelText('Sets'), '4');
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
