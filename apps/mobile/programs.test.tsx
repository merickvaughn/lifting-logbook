import type { LiftMetadataResponse, UserSettingsResponse, UserWorkoutSchedule } from '@lifting-logbook/types';
import { VOLUME_INPUTS_TIMEOUT_MS } from '@lifting-logbook/view-models/volume';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router as appRouter } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, AppState, Linking, type AlertButton } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import MoreScreen from './app/(authed)/(tabs)/more';
import ProgramsScreen from './app/(authed)/programs';
import RootLayout from './app/_layout';
import { onProgramsChanged } from './lib/programsChanged';
import { ThemeProvider } from './theme';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
/** A program whose built-in rows read as none, to show an empty preset gets no section. */
let mockNoRowsFor: string | null = null;
jest.mock('@lifting-logbook/view-models/volume', () => {
  const actual = jest.requireActual('@lifting-logbook/view-models/volume');
  return { ...actual, builtInProgramSpecs: (id: string) => (id === mockNoRowsFor ? [] : actual.builtInProgramSpecs(id)) };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

let activeProgram: string | null;
let schedule: UserWorkoutSchedule | null;
let settingsFail: boolean;
/** The API's refusal of a switch, if any. */
let refuse: string | null;
/** The lifter's muscle overrides, null for a failed read or 'hang' for one that never answers; likewise the custom lifts. */
let overrides: LiftMetadataResponse[] | null | 'hang';
let customLiftsFail: boolean;

const settings = (): UserSettingsResponse =>
  ({ activeProgram, workoutSchedule: schedule, unit: 'lbs' }) as unknown as UserSettingsResponse;

/** The switches sent, by program id. */
const switches = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.map(([url, init]) => ((init?.method ?? 'GET') === 'POST' ? /\/programs\/([^/]+)\/switch$/.exec(String(url))?.[1] : undefined))
    .filter((id) => id !== undefined);

beforeEach(() => {
  resetClerk();
  activeProgram = 'rpt';
  schedule = null;
  settingsFail = false;
  refuse = null;
  overrides = [];
  customLiftsFail = false;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/web-sign-in-tokens')) return json({ token: 'ticket-1' }, 201);
    if (url.endsWith('/body-weight/latest')) return new Response(null, { status: 204 });
    // The lifter's own programs (#3251): none here; program-editor.test.tsx covers them.
    if (url.endsWith('/programs/custom')) return json([]);
    if (url.endsWith('/lifts/metadata')) {
      if (overrides === 'hang') return new Promise<Response>(() => {});
      return overrides ? json(overrides) : json({ code: 'internal-error', message: 'x' }, 500);
    }
    if (url.includes('/lifts/custom')) return customLiftsFail ? json({ code: 'internal-error', message: 'x' }, 500) : json([]);
    if (url.endsWith('/users/me/settings')) return settingsFail ? json({ code: 'internal-error', message: 'x' }, 500) : json(settings());
    const switching = /\/programs\/([^/]+)\/switch$/.exec(url)?.[1];
    if (method === 'POST' && switching) {
      if (refuse !== null) return json({ code: 'validation-failed', message: refuse }, 400);
      activeProgram = switching;
      return json({ activeProgram: switching, macrocycleNum: 4 }, 201);
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function show() {
  render(
    <ThemeProvider>
      <ProgramsScreen />
    </ThemeProvider>,
  );
  // The Current badge waits for the settings.
  await screen.findByText('Current');
}

/** The program names and level headings, in screen order. */
const headers = () => screen.getAllByRole('header').map((h) => h.props.children as string);

/** Presses the confirm alert's button called `text`. */
function answer(text: string) {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] as AlertButton[];
  act(() => buttons.find((b) => b.text === text)?.onPress?.());
}

// spec: requirement-285
describe('the Programs screen (#3151)', () => {
  it('opens from the More tab, built in the app, under its own header', async () => {
    const router = renderRouter(
      {
        _layout: RootLayout,
        '(authed)/_layout': { default: AuthedLayout, unstable_settings },
        '(authed)/(tabs)/_layout': TabsLayout,
        '(authed)/(tabs)/index': HomeScreen,
        '(authed)/(tabs)/more': MoreScreen,
        '(authed)/programs': ProgramsScreen,
      },
      { initialUrl: '/' },
    );
    fireEvent.press(await screen.findByRole('button', { name: 'More' }));
    // Built in the app, so the list doesn't say it's on the web.
    fireEvent.press(await screen.findByRole('button', { name: 'Programs, Browse, switch and edit programs' }));
    expect(await screen.findByTestId('programs-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/programs');
    act(() => appRouter.back());
    expect(router.getPathname()).toBe('/more');
  });

  it('lists the available programs under their level, and marks the current one', async () => {
    await show();
    expect(headers()).toEqual([
      'Browse programs',
      'Beginner',
      'Javorek Barbell Complexes',
      'Intermediate',
      'Reverse Pyramid Training (Lyle/Eric Helms)',
      '10×10 (German Volume Training)',
      '5/3/1 Boring But Big',
      'Leangains (Berkhan)',
    ]);
    const current = screen.getByTestId('program-rpt');
    expect(within(current).getByText('Current')).toBeTruthy();
    // The current program can't be chosen again; another can.
    expect(within(current).queryByRole('button', { name: /^Choose/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' })).toBeTruthy();
  });

  it('filters by level, without grouping, and by goal', async () => {
    await show();
    fireEvent.press(screen.getByRole('radio', { name: 'Intermediate' }));
    expect(headers()).not.toContain('Intermediate');
    expect(headers()).not.toContain('Javorek Barbell Complexes');
    expect(headers()).toContain('Leangains (Berkhan)');
    fireEvent.press(screen.getByRole('radio', { name: '🔥 Fat Loss' }));
    expect(screen.getByRole('radio', { name: '🔥 Fat Loss' }).props.accessibilityState).toEqual({ checked: true });
    expect(headers()).toEqual(['Browse programs', 'Leangains (Berkhan)']);
  });

  it('points at "Show coming soon" when only coming-soon programs match, and shows them once asked', async () => {
    await show();
    fireEvent.press(screen.getByRole('radio', { name: 'Advanced' }));
    expect(screen.getByText(/No available programs match this filter\. Turn on “Show coming soon” to preview 5 in development\./)).toBeTruthy();
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Show coming soon' }));
    expect(headers()).toContain('Westside Conjugate');
    const card = screen.getByTestId('program-conjugate');
    expect(within(card).getByText('⏳ Coming soon')).toBeTruthy();
    // A coming-soon program can be read but not chosen.
    expect(within(card).queryByRole('button', { name: /^Choose/ })).toBeNull();
    expect(within(card).getByRole('button', { name: 'View details of Westside Conjugate' })).toBeTruthy();
  });

  it('says so when nothing matches at all', async () => {
    await show();
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Show coming soon' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Advanced' }));
    fireEvent.press(screen.getByRole('radio', { name: '⚖️ Body Composition' }));
    expect(screen.getByText('No programs match this filter.')).toBeTruthy();
  });

  it('opens and closes a program’s details', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'View details of Leangains (Berkhan)' }));
    const details = screen.getByTestId('program-details-leangains');
    for (const part of ['Duration', 'Frequency', 'Progression', 'Deload Strategy', 'Core Lifts', 'Sample Schedule', 'Strength', 'Hypertrophy']) {
      expect(within(details).getByText(part)).toBeTruthy();
    }
    expect(within(details).getByText(/Squat RPT · Romanian Deadlift/)).toBeTruthy();
    // The details open above Choose, so the lifter chooses right after reading them.
    // The rendered tree, in screen order.
    const card = JSON.stringify(screen.toJSON());
    expect(card.indexOf('program-details-leangains')).toBeGreaterThan(-1);
    expect(card.indexOf('program-details-leangains')).toBeLessThan(card.indexOf('Choose Leangains (Berkhan)'));
    fireEvent.press(screen.getByRole('button', { name: 'Hide details of Leangains (Berkhan)' }));
    expect(screen.queryByTestId('program-details-leangains')).toBeNull();
  });

  it('asks before switching, and a Cancel changes nothing', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' }));
    const [title, body] = jest.mocked(Alert.alert).mock.calls.at(-1) ?? [];
    expect(title).toBe('Switch to Leangains (Berkhan)?');
    expect(body).toContain('training maxes for your current program are preserved');
    answer('Cancel');
    expect(switches()).toEqual([]);
  });

  // spec: requirement-357
  it('says a workout under way stays unfinished in the current program (#3476)', async () => {
    // The lifter is partway through a workout of their current program when they choose another.
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Choose 5/3/1 Boring But Big' }));
    const [, body] = jest.mocked(Alert.alert).mock.calls.at(-1) ?? [];
    expect(body).toContain('A workout you’ve started and not finished stays unfinished there: switch back to finish it.');
  });

  // spec: requirement-357
  it('tells the other screens, Today among them, that the program changed (#3476)', async () => {
    const changed = jest.fn();
    const stop = onProgramsChanged(changed);
    try {
      await show();
      fireEvent.press(screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' }));
      answer('Confirm switch');
      await within(screen.getByTestId('program-leangains')).findByTestId('switched');
      expect(changed).toHaveBeenCalledTimes(1);
      // This screen's own reading of the change keeps what the switch says.
      await waitFor(() => expect(within(screen.getByTestId('program-leangains')).getByText('Current')).toBeTruthy());
      expect(within(screen.getByTestId('program-leangains')).getByTestId('switched')).toBeTruthy();
    } finally {
      stop();
    }
  });

  it('switches, moves the Current badge and says so, with a way to the workout', async () => {
    const router = renderRouter(
      {
        _layout: RootLayout,
        '(authed)/_layout': { default: AuthedLayout, unstable_settings },
        '(authed)/(tabs)/_layout': TabsLayout,
        '(authed)/(tabs)/index': HomeScreen,
        '(authed)/(tabs)/workout': () => null,
        '(authed)/programs': ProgramsScreen,
      },
      { initialUrl: '/programs' },
    );
    await screen.findByText('Current');
    fireEvent.press(screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' }));
    answer('Confirm switch');
    const done = await within(screen.getByTestId('program-leangains')).findByTestId('switched');
    expect(within(done).getByText('You’re now on Leangains (Berkhan)')).toBeTruthy();
    // Said to a screen reader through the live region that stays mounted.
    expect(screen.getByText('You’re now on Leangains (Berkhan).')).toBeTruthy();
    expect(switches()).toEqual(['leangains']);
    expect(within(screen.getByTestId('program-leangains')).getByText('Current')).toBeTruthy();
    expect(within(screen.getByTestId('program-rpt')).queryByText('Current')).toBeNull();
    fireEvent.press(within(done).getByRole('button', { name: 'Go to your workout' }));
    await waitFor(() => expect(router.getPathname()).toBe('/workout'));
  });

  it('shows the schedule a switch spread the workouts by', async () => {
    schedule = { type: 'fixed', days: [0, 2, 4] };
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Choose 5/3/1 Boring But Big' }));
    answer('Confirm switch');
    expect(await screen.findByText('Schedule applied to 5/3/1 Boring But Big')).toBeTruthy();
    expect(screen.getByText('Workout dates have been distributed using your schedule.')).toBeTruthy();
    expect(screen.getByText('Mon / Wed / Fri · 3 workouts/week')).toBeTruthy();
  });

  it('says why a switch failed, under the program, and keeps the current one', async () => {
    refuse = 'Program not found';
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' }));
    answer('Confirm switch');
    const alert = await within(screen.getByTestId('program-leangains')).findByRole('alert');
    expect(within(alert).getByText('Program not found')).toBeTruthy();
    expect(within(screen.getByTestId('program-rpt')).getByText('Current')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' })).toBeTruthy();
  });

  it('lists programs but holds Choose until the settings are read, and reads them again on Retry', async () => {
    settingsFail = true;
    render(
      <ThemeProvider>
        <ProgramsScreen />
      </ThemeProvider>,
    );
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/Couldn’t load which program you’re on/)).toBeTruthy();
    // Without the settings the confirm couldn't say what is kept, nor the schedule be shown.
    const choose = screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' });
    expect(choose.props.accessibilityState).toEqual({ disabled: true });
    fireEvent.press(choose);
    expect(Alert.alert).not.toHaveBeenCalled();
    settingsFail = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Current')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' }).props.accessibilityState).toEqual({ disabled: false });
  });

  it('keeps the badge on the last switch when a later one fails, even if the settings read after it failed', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' }));
    settingsFail = true;
    answer('Confirm switch');
    await within(screen.getByTestId('program-leangains')).findByTestId('switched');
    refuse = 'Program not found';
    fireEvent.press(screen.getByRole('button', { name: 'Choose 5/3/1 Boring But Big' }));
    // The confirm knows the lifter is on a program now.
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[1]).toContain('your current program');
    answer('Confirm switch');
    await within(screen.getByTestId('program-531-bbb')).findByRole('alert');
    expect(within(screen.getByTestId('program-leangains')).getByText('Current')).toBeTruthy();
    expect(within(screen.getByTestId('program-rpt')).queryByText('Current')).toBeNull();
  });

  it('opens one confirm for a double tap', async () => {
    await show();
    const choose = screen.getByRole('button', { name: 'Choose Leangains (Berkhan)' });
    fireEvent.press(choose);
    fireEvent.press(choose);
    fireEvent.press(screen.getByRole('button', { name: 'Choose 5/3/1 Boring But Big' }));
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    answer('Cancel');
    fireEvent.press(choose);
    expect(Alert.alert).toHaveBeenCalledTimes(2);
  });

  it('groups the level and goal chips as radio groups, and Show coming soon as a toggle', async () => {
    await show();
    // A group View isn't focusable itself, so it's found by its label, not its role.
    expect(screen.getByLabelText('Experience level').props.accessibilityRole).toBe('radiogroup');
    expect(screen.getByLabelText('Goal').props.accessibilityRole).toBe('radiogroup');
    expect(screen.getByRole('radio', { name: 'All Levels' }).props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByRole('togglebutton', { name: 'Show coming soon' }).props.accessibilityState).toEqual({ checked: false });
  });

  it('opens on My Programs when a link asks for it (#3327)', async () => {
    renderRouter(
      {
        _layout: RootLayout,
        '(authed)/_layout': { default: AuthedLayout, unstable_settings },
        '(authed)/(tabs)/_layout': TabsLayout,
        '(authed)/(tabs)/index': HomeScreen,
        '(authed)/programs': ProgramsScreen,
      },
      { initialUrl: '/programs?view=mine' },
    );
    expect(await screen.findByRole('button', { name: 'New program' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'My Programs' }).props.accessibilityState).toEqual({ selected: true });
  });

  it('opens Focus work and builds programs in the app', async () => {
    const push = jest.spyOn(appRouter, 'push').mockImplementation(() => undefined);
    await show();
    // The program editor is in the app now (#3251).
    expect(screen.queryByRole('link', { name: 'Program editor' })).toBeNull();
    // The lifter's own programs are a second view, as the web's My Programs tab (#3251).
    expect(screen.queryByRole('button', { name: 'New program' })).toBeNull();
    fireEvent.press(screen.getByRole('tab', { name: 'My Programs' }));
    expect(screen.getByRole('tab', { name: 'My Programs' }).props.accessibilityState).toEqual({ selected: true });
    expect(await screen.findByRole('button', { name: 'New program' })).toBeTruthy();
    expect(headers()).not.toContain('Browse programs');
    // Focus work is in the app now too (#3377).
    fireEvent.press(screen.getByRole('button', { name: 'Focus work' }));
    expect(push).toHaveBeenCalledWith('/programs/focus');
    expect(Linking.openURL).not.toHaveBeenCalled();
  });
});

