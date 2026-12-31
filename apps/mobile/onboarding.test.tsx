import type { TrainingMaxResponse } from '@lifting-logbook/types';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AccessibilityInfo, AppState, Linking, ScrollView } from 'react-native';

import OnboardingScreen from './app/(authed)/onboarding';
import { ThemeProvider } from './theme';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** A current macrocycle, or null for none (the API's 404). */
let dashboard: { macrocycleNum: number } | null;
let maxes: TrainingMaxResponse[];
let readsFail: boolean;
let catalogFails: boolean;
let switchFails: boolean;
let saveFails: boolean;

/** The requests sent, as `METHOD path`, with their bodies. */
const sent = () =>
  jest.mocked(global.fetch).mock.calls.map(([url, init]) => ({
    // The path after the API's base, which may carry a prefix of its own.
    call: `${init?.method ?? 'GET'} ${new URL(String(url)).pathname.replace(/^.*?(?=\/programs\/)/, '')}`,
    body: init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
  }));

beforeEach(() => {
  resetClerk();
  dashboard = null;
  maxes = [];
  readsFail = false;
  catalogFails = false;
  switchFails = false;
  saveFails = false;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/web-sign-in-tokens')) return json({ token: 'ticket-1' }, 201);
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: null, unit: 'lbs' });
    if (url.endsWith('/macrocycles/current')) {
      if (readsFail) return json({ code: 'internal-error', message: 'x' }, 500);
      return dashboard ? json(dashboard) : json({ code: 'not-found', message: 'none' }, 404);
    }
    if (url.endsWith('/training-maxes') && method === 'PATCH') return saveFails ? json({ code: 'internal-error', message: 'x' }, 500) : json([]);
    if (url.endsWith('/training-maxes')) return readsFail ? json({ code: 'internal-error', message: 'x' }, 500) : json(maxes);
    if (url.endsWith('/lifts')) return catalogFails ? json({ code: 'internal-error', message: 'x' }, 500) : json(['Squat', 'Bench Press', 'Front Squat']);
    if (url.endsWith('/equipment')) return json({ equipment: null });
    if (method === 'POST' && url.endsWith('/switch')) {
      return switchFails ? json({ code: 'internal-error', message: 'x' }, 500) : json({ activeProgram: 'x', macrocycleNum: 1 }, 201);
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(router, 'replace').mockImplementation(() => undefined);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

function show() {
  render(
    <ThemeProvider>
      <OnboardingScreen />
    </ThemeProvider>,
  );
}

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));

/** Goes to the confirm step with Javorek and a training max of 100 for each lift. */
async function toConfirm() {
  await screen.findByText('Step 1 of 4: Choose Method');
  press('Next');
  fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
  press('Next');
  fillLifts('100', '5');
  press('Next');
}

/** Tells the screen the app went to `state`, as AppState would. */
const tell = (state: string) =>
  jest.mocked(AppState.addEventListener).mock.calls.forEach(([event, listener]) => event === 'change' && (listener as (s: string) => void)(state));

