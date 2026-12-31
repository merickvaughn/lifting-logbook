import { localToday } from '@lifting-logbook/core';
import type { BodyWeightResponse, StrengthGoalResponse, TrainingMaxResponse } from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import StrengthGoalsScreen from './app/(authed)/settings/strength-goals';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const max = (lift: string, weight: number): TrainingMaxResponse =>
  ({ lift, weight, unit: 'lbs', dateUpdated: '2026-12-01' }) as TrainingMaxResponse;
const relative = (lift: string, ratio: number): StrengthGoalResponse =>
  ({ lift, goalType: 'relative', ratio, unit: 'lbs', updatedAt: '2026-12-01T00:00:00.000Z' }) as StrengthGoalResponse;
const absolute = (lift: string, target: number): StrengthGoalResponse =>
  ({ lift, goalType: 'absolute', target, unit: 'lbs', updatedAt: '2026-12-01T00:00:00.000Z' }) as StrengthGoalResponse;

let maxes: TrainingMaxResponse[];
let goals: StrengthGoalResponse[];
let bodyWeight: BodyWeightResponse | null;
let customLifts: { id: string; name: string }[];
let customLiftsFail: boolean;
let settingsFail: boolean;
let failWrites: boolean;
/** A goal write by method waits for this, when set, so a test can land writes in a chosen order. */
let hold: Partial<Record<'PUT' | 'DELETE', Promise<void>>>;
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** The writes sent, as method, path and body. */
const writes = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET')
    .map(([url, init]) => ({
      method: init?.method,
      path: String(url).replace(/^.*\/v1/, ''),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }));

const reads = (suffix: string) =>
  jest.mocked(global.fetch).mock.calls.filter(([url, init]) => (init?.method ?? 'GET') === 'GET' && String(url).endsWith(suffix)).length;

