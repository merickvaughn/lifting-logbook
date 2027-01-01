import type { LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { NO_EQUIPMENT_LIST_NOTE } from '@lifting-logbook/view-models';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { AppState, Linking } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import PlanScreen from './app/(authed)/macrocycle/[macrocycleNum]/plan';
import ProgramScreen from './app/(authed)/macrocycle/[macrocycleNum]/program';
import RootLayout from './app/_layout';

// spec: requirement-354
// The web's Macrocycle Plan and Program pages on the phone (#3422).

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('@lifting-logbook/core', () => ({ ...jest.requireActual('@lifting-logbook/core'), localToday: () => '2026-06-17' }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const CUSTOM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';
const row = (week: number, lift: string, offset: number): LiftingProgramSpecResponse => ({
  week,
  lift,
  order: 1,
  offset,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5',
  wtDecrementPct: 0,
  activation: '',
});

/** A custom program of two weeks: Squat and Bench Press on two days each week. */
const SPEC = [row(1, 'Squat', 0), row(1, 'Bench Press', 2), row(2, 'Squat', 0), row(2, 'Bench Press', 2)];

let program: string;
let noMacrocycle: boolean;
let dashboardFails: boolean;
/** The lifter's custom programs, or a failed read. */
let customPrograms: { id: string; name: string }[] | 'fails';
/** The saved equipment list: items, none saved, or a failed read. */
let equipment: string[] | null | 'fails';
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** The weeks of Macrocycle 2: week 1 done, week 2 to come. */
const WEEKS = [
  { week: 1, completed: true, workouts: [{ workoutNum: 1, date: '2026-06-01', skipped: false }, { workoutNum: 2, date: '2026-06-03', skipped: false }] },
  { week: 2, completed: false, workouts: [{ workoutNum: 3, date: '2026-06-22', skipped: false }, { workoutNum: 4, date: '2026-06-24', skipped: false }] },
];

beforeEach(() => {
  resetClerk();
  program = CUSTOM;
  noMacrocycle = false;
  dashboardFails = false;
  customPrograms = [{ id: CUSTOM, name: 'Winter Strength' }];
  equipment = ['dumbbells', 'flat-bench'];
  global.fetch = jest.fn((input: unknown) => {
    const url = String(input);
    if (url.endsWith('/body-weight/latest')) return Promise.resolve(new Response(null, { status: 204 }));
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: program, unit: 'lbs', workoutSchedule: null });
    if (url.endsWith(`/programs/${program}/macrocycles/current`)) {
      if (dashboardFails) return json({ code: 'internal', message: 'down' }, 500);
      if (noMacrocycle) return json({ statusCode: 404, message: 'Not Found' }, 404);
      return json({
        program,
        macrocycleNum: 2,
        lengthWeeks: null,
        macrocycleStartDate: '2026-06-01',
        currentWeekType: 'training',
        weeks: WEEKS,
      });
    }
    if (url.endsWith(`/programs/${program}/spec`)) return json(SPEC);
    if (url.endsWith('/programs/custom')) return customPrograms === 'fails' ? json({ code: 'internal', message: 'x' }, 500) : json(customPrograms);
    if (url.endsWith('/equipment')) return equipment === 'fails' ? json({ code: 'internal', message: 'x' }, 500) : json({ equipment });
    if (url.endsWith('/lifts/metadata')) return json([]);
    if (url.includes('/lifts/custom')) return json([]);
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

function open(path: string) {
  return renderRouter(
    {
      _layout: RootLayout,
      '(authed)/_layout': { default: AuthedLayout, unstable_settings },
      '(authed)/(tabs)/_layout': TabsLayout,
      '(authed)/(tabs)/index': () => null,
      '(authed)/macrocycle/[macrocycleNum]/plan': PlanScreen,
      '(authed)/macrocycle/[macrocycleNum]/program': ProgramScreen,
      '(authed)/program-editor': () => null,
    },
    { initialUrl: path },
  );
}

describe('the Macrocycle Plan on the phone (#3422)', () => {
  it('shows the start, the estimated end and the weeks, then each phase with its type and status', async () => {
    open('/macrocycle/2/plan');
    expect(await screen.findByLabelText('Start date: 2026-06-01')).toBeTruthy();
    expect(screen.getByLabelText('Est. completion: 2026-06-24')).toBeTruthy();
    expect(screen.getByLabelText('Total weeks: 2')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Weeks' })).toBeTruthy();
    // A custom program is one repeating span, under way while any of its weeks is left (#680).
    expect(screen.getByLabelText('Training, Weeks 1–2, Training, In progress')).toBeTruthy();
  });

  it('opens the glossary entry for the phases', async () => {
    const push = jest.spyOn(router, 'push').mockImplementation(() => {});
    open('/macrocycle/2/plan');
    const help = await screen.findByRole('button', { name: 'What does “Microcycle” mean?' });
    // At least the 48 dp target both ways: a one-character label was 37 dp wide.
    expect(help).toHaveStyle({ minWidth: 48, minHeight: 48 });
    fireEvent.press(help);
    expect(push).toHaveBeenCalledWith({ pathname: '/glossary', params: { term: 'microcycle' } });
  });

  it('opens the macrocycle in progress for another number, as the web redirects', async () => {
    const view = open('/macrocycle/5/plan');
    await screen.findByLabelText('Start date: 2026-06-01');
    expect(view.getPathname()).toBe('/macrocycle/2/plan');
  });

  it('says when no macrocycle is in progress', async () => {
    noMacrocycle = true;
    open('/macrocycle/2/plan');
    expect(await screen.findByText('No macrocycle is in progress, so there’s no plan to show.')).toBeTruthy();
  });

  it('offers Retry when the macrocycle can’t be read', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    dashboardFails = true;
    open('/macrocycle/2/plan');
    expect(await screen.findByText('Couldn’t load the plan. Check your connection and try again.')).toBeTruthy();
    dashboardFails = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('Start date: 2026-06-01')).toBeTruthy();
  });
});

describe('the Program on the phone (#3422)', () => {
  it('heads a custom program with its name, and opens the editor on it', async () => {
    const push = jest.spyOn(router, 'push').mockImplementation(() => {});
    open('/macrocycle/2/program');
    expect(await screen.findByRole('header', { name: 'Winter Strength' })).toBeTruthy();
    expect(screen.queryByText(CUSTOM)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Program' }));
    expect(push).toHaveBeenCalledWith({ pathname: '/program-editor', params: { mode: 'edit', id: CUSTOM } });
  });

  it('says "Custom program" when the custom programs can’t be read, never the id (#976)', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    customPrograms = 'fails';
    open('/macrocycle/2/program');
    expect(await screen.findByRole('header', { name: 'Custom program' })).toBeTruthy();
    expect(screen.queryByText(CUSTOM)).toBeNull();
  });

  it('heads a built-in program with its catalog name, and opens a copy of it', async () => {
    const push = jest.spyOn(router, 'push').mockImplementation(() => {});
    program = 'starting-strength';
    open('/macrocycle/2/program');
    expect(await screen.findByRole('header', { name: 'Starting Strength' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Customize Program' }));
    expect(push).toHaveBeenCalledWith({ pathname: '/program-editor', params: { mode: 'clone', template: 'starting-strength' } });
  });

  it('shows the length, frequency, week type and sets, and the weekly sets', async () => {
    open('/macrocycle/2/program');
    expect(await screen.findByLabelText('Duration: 2 weeks')).toBeTruthy();
    expect(screen.getByLabelText('Frequency: 2× / week')).toBeTruthy();
    expect(screen.getByLabelText('Current week type: Training')).toBeTruthy();
    expect(screen.getByLabelText('Sets structure: 2 warm-up + 3 working')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Sets per week' })).toBeTruthy();
    expect(await screen.findByText('Muscles')).toBeTruthy();
  });

  it('lists the lifts with what the lifter’s equipment can’t do, and sends a swap to the web', async () => {
    jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    open('/macrocycle/2/program');
    expect(await screen.findByText('Squat')).toBeTruthy();
    expect(screen.getByText('Bench Press')).toBeTruthy();
    // Bench Press needs the same two, beside the flat bench the lifter has.
    expect(screen.getAllByText('Needs a barbell and a squat rack.')).toHaveLength(2);
    fireEvent.press(screen.getByRole('button', { name: 'Choose a swap for Squat, on the web' }));
    expect(String(jest.mocked(Linking.openURL).mock.calls.at(-1)?.[0]).endsWith('/macrocycle/2/program')).toBe(true);
  });

  it('asks for an equipment list when none is saved, and marks nothing', async () => {
    equipment = null;
    const push = jest.spyOn(router, 'push').mockImplementation(() => {});
    open('/macrocycle/2/program');
    expect(await screen.findByText(NO_EQUIPMENT_LIST_NOTE)).toBeTruthy();
    expect(screen.queryByText(/^Needs /)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Set your equipment' }));
    expect(push).toHaveBeenCalledWith('/settings/equipment');
  });

  it('marks nothing, and says nothing on screen, when the equipment can’t be read, but logs why', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    equipment = 'fails';
    open('/macrocycle/2/program');
    expect(await screen.findByText('Squat')).toBeTruthy();
    expect(screen.queryByText(/^Needs /)).toBeNull();
    expect(screen.queryByText(NO_EQUIPMENT_LIST_NOTE)).toBeNull();
    expect(warn).toHaveBeenCalledWith('[macrocycle] an equipment read failed or ran slow: no lift is marked');
  });

  it('reads the lift metadata and custom lifts once, for both the equipment marks and the weekly sets', async () => {
    open('/macrocycle/2/program');
    expect(await screen.findAllByText('Needs a barbell and a squat rack.')).toHaveLength(2);
    const urls = jest.mocked(global.fetch).mock.calls.map(([url]) => String(url));
    expect(urls.filter((u) => u.endsWith('/lifts/metadata'))).toHaveLength(1);
    expect(urls.filter((u) => u.includes('/lifts/custom'))).toHaveLength(1);
  });

  it('opens focus work in the app, and the historical import on the web', async () => {
    const push = jest.spyOn(router, 'push').mockImplementation(() => {});
    jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    open('/macrocycle/2/program');
    fireEvent.press(await screen.findByRole('button', { name: 'Focus work' }));
    expect(push).toHaveBeenCalledWith('/programs/focus');
    fireEvent.press(within(screen.getByTestId('macrocycle-program-screen')).getByRole('link', { name: 'Import a CSV of past sets, On the web' }));
    expect(String(jest.mocked(Linking.openURL).mock.calls.at(-1)?.[0]).endsWith('/macrocycle/2/program')).toBe(true);
  });

  it('reads again on coming back from the editor, keeping what it showed until then', async () => {
    open('/macrocycle/2/program');
    expect(await screen.findByRole('header', { name: 'Winter Strength' })).toBeTruthy();
    customPrograms = [{ id: CUSTOM, name: 'Spring Strength' }];
    await act(async () => router.push({ pathname: '/program-editor', params: { mode: 'edit', id: CUSTOM } }));
    await act(async () => router.back());
    expect(await screen.findByRole('header', { name: 'Spring Strength' })).toBeTruthy();
    expect(screen.queryByText('Loading the program')).toBeNull();
  });

  it('reads again when the app comes back from the web, where a swap may have been chosen', async () => {
    jest.spyOn(AppState, 'addEventListener');
    open('/macrocycle/2/program');
    expect(await screen.findByText('Squat')).toBeTruthy();
    equipment = null;
    act(() => {
      jest
        .mocked(AppState.addEventListener)
        .mock.calls.forEach(([event, listener]) => event === 'change' && (listener as (s: string) => void)('active'));
    });
    expect(await screen.findByText(NO_EQUIPMENT_LIST_NOTE)).toBeTruthy();
  });

  it('keeps what it shows when a re-read fails', async () => {
    jest.spyOn(AppState, 'addEventListener');
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    open('/macrocycle/2/program');
    expect(await screen.findByRole('header', { name: 'Winter Strength' })).toBeTruthy();
    dashboardFails = true;
    await act(async () => {
      jest
        .mocked(AppState.addEventListener)
        .mock.calls.forEach(([event, listener]) => event === 'change' && (listener as (s: string) => void)('active'));
    });
    await waitFor(() => expect(console.warn).toHaveBeenCalledWith('[macrocycle] program view read failed', expect.anything()));
    expect(screen.getByRole('header', { name: 'Winter Strength' })).toBeTruthy();
  });

  it('opens the macrocycle in progress for another number', async () => {
    const view = open('/macrocycle/7/program');
    await screen.findByRole('header', { name: 'Winter Strength' });
    expect(view.getPathname()).toBe('/macrocycle/2/program');
  });
});