/** Fills every weight field with `weight` and every reps field with `reps`. */
function fillLifts(weight: string, reps?: string) {
  for (const field of screen.getAllByLabelText(/ weight \(/)) fireEvent.changeText(field, weight);
  if (reps) for (const field of screen.getAllByLabelText(/ reps$/)) fireEvent.changeText(field, reps);
}

// spec: use-case-25
describe('Get Started on the phone (#3280)', () => {
  it('finds the maxes, picks a program, and starts it with the confirmed maxes', async () => {
    show();
    expect(await screen.findByText('Step 1 of 4: Choose Method')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Estimate from a recent lift/ }).props.accessibilityState).toEqual({ checked: true });
    press('Next');

    expect(screen.getByText('Step 2 of 4: Choose Program')).toBeTruthy();
    // The first tier with a program to pick, as on the web (#1859).
    expect(screen.getByRole('radio', { name: 'Beginner' }).props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.press(screen.getByRole('radio', { name: 'Intermediate' }));
    fireEvent.press(screen.getByRole('radio', { name: /5\/3\/1 Boring But Big/ }));
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    // A goal can hide the chosen program, so changing it clears the choice: Next never starts a
    // program the list no longer shows.
    fireEvent.press(screen.getByRole('radio', { name: /Fat Loss/ }));
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.press(screen.getByRole('radio', { name: 'All Goals' }));
    fireEvent.press(screen.getByRole('radio', { name: /5\/3\/1 Boring But Big/ }));
    press('Next');

    expect(screen.getByText('Step 3 of 4: Enter Lifts')).toBeTruthy();
    expect(screen.getByText('Enter a recent heavy set (weight × reps) for each lift.')).toBeTruthy();
    // The program's lifts are seeded.
    expect(screen.getByLabelText('Squat weight (lb)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fillLifts('200');
    // A set needs reps too.
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fillLifts('225', '5');
    press('Next');

    expect(screen.getByText('Step 4 of 4: Confirm Maxes')).toBeTruthy();
    expect(screen.getByText(/Each training max \(TM\) is 90% of the 1RM/)).toBeTruthy();
    expect(screen.getAllByText('252.5 lb (TM 225 lb)').length).toBe(6);
    press('Start My Program');

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    const calls = sent();
    const switchAt = calls.findIndex((c) => c.call === 'POST /programs/531-bbb/switch');
    const saveAt = calls.findIndex((c) => c.call === 'PATCH /programs/531-bbb/training-maxes');
    expect(switchAt).toBeGreaterThanOrEqual(0);
    expect(saveAt).toBeGreaterThan(switchAt);
    expect(calls[saveAt]?.body).toEqual({
      maxes: ['Overhead Press', 'Lat Pulldown', 'Deadlift', 'Cable Crunch', 'Bench Press', 'Squat'].map((lift) => ({
        lift,
        weight: 225,
        unit: 'lbs',
      })),
    });
  });

  it('takes a training max as entered, with no reps', async () => {
    show();
    fireEvent.press(await screen.findByRole('radio', { name: /Enter training maxes/ }));
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    expect(screen.queryAllByLabelText(/ reps$/)).toHaveLength(0);
    fillLifts('95');
    press('Next');
    expect(screen.getByText("Training maxes (TM) as entered — we'll use these as-is.")).toBeTruthy();
    expect(screen.getAllByText('TM 95 lb').length).toBe(5);
  });

  it('opens each step at its top, not where the last step was scrolled to', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    show();
    await screen.findByText('Step 1 of 4: Choose Method');
    scrollTo.mockClear();
    press('Next');
    expect(screen.getByText('Step 2 of 4: Choose Program')).toBeTruthy();
    // A frame later, once the new step is laid out.
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false }));
  });

  it('adds a lift from the catalog and removes one', async () => {
    show();
    fireEvent.press(await screen.findByRole('radio', { name: /Enter manually/ }));
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    // The picker lists the whole catalog, so it stays folded until asked for.
    expect(screen.queryByLabelText('Search lifts')).toBeNull();
    press('Add a lift');
    fireEvent.changeText(screen.getByLabelText('Search lifts'), 'front');
    fireEvent.press(await screen.findByRole('button', { name: 'Front Squat' }));
    expect(await screen.findByLabelText('Front Squat weight (lb)')).toBeTruthy();
    // It folds again once a lift is added, and opens empty the next time.
    expect(screen.queryByLabelText('Search lifts')).toBeNull();
    press('Add a lift');
    expect(screen.getByLabelText('Search lifts').props.value).toBe('');
    press('Cancel adding a lift');
    expect(screen.queryByLabelText('Search lifts')).toBeNull();
    press('Remove Front Squat');
    expect(screen.queryByLabelText('Front Squat weight (lb)')).toBeNull();
  });

  it('says why Next is off until every lift has a weight and reps', async () => {
    show();
    await screen.findByText('Step 1 of 4: Choose Method');
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    const why = 'Enter a weight and reps for every lift, or remove the ones you won’t train, to go on.';
    expect(screen.getByText(why)).toBeTruthy();
    fillLifts('100', '5');
    expect(screen.queryByText(why)).toBeNull();
  });

  it('says so and stays when the program can’t be started', async () => {
    switchFails = true;
    show();
    await screen.findByText('Step 1 of 4: Choose Method');
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    fillLifts('100', '5');
    press('Next');
    press('Start My Program');
    expect(await screen.findByText('Failed to start your program. Please try again.')).toBeTruthy();
    expect(screen.getByText('Step 4 of 4: Confirm Maxes')).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
    expect(sent().some((c) => c.call.startsWith('PATCH'))).toBe(false);
  });

  it('opens the web’s Get Started to import a file', async () => {
    show();
    fireEvent.press(await screen.findByRole('radio', { name: /Import from a file/ }));
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    fireEvent.press(screen.getByRole('link', { name: 'Import on the web' }));
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(expect.stringContaining(`to=${encodeURIComponent('/onboarding')}`)));
  });

  it('offers every catalog lift when the lifter’s own can’t be read', async () => {
    catalogFails = true;
    show();
    expect(await screen.findByText('Step 1 of 4: Choose Method')).toBeTruthy();
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    // Not among the lifter's own lifts the read would return: only the fallback offers it.
    press('Add a lift');
    fireEvent.changeText(screen.getByLabelText('Search lifts'), 'romanian');
    expect(await screen.findByRole('button', { name: 'Romanian Deadlift' })).toBeTruthy();
  });

  it('offers only the lifter’s own lifts when they can be read', async () => {
    show();
    await screen.findByText('Step 1 of 4: Choose Method');
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    press('Add a lift');
    fireEvent.changeText(screen.getByLabelText('Search lifts'), 'romanian');
    await screen.findByLabelText('Search lifts');
    expect(screen.queryByRole('button', { name: 'Romanian Deadlift' })).toBeNull();
  });

  it('says so when the maxes don’t save, and saves them again without starting the program again', async () => {
    saveFails = true;
    show();
    await toConfirm();
    press('Start My Program');
    expect(
      await screen.findByText(
        'Your program started, but your training maxes didn’t save. Try again, or carry on and set them later in Training Maxes.',
      ),
    ).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
    saveFails = false;
    press('Save my maxes');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(sent().filter((c) => c.call.endsWith('/switch'))).toHaveLength(1);
    expect(sent().filter((c) => c.call.startsWith('PATCH'))).toHaveLength(2);
  });

  it('lets the lifter carry on when the maxes don’t save', async () => {
    saveFails = true;
    show();
    await toConfirm();
    press('Start My Program');
    fireEvent.press(await screen.findByRole('button', { name: 'Carry on without them' }));
    expect(router.replace).toHaveBeenCalledWith('/');
  });

  it('starts the program once however quickly Start is pressed twice', async () => {
    show();
    await toConfirm();
    const start = screen.getByRole('button', { name: 'Start My Program' });
    // Both taps land before a render can disable the button.
    act(() => {
      fireEvent.press(start);
      fireEvent.press(start);
    });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(sent().filter((c) => c.call.endsWith('/switch'))).toHaveLength(1);
  });
});