/** The volume table's rows, each as a screen reader reads it. */
const volumeRows = (details: ReturnType<typeof screen.getByTestId>): string[] =>
  within(within(details).getByTestId('volume-summary'))
    // "Chest, Sets / week: 9": a name, then each column's heading and count.
    .getAllByLabelText(/^[^,]+, .+: /)
    .map((row) => row.props.accessibilityLabel as string);

const reads = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.map(([url]) => String(url))
    .filter((url) => url.includes('/lifts/'));

// spec: requirement-308
describe('a program’s weekly set counts (#3241)', () => {
  async function openLeangains() {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'View details of Leangains (Berkhan)' }));
    const details = screen.getByTestId('program-details-leangains');
    await within(details).findByTestId('volume-summary');
    return details;
  }

  it('reads the muscle settings only once details open, then counts sets per muscle', async () => {
    await show();
    expect(reads()).toEqual([]);
    const details = await openLeangains();
    expect(within(details).getByText('Sets per week')).toBeTruthy();
    expect(within(details).getByText('Weekly working sets by muscle group')).toBeTruthy();
    // Every Leangains week is the same, so the weeks share one column, as on the web.
    const rows = volumeRows(details);
    expect(rows).toContain('Chest, Sets / week: 9');
    expect(rows).toContain('Front Delts, Sets / week: 7.5');
    expect(within(details).queryByText(/didn’t load/)).toBeNull();
  });

  it('switches to movement patterns', async () => {
    const details = await openLeangains();
    fireEvent.press(within(details).getByRole('tab', { name: 'Patterns' }));
    expect(within(details).getByRole('tab', { name: 'Patterns' }).props.accessibilityState).toEqual({ selected: true });
    expect(within(details).getByText('Weekly working sets by movement pattern')).toBeTruthy();
    // Rows are patterns now, not muscles.
    const rows = volumeRows(details);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.startsWith('Chest,'))).toBe(false);
  });

  it("counts a lift by the lifter's muscle override", async () => {
    overrides = [
      {
        lift: 'Bench Press',
        muscleGroups: ['Lats'],
        secondaryMuscleGroups: [],
        substitutions: [],
        foundational: false,
        progression: null,
        progressionIncrement: null,
        repsLow: null,
        repsHigh: null,
        demoUrl: null,
      },
    ];
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'View details of 5/3/1 Boring But Big' }));
    const details = screen.getByTestId('program-details-531-bbb');
    await within(details).findByTestId('volume-summary');
    const rows = volumeRows(details);
    expect(rows.some((r) => r.startsWith('Lats,'))).toBe(true);
    expect(rows.some((r) => r.startsWith('Chest,'))).toBe(false);
  });

  it('says when the muscle settings did not load', async () => {
    overrides = null;
    const details = await openLeangains();
    expect(within(details).getByText('Your muscle settings didn’t load, so lifts are counted by their built-in muscles.')).toBeTruthy();
    expect(volumeRows(details)).toContain('Chest, Sets / week: 9');
  });

  it('reads the muscle settings again for the next program opened after a failed read', async () => {
    overrides = null;
    const details = await openLeangains();
    expect(within(details).getByText(/muscle settings didn’t load/)).toBeTruthy();
    overrides = [];
    fireEvent.press(screen.getByRole('button', { name: 'View details of 5/3/1 Boring But Big' }));
    const next = screen.getByTestId('program-details-531-bbb');
    // A boolean, not `expect(element).toBeNull()`: each failed check of that prints the element's
    // whole React fiber, which holds up the read it waits for (#3262).
    await waitFor(() => expect(within(next).queryByText(/muscle settings didn’t load/) === null).toBe(true));
    // Once both reads work, opening another program reads nothing more.
    const count = reads().length;
    fireEvent.press(screen.getByRole('button', { name: 'View details of Leangains (Berkhan)' }));
    await within(screen.getByTestId('program-details-leangains')).findByTestId('volume-summary');
    expect(reads().length).toBe(count);
  });

  it('counts without the muscle settings when their read takes too long, as the web does', async () => {
    overrides = 'hang';
    await show();
    jest.useFakeTimers();
    try {
      fireEvent.press(screen.getByRole('button', { name: 'View details of Leangains (Berkhan)' }));
      const details = screen.getByTestId('program-details-leangains');
      expect(within(details).getByText('Counting with your muscle settings…')).toBeTruthy();
      await act(() => jest.advanceTimersByTimeAsync(VOLUME_INPUTS_TIMEOUT_MS));
      expect(within(details).getByText(/muscle settings didn’t load/)).toBeTruthy();
      expect(volumeRows(details)).toContain('Chest, Sets / week: 9');
    } finally {
      jest.useRealTimers();
    }
  });

  it('opens a second program while the first reads without reading twice', async () => {
    overrides = 'hang';
    await show();
    jest.useFakeTimers();
    try {
      fireEvent.press(screen.getByRole('button', { name: 'View details of Leangains (Berkhan)' }));
      fireEvent.press(screen.getByRole('button', { name: 'View details of 5/3/1 Boring But Big' }));
      await act(() => jest.advanceTimersByTimeAsync(0));
      expect(reads()).toHaveLength(2);
      await act(() => jest.advanceTimersByTimeAsync(VOLUME_INPUTS_TIMEOUT_MS));
      // The read it waited for still counts, for the program now open.
      expect(within(screen.getByTestId('program-details-531-bbb')).getByText(/muscle settings didn’t load/)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('reads the muscle settings again when the lifter comes back to the app, where they may have edited them', async () => {
    jest.spyOn(AppState, 'addEventListener');
    await openLeangains();
    const before = reads().length;
    const tell = (state: string) =>
      jest.mocked(AppState.addEventListener).mock.calls.forEach(([event, listener]) => event === 'change' && (listener as (s: string) => void)(state));
    act(() => tell('background'));
    act(() => tell('active'));
    await waitFor(() => expect(reads()).toHaveLength(before + 2));
  });

  it('says when the custom lifts did not load', async () => {
    customLiftsFail = true;
    const details = await openLeangains();
    expect(within(details).getByText('Your custom lifts didn’t load, so they aren’t counted.')).toBeTruthy();
  });

  it('shows no section for a program with no rows, as the web shows none', async () => {
    mockNoRowsFor = 'leangains';
    try {
      await show();
      fireEvent.press(screen.getByRole('button', { name: 'View details of Leangains (Berkhan)' }));
      const details = screen.getByTestId('program-details-leangains');
      expect(within(details).queryByText('Sets per week')).toBeNull();
    } finally {
      mockNoRowsFor = null;
    }
  });

  it('labels merged weeks by their list, as on the web', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'View details of Javorek Barbell Complexes' }));
    const details = screen.getByTestId('program-details-javorek-complexes');
    await within(details).findByTestId('volume-summary');
    // Weeks 3 and 4 count the same, so they share a column; weeks 1 and 2 each have their own.
    expect(volumeRows(details)).toContain('Traps, Week 1: 12; Week 2: 18; Weeks 3, 4: 24');
  });
});
