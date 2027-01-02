import { localToday } from '@lifting-logbook/core';
import type { LiftMetadataResponse, LiftModificationResponse, WorkoutResponse } from '@lifting-logbook/types';
import { emptyLiftMetadata } from '@lifting-logbook/view-models';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import EditLiftScreen from './app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/edit/[lift]';
import ManageLiftsScreen from './app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/index';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

const PROGRAM = '5-3-1';
const OLD_LINK = 'https://old.example/a';

/** How the next `PATCH /lifts/{lift}/metadata` answers. */
let patchAnswer: 'ok' | 'refuse' | 'offline';
let rows: LiftMetadataResponse[];
let modification: LiftModificationResponse;
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** The writes sent, in order: method, path and body. */
const writes = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.filter(([, init]) => init?.method !== undefined && init.method !== 'GET')
    .map(([url, init]) => ({
      method: init?.method,
      path: decodeURIComponent(String(url).replace(/^.*\/v1/, '')),
      body: JSON.parse(String(init?.body)),
    }));

beforeEach(() => {
  patchAnswer = 'ok';
  rows = [
    { ...emptyLiftMetadata('Bench Press'), substitutions: ['Dips'], demoUrl: OLD_LINK },
    // The lift's catalog id, with a link of its own, which a changed link clears (#2293).
    { ...emptyLiftMetadata('bench-press'), demoUrl: 'https://old.example/b' },
  ];
  modification = {
    id: 'm-1',
    lift: 'bench-press',
    name: 'Paused',
    description: '',
    maxMode: 'none',
    takesAmount: false,
    defaultAmount: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/body-weight/latest')) return new Response(null, { status: 204 });
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: PROGRAM, unit: 'lbs', defaultProgression: null, defaultWeightIncrement: null });
    if (url.includes('/lifts/custom')) return json([{ id: 'c-1', name: 'Yoke Walk', isCustom: true, createdAt: '2026-01-01' }]);
    if (url.includes('/modification-maxes/')) return json({ modificationId: 'm-1', weight: JSON.parse(String(init?.body)).weight });
    if (url.endsWith(`/programs/${PROGRAM}/modification-maxes`)) return json([]);
    if (url.includes('/lifts/modifications/m-1')) {
      modification = { ...modification, ...JSON.parse(String(init?.body)) };
      return json(modification);
    }
    if (url.includes('/lifts/modifications?')) return json([modification]);
    if (url.endsWith('/lifts/metadata')) return json(rows);
    if (method === 'PATCH' && url.endsWith('/metadata')) {
      if (patchAnswer === 'offline') throw new TypeError('Network request failed');
      if (patchAnswer === 'refuse') return json({ statusCode: 400, code: 'bad-request', message: 'demoUrl must use https.' }, 400);
      return json({ ...emptyLiftMetadata('x'), ...JSON.parse(String(init?.body)) });
    }
    if (url.endsWith(`/programs/${PROGRAM}/workouts/2`)) {
      const workout: WorkoutResponse = {
        program: PROGRAM,
        macrocycleNum: 1,
        macrocycleId: 'mc-1',
        workoutNum: 2,
        week: 1,
        offset: 2,
        date: localToday(),
        skipped: false,
        lifts: [
          { lift: 'Bench Press', sets: [], planned: true },
          { lift: 'c-1', sets: [], planned: true },
        ],
      } as WorkoutResponse;
      return json(workout);
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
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
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/index': ManageLiftsScreen,
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/edit/[lift]': EditLiftScreen,
};

/** Opens Manage Lifts, then the editor for Bench Press through its Edit button. */
async function openEditor() {
  const router = renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2/manage-lifts' });
  fireEvent.press(await screen.findByRole('button', { name: 'Edit Bench Press' }));
  await screen.findByText('Source: Built-in defaults.');
  return router;
}

// spec: requirement-360
describe('the phone’s lift editor (#3523)', () => {
  it('saves the web’s PATCH, clears the link under the lift’s other name, and goes back saying so', async () => {
    const router = await openEditor();
    // The form starts from the lift's own row and its link.
    expect(screen.getByText('Dips')).toBeTruthy();
    expect(screen.getByLabelText('Your how-to video link (optional)').props.value).toBe(OLD_LINK);

    fireEvent.press(screen.getByRole('togglebutton', { name: 'Primary Muscles: Lats' }));
    expect(screen.getByText('Source: Your own.')).toBeTruthy();
    fireEvent.press(screen.getByRole('switch', { name: 'Foundational lift' }));
    // Substitutions match any spelling, and show the one that matched, as on the web.
    fireEvent.changeText(screen.getByLabelText('Add a substitution, search by name'), 'RDL');
    fireEvent.press(screen.getByRole('button', { name: 'Romanian Deadlift (RDL)' }));
    fireEvent.changeText(screen.getByLabelText('Your how-to video link (optional)'), ' new.example/v ');
    fireEvent.press(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(router.getPathname()).toBe('/macrocycle/1/workout/2/manage-lifts'));
    expect(await screen.findByText('Saved Bench Press’s settings.')).toBeTruthy();
    expect(writes()).toEqual([
      {
        method: 'PATCH',
        path: '/lifts/Bench Press/metadata',
        body: {
          muscleGroups: ['Chest', 'Lats'],
          secondaryMuscleGroups: ['Triceps', 'Front Delts'],
          substitutions: ['Dips', 'Romanian Deadlift'],
          foundational: true,
          progression: null,
          progressionIncrement: null,
          repsLow: null,
          repsHigh: null,
          demoUrl: 'https://new.example/v',
        },
      },
      { method: 'PATCH', path: '/lifts/bench-press/metadata', body: { demoUrl: null } },
    ]);
  });

  it('sends muscles equal to the defaults empty, and leaves other names’ links alone when the link is unchanged', async () => {
    await openEditor();
    fireEvent.press(screen.getByRole('button', { name: 'Remove Dips' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Saved Bench Press’s settings.')).toBeTruthy();
    expect(writes()).toEqual([
      {
        method: 'PATCH',
        path: '/lifts/Bench Press/metadata',
        body: expect.objectContaining({ muscleGroups: [], secondaryMuscleGroups: [], substitutions: [], demoUrl: OLD_LINK }),
      },
    ]);
  });

  it('shows the API’s reason on the link for a refused save, and a retry message otherwise', async () => {
    await openEditor();
    patchAnswer = 'refuse';
    fireEvent.changeText(screen.getByLabelText('Your how-to video link (optional)'), 'http://x.example');
    fireEvent.press(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('demoUrl must use https.')).toBeTruthy();
    patchAnswer = 'offline';
    fireEvent.press(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Failed to save. Please try again.')).toBeTruthy();
  });

  it('checks the progression before saving', async () => {
    await openEditor();
    fireEvent.press(screen.getByRole('button', { name: 'Progression: Use my default progression' }));
    fireEvent.press(await screen.findByRole('radio', { name: 'Double: work up a rep range, then add weight' }));
    fireEvent.changeText(screen.getByLabelText('Rep range bottom'), '12');
    fireEvent.changeText(screen.getByLabelText('Rep range top'), '8');
    fireEvent.press(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('Reset sets the defaults rather than the stored values', async () => {
    await openEditor();
    fireEvent.press(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(screen.queryByText('Dips')).toBeNull();
    expect(screen.getByLabelText('Your how-to video link (optional)').props.value).toBe('');
  });

  it('saves a modification on its own, with only what changed, then its own max', async () => {
    await openEditor();
    fireEvent.changeText(await screen.findByLabelText('Paused: name'), 'Long pause');
    fireEvent.press(screen.getByRole('button', { name: 'Max: Plans from the lift\'s max and moves no max' }));
    fireEvent.press(await screen.findByRole('radio', { name: 'Plans from and moves its own max' }));
    fireEvent.changeText(screen.getByLabelText('Paused: own max in pounds'), '185');
    fireEvent.press(screen.getByRole('button', { name: 'Save Paused' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'PATCH', path: '/lifts/modifications/m-1', body: { name: 'Long pause', maxMode: 'own' } },
      { method: 'PUT', path: `/programs/${PROGRAM}/modification-maxes/m-1`, body: { weight: 185 } },
    ]);
  });

  it('sends one save for a quick double tap, on the form and on a modification (review of #3547)', async () => {
    await openEditor();
    const save = screen.getByRole('button', { name: 'Save Changes' });
    fireEvent.press(save);
    fireEvent.press(save);
    expect(await screen.findByText('Saved Bench Press’s settings.')).toBeTruthy();
    expect(writes().filter((w) => w.path === '/lifts/Bench Press/metadata')).toHaveLength(1);
  });

  it('sends one modification save for a quick double tap', async () => {
    await openEditor();
    fireEvent.changeText(await screen.findByLabelText('Paused: name'), 'Long pause');
    const save = screen.getByRole('button', { name: 'Save Paused' });
    fireEvent.press(save);
    fireEvent.press(save);
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(writes()).toHaveLength(1);
  });

  it('shows a progression error as the form’s alert after the link was refused', async () => {
    await openEditor();
    patchAnswer = 'refuse';
    fireEvent.changeText(screen.getByLabelText('Your how-to video link (optional)'), 'http://x.example');
    fireEvent.press(screen.getByRole('button', { name: 'Save Changes' }));
    await screen.findByText('demoUrl must use https.');
    fireEvent.press(screen.getByRole('button', { name: 'Progression: Use my default progression' }));
    fireEvent.press(await screen.findByRole('radio', { name: 'Double: work up a rep range, then add weight' }));
    fireEvent.changeText(screen.getByLabelText('Rep range bottom'), '12');
    fireEvent.changeText(screen.getByLabelText('Rep range top'), '8');
    fireEvent.press(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.queryByText('demoUrl must use https.')).toBeNull();
  });

  it('shows a muscle the other list has as disabled, and frees it when that list lets go (usability test)', async () => {
    await openEditor();
    const inSecondary = screen.getByRole('togglebutton', { name: 'Primary Muscles: Triceps, in Secondary Muscles' });
    expect(inSecondary.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Secondary Muscles (count ½): Triceps' }));
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Primary Muscles: Triceps' }));
    expect(screen.getByRole('togglebutton', { name: 'Primary Muscles: Triceps' }).props.accessibilityState).toMatchObject({
      checked: true,
    });
  });

  it('clears a refused link’s message once the link is edited (usability test)', async () => {
    await openEditor();
    patchAnswer = 'refuse';
    fireEvent.changeText(screen.getByLabelText('Your how-to video link (optional)'), 'http://x.example');
    fireEvent.press(screen.getByRole('button', { name: 'Save Changes' }));
    await screen.findByText('demoUrl must use https.');
    fireEvent.changeText(screen.getByLabelText('Your how-to video link (optional)'), '');
    expect(screen.queryByText('demoUrl must use https.')).toBeNull();
  });

  it('matches each word of a substitution search against any spelling', async () => {
    await openEditor();
    fireEvent.changeText(screen.getByLabelText('Add a substitution, search by name'), 'deadlift romanian');
    expect(screen.getByRole('button', { name: 'Romanian Deadlift' })).toBeTruthy();
  });

  it('has no editor for a workout number the web would refuse', async () => {
    renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/x/manage-lifts/edit/Bench%20Press' });
    expect(await screen.findByText('Workout x doesn’t plan a lift called “Bench Press”.')).toBeTruthy();
  });

  it('says so for a lift the workout doesn’t plan', async () => {
    renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2/manage-lifts/edit/Dips' });
    expect(await screen.findByText('Workout 2 doesn’t plan a lift called “Dips”.')).toBeTruthy();
  });
});