// spec: use-case-25
describe('who Get Started is for (#1550)', () => {
  it('sends a lifter with a macrocycle under way to Today', async () => {
    dashboard = { macrocycleNum: 2 };
    show();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(screen.queryByText(/Step 1 of 4/)).toBeNull();
  });

  it('sends a lifter with training maxes to Programs, to start the next macrocycle', async () => {
    maxes = [{ lift: 'Squat', weight: 225, unit: 'lbs', dateUpdated: '2026-12-01' }];
    show();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/programs'));
    expect(screen.queryByText(/Step 1 of 4/)).toBeNull();
  });

  it('checks again on coming back from the browser, where the lifter may have imported maxes', async () => {
    jest.spyOn(AppState, 'addEventListener');
    show();
    fireEvent.press(await screen.findByRole('radio', { name: /Import from a file/ }));
    fireEvent.press(screen.getByRole('link', { name: 'Import on the web' }));
    maxes = [{ lift: 'Squat', weight: 225, unit: 'lbs', dateUpdated: '2026-12-01' }];
    act(() => tell('background'));
    act(() => tell('active'));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/programs'));
  });

  it('shows Retry when the app comes back before the first check ends and the second fails', async () => {
    jest.spyOn(AppState, 'addEventListener');
    // Hold the first check's dashboard read open until the app has been away and back.
    const mockFetch = global.fetch;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
      if (first && String(input).endsWith('/macrocycles/current')) {
        first = false;
        await held;
      }
      return mockFetch(input as RequestInfo, init);
    }) as typeof fetch;
    show();
    await waitFor(() => expect(first).toBe(false));
    // Away and back while the first check is still out: it goes stale, and the second fails.
    readsFail = true;
    act(() => tell('background'));
    act(() => tell('active'));
    release();
    expect(
      await screen.findByText('Couldn’t check whether you’ve started a program. Check your connection and try again.'),
    ).toBeTruthy();
  });

  it('keeps Save my maxes on coming back to the app after the program started', async () => {
    jest.spyOn(AppState, 'addEventListener');
    saveFails = true;
    show();
    await toConfirm();
    press('Start My Program');
    await screen.findByRole('button', { name: 'Save my maxes' });
    // The switch made a macrocycle, which the check would send to Today.
    dashboard = { macrocycleNum: 1 };
    act(() => tell('background'));
    act(() => tell('active'));
    await act(async () => {});
    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save my maxes' })).toBeTruthy();
  });

  it('keeps the lift catalog it holds on coming back to the app', async () => {
    jest.spyOn(AppState, 'addEventListener');
    show();
    await screen.findByText('Step 1 of 4: Choose Method');
    const catalogReads = () => sent().filter((c) => c.call.endsWith('/lifts')).length;
    const before = catalogReads();
    act(() => tell('background'));
    act(() => tell('active'));
    await waitFor(() => expect(sent().filter((c) => c.call.endsWith('/macrocycles/current')).length).toBeGreaterThan(1));
    expect(catalogReads()).toBe(before);
  });

  it('removes the lift whose Remove was pressed, however quickly two are pressed', async () => {
    show();
    fireEvent.press(await screen.findByRole('radio', { name: /Enter manually/ }));
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    const removeFirst = screen.getAllByRole('button', { name: /^Remove / })[0];
    const first = String(removeFirst.props.accessibilityLabel ?? '').replace(/^Remove /, '');
    const lifts = screen.getAllByRole('button', { name: /^Remove / }).length;
    // Both presses land before the re-render, on the same row's handler.
    act(() => {
      fireEvent.press(removeFirst);
      fireEvent.press(removeFirst);
    });
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(lifts - 1);
    expect(screen.queryByRole('button', { name: `Remove ${first}` })).toBeNull();
  });

  // spec: requirement-339
  it('puts a removed lift back in its place with its entries on Undo (#3322)', async () => {
    show();
    await screen.findByText('Step 1 of 4: Choose Method');
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    const order = () => screen.getAllByLabelText(/ weight \(/).map((field) => field.props.accessibilityLabel as string);
    const before = order();
    const second = String(screen.getAllByRole('button', { name: /^Remove / })[1]?.props.accessibilityLabel).replace(/^Remove /, '');
    fireEvent.changeText(screen.getByLabelText(new RegExp(`^${second} weight`)), '185');
    fireEvent.changeText(screen.getByLabelText(`${second} reps`), '4');

    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
    press(`Remove ${second}`);
    expect(screen.queryByLabelText(`${second} reps`)).toBeNull();
    expect(screen.getByText(`Removed ${second}.`)).toBeTruthy();
    // The pressed button is gone, so a screen reader moves to Undo, then back to the lift.
    expect(focus).toHaveBeenLastCalledWith(expect.anything(), 'focus');
    focus.mockClear();
    press('Undo');
    expect(focus).toHaveBeenCalledTimes(1);
    expect(order()).toEqual(before);
    expect(screen.getByLabelText(new RegExp(`^${second} weight`)).props.value).toBe('185');
    expect(screen.getByLabelText(`${second} reps`).props.value).toBe('4');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();

    // Undo lasts only until the next change.
    press(`Remove ${second}`);
    fillLifts('100', '5');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  // spec: requirement-339
  it('asks the lifter to check an implausible entry, and still lets them go on (#3322)', async () => {
    show();
    await screen.findByText('Step 1 of 4: Choose Method');
    press('Next');
    fireEvent.press(screen.getByRole('radio', { name: /Javorek Barbell Complexes/ }));
    press('Next');
    fillLifts('100', '5');
    const [first] = screen.getAllByLabelText(/ weight \(/);
    if (!first) throw new Error('no lift rows');
    fireEvent.changeText(first, '2255');
    expect(screen.getByText('Check this weight: 2255 lb is more than almost anyone lifts.')).toBeTruthy();
    const [reps] = screen.getAllByLabelText(/ reps$/);
    if (!reps) throw new Error('no reps fields');
    fireEvent.changeText(first, '100');
    fireEvent.changeText(reps, '45');
    expect(screen.getByText('Check these reps: 45 is too many to estimate a max from.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' }).props.accessibilityState).not.toMatchObject({ disabled: true });
  });

  it('shows Retry, never the flow, when the check fails', async () => {
    readsFail = true;
    show();
    expect(
      await screen.findByText('Couldn’t check whether you’ve started a program. Check your connection and try again.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Step 1 of 4/)).toBeNull();
    readsFail = false;
    press('Retry');
    expect(await screen.findByText('Step 1 of 4: Choose Method')).toBeTruthy();
  });
});