beforeEach(() => {
  resetClerk();
  maxes = [max('Squat', 300)];
  goals = [relative('Squat', 1.5)];
  bodyWeight = { date: '2026-12-20', weight: 200, unit: 'lbs' } as BodyWeightResponse;
  customLifts = [];
  customLiftsFail = false;
  settingsFail = false;
  failWrites = false;
  hold = {};
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (method !== 'GET' && failWrites) return json({ code: 'internal-error', message: 'x' }, 500);
    if (url.endsWith('/users/me/settings')) {
      return settingsFail ? json({ code: 'internal-error', message: 'x' }, 500) : json({ activeProgram: '5-3-1', unit: 'lbs' });
    }
    if (url.endsWith('/programs/5-3-1/training-maxes')) return json(maxes);
    if (url.endsWith('/programs/5-3-1/strength-goals')) return json(goals);
    const goalLift = /\/strength-goals\/([^/?]+)$/.exec(url)?.[1];
    if (goalLift && (method === 'PUT' || method === 'DELETE')) await hold[method];
    if (goalLift && method === 'PUT') {
      const saved = { ...JSON.parse(String(init?.body)), lift: decodeURIComponent(goalLift), updatedAt: '2026-12-27T00:00:00.000Z' };
      return json(saved);
    }
    if (goalLift && method === 'DELETE') return new Response(null, { status: 204 });
    if (url.endsWith('/body-weight/latest')) return bodyWeight ? json(bodyWeight) : json({ code: 'not-found', message: 'x' }, 404);
    if (/\/body-weight\/\d{4}-\d{2}-\d{2}$/.test(url) && method === 'PUT') return new Response(null, { status: 204 });
    if (url.includes('/lifts/custom')) {
      return customLiftsFail ? json({ code: 'internal-error', message: 'x' }, 500) : json(customLifts);
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function show() {
  route();
  await screen.findByTestId('body-weight-card');
}

const card = (lift: string) => within(screen.getByTestId(`goal-card-${lift}`));

// spec: requirement-292
describe('Settings → Strength Goals (#3165)', () => {
  it('shows each part in the web’s order under a "Strength Goals" header', async () => {
    goals = [relative('Squat', 1.5), absolute('Deadlift', 500)];
    await show();
    const headings = screen.getAllByRole('header').map((h) => h.props.children as string);
    expect(headings).toEqual(['Body Weight', 'Lift Goals', 'Other Goals']);
    const titles = screen.root.findAll(
      (n: { type: unknown; props: Record<string, unknown> }) =>
        String(n.type) === 'RNSScreenStackHeaderConfig' && n.props.title === 'Strength Goals',
    );
    expect(titles.length).toBeGreaterThan(0);
    expect(screen.getByText('200 lbs on 2026-12-20')).toBeTruthy();
    expect(card('Squat').getByText('Current max: 300 lbs')).toBeTruthy();
    expect(card('Squat').getByText('100% of goal (1.5× BW)')).toBeTruthy();
  });

  it('saves either goal type with the web’s PUT body, and a non-positive value saves nothing', async () => {
    goals = [];
    await show();
    const squat = card('Squat');
    expect(squat.queryByRole('button', { name: 'Remove goal for Squat' })).toBeNull();

    fireEvent.changeText(squat.getByLabelText('Body weight ratio for Squat'), '0');
    fireEvent.press(squat.getByRole('button', { name: 'Save goal for Squat' }));
    expect(await squat.findByText('Enter a positive ratio (e.g. 1.75)')).toBeTruthy();
    expect(writes()).toEqual([]);

    fireEvent.changeText(squat.getByLabelText('Body weight ratio for Squat'), '1.75');
    expect(squat.getByText('= 350 lbs')).toBeTruthy();
    fireEvent.press(squat.getByRole('button', { name: 'Save goal for Squat' }));
    expect(await squat.findByText('Goal saved.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'PUT', path: '/programs/5-3-1/strength-goals/Squat', body: { goalType: 'relative', ratio: 1.75, unit: 'lbs' } },
    ]);
    expect(squat.getByRole('button', { name: 'Remove goal for Squat' })).toBeTruthy();

    fireEvent.press(squat.getByRole('tab', { name: 'Absolute' }));
    fireEvent.changeText(squat.getByLabelText('Target weight for Squat'), '-5');
    fireEvent.press(squat.getByRole('button', { name: 'Save goal for Squat' }));
    expect(await squat.findByText('Enter a positive target weight')).toBeTruthy();
    expect(writes()).toHaveLength(1);

    fireEvent.changeText(squat.getByLabelText('Target weight for Squat'), '140');
    fireEvent.press(squat.getByRole('tab', { name: 'kg' }));
    fireEvent.press(squat.getByRole('button', { name: 'Save goal for Squat' }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]).toEqual({
      method: 'PUT',
      path: '/programs/5-3-1/strength-goals/Squat',
      body: { goalType: 'absolute', target: 140, unit: 'kg' },
    });
  });

  it('reads a comma decimal as a point', async () => {
    await show();
    fireEvent.changeText(card('Squat').getByLabelText('Body weight ratio for Squat'), '1,75');
    fireEvent.press(card('Squat').getByRole('button', { name: 'Save goal for Squat' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]?.body).toEqual({ goalType: 'relative', ratio: 1.75, unit: 'lbs' });
  });

  it('saves under the goal’s stored spelling and updates every card that reaches it (#1135)', async () => {
    maxes = [max('Bench Press', 200), max('bench-press', 210)];
    goals = [relative('bench-press', 1)];
    await show();
    // The two spellings read differently, so the cards don't share a name.
    fireEvent.changeText(card('Bench Press').getByLabelText('Body weight ratio for Bench Press'), '1.25');
    fireEvent.press(card('Bench Press').getByRole('button', { name: 'Save goal for Bench Press' }));
    expect(await card('Bench Press').findByText('Goal saved.')).toBeTruthy();
    expect(writes().map((w) => w.path)).toEqual(['/programs/5-3-1/strength-goals/bench-press']);
    expect(card('bench-press').getByLabelText('Body weight ratio for bench-press').props.value).toBe('1.25');
  });

  it('removes a card’s goal, and the card then shows another goal its lift reaches', async () => {
    maxes = [max('Bench Press', 200)];
    goals = [relative('Bench Press', 1.5), absolute('bench-press', 300)];
    await show();
    expect(within(screen.getByTestId('other-goals-card')).getByText('Goal: 300 lbs')).toBeTruthy();

    fireEvent.press(card('Bench Press').getByRole('button', { name: 'Remove goal for Bench Press' }));
    expect(await card('Bench Press').findByText('Goal removed.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'DELETE', path: '/programs/5-3-1/strength-goals/Bench%20Press', body: undefined }]);
    expect(card('Bench Press').getByLabelText('Target weight for Bench Press').props.value).toBe('300');
    expect(screen.queryByTestId('other-goals-card')).toBeNull();
    // The goal it shows now is stored, so it can be removed in turn.
    fireEvent.press(card('Bench Press').getByRole('button', { name: 'Remove goal for Bench Press' }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]?.path).toBe('/programs/5-3-1/strength-goals/bench-press');
    await waitFor(() => expect(card('Bench Press').queryByRole('button', { name: 'Remove goal for Bench Press' }) === null).toBe(true));
  });

  it('removes a goal no card reaches from Other goals, and says so when that fails', async () => {
    goals = [relative('Squat', 1.5), absolute('Deadlift', 500), absolute('Front Squat', 250)];
    await show();
    const other = within(screen.getByTestId('other-goals-card'));
    expect(other.getByText(/These goals have no card above/)).toBeTruthy();

    failWrites = true;
    fireEvent.press(other.getByRole('button', { name: 'Remove goal for Front Squat' }));
    expect(await other.findByText('Remove failed')).toBeTruthy();

    failWrites = false;
    fireEvent.press(other.getByRole('button', { name: 'Remove goal for Deadlift' }));
    await waitFor(() => expect(other.queryByText('Goal: 500 lbs') === null).toBe(true));
    expect(writes().at(-1)).toEqual({ method: 'DELETE', path: '/programs/5-3-1/strength-goals/Deadlift', body: undefined });
    expect(other.getByText('Goal: 250 lbs')).toBeTruthy();
  });

  it('a removal landing during a save leaves no card with the old values (#3191 review)', async () => {
    maxes = [max('Bench Press', 200), max('bench-press', 210)];
    goals = [relative('Bench Press', 1.5), absolute('bench-press', 300)];
    await show();
    let release = () => {};
    hold.PUT = new Promise((resolve) => (release = resolve));
    fireEvent.changeText(card('Bench Press').getByLabelText('Body weight ratio for Bench Press'), '2');
    fireEvent.press(card('Bench Press').getByRole('button', { name: 'Save goal for Bench Press' }));
    // While the save runs, removing the other spelling's goal moves its card onto the goal being saved.
    fireEvent.press(card('bench-press').getByRole('button', { name: 'Remove goal for bench-press' }));
    expect(await card('bench-press').findByText('Goal removed.')).toBeTruthy();
    expect(card('bench-press').getByLabelText('Body weight ratio for bench-press').props.value).toBe('1.5');

    await act(async () => release());
    expect(await card('Bench Press').findByText('Goal saved.')).toBeTruthy();
    // Saving it now sends the saved ratio, not the old one.
    expect(card('bench-press').getByLabelText('Body weight ratio for bench-press').props.value).toBe('2');
  });

  it('while a card removes a goal, Other goals’ Remove waits, and the other way round (#3191 review)', async () => {
    // Either removal landing first could leave a card showing a goal the other just deleted.
    goals = [relative('Squat', 1.5), absolute('Deadlift', 500), absolute('Front Squat', 250)];
    await show();
    const other = () => within(screen.getByTestId('other-goals-card'));
    let release = () => {};

    hold.DELETE = new Promise((resolve) => (release = resolve));
    fireEvent.press(other().getByRole('button', { name: 'Remove goal for Deadlift' }));
    await waitFor(() => expect(card('Squat').getByRole('button', { name: 'Remove goal for Squat' })).toBeDisabled());
    expect(card('Squat').getByRole('button', { name: 'Save goal for Squat' })).toBeDisabled();
    await act(async () => release());
    await waitFor(() => expect(card('Squat').getByRole('button', { name: 'Remove goal for Squat' })).toBeEnabled());

    hold.DELETE = new Promise((resolve) => (release = resolve));
    fireEvent.press(card('Squat').getByRole('button', { name: 'Remove goal for Squat' }));
    await waitFor(() => expect(other().getByRole('button', { name: 'Remove goal for Front Squat' })).toBeDisabled());
    await act(async () => release());
    expect(await card('Squat').findByText('Goal removed.')).toBeTruthy();
    expect(other().getByRole('button', { name: 'Remove goal for Front Squat' })).toBeEnabled();
  });

  it('reads again when shown again, so a max added in Training Maxes brings its card (#3191 review)', async () => {
    maxes = [];
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Go to Training Maxes' }));
    expect(await screen.findByTestId('training-maxes-screen')).toBeTruthy();
    maxes = [max('Squat', 300)];
    act(() => router.back());
    expect(await screen.findByTestId('goal-card-Squat')).toBeTruthy();
    // 300 against 1.5 × 200 = 300.
    expect(card('Squat').getByText('100% of goal (1.5× BW)')).toBeTruthy();
  });

  it('records today’s body weight in the lifter’s unit, and progress uses it', async () => {
    await show();
    const bw = within(screen.getByTestId('body-weight-card'));
    fireEvent.press(bw.getByRole('button', { name: 'Record new weight' }));
    expect(bw.getByLabelText('Body weight (lbs)').props.value).toBe('200');
    // Typing replaces the shown weight rather than adding to it (180 became 1800 on the emulator).
    expect(bw.getByLabelText('Body weight (lbs)').props.selectTextOnFocus).toBe(true);
    // The latest weigh-in is from another day, so a save doesn't replace it.
    expect(bw.queryByText(/Saving replaces it/)).toBeNull();

    fireEvent.changeText(bw.getByLabelText('Body weight (lbs)'), '0');
    fireEvent.press(bw.getByRole('button', { name: 'Save body weight' }));
    expect(await bw.findByText('Enter a positive number')).toBeTruthy();
    expect(writes()).toEqual([]);

    fireEvent.changeText(bw.getByLabelText('Body weight (lbs)'), '250');
    fireEvent.press(bw.getByRole('button', { name: 'Save body weight' }));
    expect(await bw.findByText(`250 lbs on ${localToday()}`)).toBeTruthy();
    expect(writes()).toEqual([{ method: 'PUT', path: `/body-weight/${localToday()}`, body: { weight: 250, unit: 'lbs' } }]);
    // 300 against 1.5 × 250 = 375.
    expect(card('Squat').getByText('80% of goal (1.5× BW)')).toBeTruthy();
    expect(card('Squat').getByText('= 375 lbs')).toBeTruthy();
  });

  it('says a save replaces a weight recorded today', async () => {
    bodyWeight = { date: localToday(), weight: 200, unit: 'lbs' } as BodyWeightResponse;
    await show();
    const bw = within(screen.getByTestId('body-weight-card'));
    fireEvent.press(bw.getByRole('button', { name: 'Record new weight' }));
    expect(bw.getByText('You recorded a weight today. Saving replaces it.')).toBeTruthy();
  });

  it('with no maxes yet, says a goal needs one and opens Training Maxes', async () => {
    maxes = [];
    await show();
    expect(screen.getByText('A lift needs a training max before it can have a goal.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Go to Training Maxes' }));
    expect(await screen.findByTestId('training-maxes-screen')).toBeTruthy();
  });

  it('says "Save failed" when the body weight can’t be saved, and shows none without a weigh-in', async () => {
    bodyWeight = null;
    await show();
    const bw = within(screen.getByTestId('body-weight-card'));
    expect(bw.getByText('No weight recorded')).toBeTruthy();
    // Without a body weight there is no progress to show.
    expect(card('Squat').queryByText(/% of goal/)).toBeNull();
    failWrites = true;
    fireEvent.press(bw.getByRole('button', { name: 'Record new weight' }));
    fireEvent.changeText(bw.getByLabelText('Body weight (lbs)'), '180');
    fireEvent.press(bw.getByRole('button', { name: 'Save body weight' }));
    expect(await bw.findByText('Save failed')).toBeTruthy();
  });

  it('labels a custom lift by its id when the names can’t be read', async () => {
    maxes = [max('c1', 400)];
    goals = [];
    customLifts = [{ id: 'c1', name: 'Yoke Walk' }];
    customLiftsFail = true;
    await show();
    expect(screen.getByTestId('goal-card-c1')).toBeTruthy();
    expect(card('c1').getByLabelText('Body weight ratio for c1')).toBeTruthy();
    expect(screen.queryByText('Yoke Walk')).toBeNull();
  });

  it('names a custom lift’s card by its name', async () => {
    maxes = [max('c1', 400)];
    goals = [];
    customLifts = [{ id: 'c1', name: 'Yoke Walk' }];
    await show();
    expect(card('c1').getByText('Yoke Walk')).toBeTruthy();
  });

  it('shows the load error with a Retry that loads the screen', async () => {
    settingsFail = true;
    route();
    expect(await screen.findByText('Couldn’t load your strength goals. Check your connection and try again.')).toBeTruthy();
    expect(reads('/programs/5-3-1/strength-goals')).toBe(0);
    settingsFail = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('body-weight-card')).toBeTruthy();
    expect(reads('/programs/5-3-1/strength-goals')).toBe(1);
  });
});

function route() {
  renderRouter(
    {
      _layout: RootLayout,
      '(authed)/_layout': { default: AuthedLayout, unstable_settings },
      '(authed)/(tabs)/_layout': TabsLayout,
      '(authed)/(tabs)/index': HomeScreen,
      '(authed)/settings/strength-goals': StrengthGoalsScreen,
      '(authed)/settings/training-maxes': () => <Text testID="training-maxes-screen">Training Maxes</Text>,
    },
    { initialUrl: '/settings/strength-goals' },
  );
}
