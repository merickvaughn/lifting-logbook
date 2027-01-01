import type { UserSettingsResponse } from '@lifting-logbook/types';
import { resolveMidThighDistanceCm } from '@lifting-logbook/types/values';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Appearance } from 'react-native';

import AuthedLayout from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import AppearanceScreen from './app/(authed)/settings/appearance';
import EquipmentScreen from './app/(authed)/settings/equipment';
import ProgressionScreen from './app/(authed)/settings/progression';
import ScheduleScreen from './app/(authed)/settings/schedule';
import UnitsScreen from './app/(authed)/settings/units';
import WeightRoundingScreen from './app/(authed)/settings/weight-rounding';
import RootLayout from './app/_layout';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const SecureStore = require('expo-secure-store') as typeof import('./__mocks__/expo-secure-store');

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings: { initialRouteName: '(tabs)' } },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/settings/units': UnitsScreen,
  '(authed)/settings/weight-rounding': WeightRoundingScreen,
  '(authed)/settings/appearance': AppearanceScreen,
  '(authed)/settings/schedule': ScheduleScreen,
  '(authed)/settings/progression': ProgressionScreen,
  '(authed)/settings/equipment': EquipmentScreen,
};

let settings: UserSettingsResponse;
/** The distance the lifter chose, or null: the API then sends the length unit's default. */
let chosenCm: number | null;
let patches: Record<string, unknown>[];
let failPatch: number | null;
/** When set, a distance save is answered only once `releaseDistance` is called. */
let holdDistance: boolean;
let releaseDistance: () => void;
/** Other requests' bodies, keyed `METHOD path`. */
let sent: { key: string; body: unknown }[];
let equipment: unknown;
let failRedate: boolean;
let failEquipmentRead: boolean;
let failEquipmentSave: boolean;
/** Fails the program read the Equipment count needs. */
let failProgramRead: boolean;
/** When set, any settings save is answered only once `releasePatch` is called. */
let holdPatch: boolean;
let releasePatch: () => void;

const realFetch = global.fetch;
beforeEach(() => {
  holdDistance = false;
  sent = [];
  equipment = null;
  failRedate = false;
  failEquipmentRead = false;
  failEquipmentSave = false;
  failProgramRead = false;
  holdPatch = false;
  settings = { unit: 'lbs', lengthUnit: 'in', defaultWeightIncrement: 5, complianceGoal: 90 } as UserSettingsResponse;
  chosenCm = 15.24;
  patches = [];
  failPatch = null;
  global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
    const json = (body: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
    if (String(input).endsWith('/users/me/settings')) {
      if (init?.method === 'PATCH') {
        if (failPatch) return json({ message: 'Server error' }, failPatch);
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patches.push(body);
        if ('midThighDistanceCm' in body) chosenCm = body.midThighDistanceCm as number | null;
        settings = { ...settings, ...body } as UserSettingsResponse;
        // The API answers a cleared goal with the default, as it reads it (#3339).
        if (body.complianceGoal === null) settings = { ...settings, complianceGoal: 90 };
        if (holdDistance && 'midThighDistanceCm' in body) {
          // Answered later, from the settings as they are then.
          return new Promise<Response>((resolve) => {
            releaseDistance = () => resolve(json({ ...settings, midThighDistanceCm: chosenCm }));
          });
        }
        if (holdPatch) {
          return new Promise<Response>((resolve) => {
            releasePatch = () => resolve(json({ ...settings, midThighDistanceCm: chosenCm }));
          });
        }
      }
      return json({ ...settings, midThighDistanceCm: resolveMidThighDistanceCm(chosenCm, settings.lengthUnit) });
    }
    const path = new URL(String(input)).pathname;
    const key = `${init?.method ?? 'GET'} ${path}`;
    if (init?.body) sent.push({ key, body: JSON.parse(String(init.body)) });
    if (key.endsWith('/macrocycles/current/redate')) {
      return failRedate
        ? json({ message: 'Server error' }, 503)
        : json({ macrocycleNum: 4, scheduled: true, redated: 3, kept: 1, firstDate: '2027-01-04' });
    }
    if (path.endsWith('/equipment')) {
      if (init?.method === 'PUT') {
        if (failEquipmentSave) return json({ message: 'Server error' }, 503);
        equipment = (JSON.parse(String(init.body)) as { equipment: unknown }).equipment;
      } else if (failEquipmentRead) {
        return json({ message: 'Server error' }, 503);
      }
      return json({ equipment });
    }
    if (path.endsWith('/macrocycles/current')) return json({ macrocycleNum: 4 });
    if (path.endsWith('/spec') && failProgramRead) return json({ message: 'Server error' }, 503);
    if (path.endsWith('/spec')) return json([{ lift: 'Squat' }, { lift: 'Deadlift' }, { lift: 'Squat' }, { lift: 'My Carry' }]);
    if (path.endsWith('/lifts/custom')) return json([{ id: 'c1', name: 'My Carry' }]);
    return json({});
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const tab = (name: string) => screen.getByRole('tab', { name });

// spec: requirement-318

describe('Settings → Units (#3179)', () => {
  it('saves both units, the length following the weight until the lifter picks one', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/units' });
    await screen.findByTestId('settings-units');
    fireEvent.press(await screen.findByRole('tab', { name: 'kg' }));
    expect(tab('cm').props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved.');
    expect(patches).toEqual([{ unit: 'kg', lengthUnit: 'cm' }]);
    // The distance is shown again in the new length unit.
    expect(screen.getByLabelText('Distance above the kneecap (cm), 5 to 30').props.value).toBe('15.2');
  });

  it('shows the new unit’s default distance after a unit change when the lifter has none set, as a reopen does', async () => {
    chosenCm = null;
    renderRouter(ROUTES, { initialUrl: '/settings/units' });
    expect((await screen.findByLabelText('Distance above the kneecap (in), 2 to 11.8')).props.value).toBe('6');
    fireEvent.press(tab('kg'));
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved.');
    expect(screen.getByLabelText('Distance above the kneecap (cm), 5 to 30').props.value).toBe('15');
  });

  it('keeps a length unit the lifter picked when the weight unit changes', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/units' });
    fireEvent.press(await screen.findByRole('tab', { name: 'cm' }));
    fireEvent.press(tab('in'));
    fireEvent.press(tab('kg'));
    expect(tab('in').props.accessibilityState).toEqual({ selected: true });
  });

  it('turns down a mid-thigh distance out of range without sending it', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/units' });
    const field = await screen.findByLabelText('Distance above the kneecap (in), 2 to 11.8');
    expect(field.props.value).toBe('6');
    fireEvent.changeText(field, '20');
    fireEvent.press(screen.getByRole('button', { name: 'Save distance' }));
    expect(await screen.findByText('Enter a distance from 2 to 11.8 in.')).toBeTruthy();
    expect(patches).toEqual([]);
  });

  it('saves a mid-thigh distance in centimetres', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/units' });
    fireEvent.changeText(await screen.findByLabelText('Distance above the kneecap (in), 2 to 11.8'), '7');
    fireEvent.press(screen.getByRole('button', { name: 'Save distance' }));
    await screen.findByText('Saved.');
    expect(patches).toEqual([{ midThighDistanceCm: 17.78 }]);
  });

  it('shows a distance saved during a unit change in the unit saved last', async () => {
    holdDistance = true;
    renderRouter(ROUTES, { initialUrl: '/settings/units' });
    fireEvent.changeText(await screen.findByLabelText('Distance above the kneecap (in), 2 to 11.8'), '8');
    fireEvent.press(screen.getByRole('button', { name: 'Save distance' }));
    fireEvent.press(tab('cm'));
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved.');
    act(() => releaseDistance());
    // 8 in is 20.32 cm: shown in cm under the cm label, not as 8.
    await waitFor(() => expect(screen.getByLabelText('Distance above the kneecap (cm), 5 to 30').props.value).toBe('20.3'));
  });

  it('keeps the entry and says so when a save fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failPatch = 503;
    renderRouter(ROUTES, { initialUrl: '/settings/units' });
    const field = await screen.findByLabelText('Distance above the kneecap (in), 2 to 11.8');
    fireEvent.changeText(field, '7');
    fireEvent.press(screen.getByRole('button', { name: 'Save distance' }));
    expect(await screen.findByText('Couldn’t save. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByLabelText('Distance above the kneecap (in), 2 to 11.8').props.value).toBe('7');
  });
});

describe('Settings → Weight Rounding (#3179)', () => {
  it('offers the web’s increments and saves the one chosen', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/weight-rounding' });
    await screen.findByTestId('settings-weight-rounding');
    const options = (await screen.findAllByRole('tab')).map((n) => n.props.accessibilityLabel);
    expect(options).toEqual(['0.625 lb', '1.25 lb', '2.5 lb', '5 lb']);
    expect(tab('5 lb').props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(tab('2.5 lb'));
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved.');
    expect(patches).toEqual([{ defaultWeightIncrement: 2.5 }]);
  });
});

describe('Settings → Appearance (#3179)', () => {
  beforeEach(() => SecureStore.resetSecureStore());

  it('applies the color mode at once and keeps it on the phone', async () => {
    const setColorScheme = jest.spyOn(Appearance, 'setColorScheme');
    renderRouter(ROUTES, { initialUrl: '/settings/appearance' });
    await screen.findByTestId('settings-appearance');
    expect(tab('Auto').props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(tab('Dark'));
    expect(setColorScheme).toHaveBeenLastCalledWith('dark');
    expect(SecureStore.getItem('color-mode')).toBe('dark');
    expect(screen.getByText('Always dark.')).toBeTruthy();
    fireEvent.press(tab('Auto'));
    expect(setColorScheme).toHaveBeenLastCalledWith('unspecified');
    expect(SecureStore.getItem('color-mode')).toBe('auto');
  });

  it('says so when the phone can’t keep the choice', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(Appearance, 'setColorScheme');
    (SecureStore.setItem as jest.Mock).mockImplementationOnce(() => {
      throw new Error('keystore locked');
    });
    renderRouter(ROUTES, { initialUrl: '/settings/appearance' });
    fireEvent.press(await screen.findByRole('tab', { name: 'Light' }));
    expect(await screen.findByText('This phone couldn’t keep the choice, so it will be lost when the app restarts.')).toBeTruthy();
  });

  it('opens on the mode the phone kept', async () => {
    SecureStore.setItem('color-mode', 'light');
    renderRouter(ROUTES, { initialUrl: '/settings/appearance' });
    expect((await screen.findByRole('tab', { name: 'Light' })).props.accessibilityState).toEqual({ selected: true });
  });
});

// spec: requirement-327

describe('Settings → Schedule (#3375)', () => {
  it('saves fixed days and re-dates the current macrocycle from the local day', async () => {
    settings = { ...settings, activeProgram: '5-3-1', workoutSchedule: null } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    await screen.findByTestId('settings-schedule');
    expect(tab('No schedule').props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(tab('Fixed days'));
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Training days, Mon' }));
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Training days, Thu' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save schedule' }));
    expect(
      await screen.findByText('Saved. Re-dated 3 workouts in your current macrocycle, starting Jan 4, 2027.'),
    ).toBeTruthy();
    expect(patches).toEqual([{ workoutSchedule: { type: 'fixed', days: [0, 3] } }]);
    expect(sent.find((r) => r.key.endsWith('/redate'))).toEqual({
      key: 'POST /v1/programs/5-3-1/macrocycles/current/redate',
      body: { today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
    });
  });

  it('refuses a fixed schedule with no day, and an empty rotating week, without sending', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    fireEvent.press(await screen.findByRole('tab', { name: 'Fixed days' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save schedule' }));
    expect(await screen.findByText('Pick at least one day.')).toBeTruthy();
    fireEvent.press(tab('Rotating weeks'));
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Week 1, Tue' }));
    fireEvent.press(screen.getByRole('button', { name: 'Add week' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save schedule' }));
    expect(await screen.findByText('Each week must have at least one day.')).toBeTruthy();
    expect(patches).toEqual([]);
  });

  it('saves rotating weeks, removes a week, and skips re-dating when unticked', async () => {
    settings = {
      ...settings,
      activeProgram: '5-3-1',
      workoutSchedule: { type: 'rotating', weeks: [[0, 2], [1]] },
    } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    expect((await screen.findByRole('togglebutton', { name: 'Week 2, Tue' })).props.accessibilityState).toEqual({ checked: true });
    fireEvent.press(screen.getByRole('button', { name: 'Add week' }));
    fireEvent.press(screen.getByRole('button', { name: 'Remove week 3' }));
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Week 2, Sat' }));
    fireEvent.press(screen.getByRole('checkbox', { name: 'Also re-date the workouts left in my current macrocycle' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save schedule' }));
    await screen.findByText('Saved.');
    expect(patches).toEqual([{ workoutSchedule: { type: 'rotating', weeks: [[0, 2], [1, 5]] } }]);
    expect(sent.some((r) => r.key.endsWith('/redate'))).toBe(false);
  });

  it('offers no re-dating without a current program, and clears the schedule', async () => {
    settings = { ...settings, activeProgram: null, workoutSchedule: { type: 'fixed', days: [1] } } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    fireEvent.press(await screen.findByRole('tab', { name: 'No schedule' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Save schedule' }));
    await screen.findByText('Saved.');
    expect(patches).toEqual([{ workoutSchedule: null }]);
  });

  it('says the schedule is saved when re-dating fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failRedate = true;
    settings = { ...settings, activeProgram: '5-3-1', workoutSchedule: { type: 'fixed', days: [1] } } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    fireEvent.press(await screen.findByRole('button', { name: 'Save schedule' }));
    expect(
      await screen.findByText('Your schedule is saved, but re-dating your current macrocycle failed. Save again to retry.'),
    ).toBeTruthy();
    expect(patches).toHaveLength(1);
  });

  it('keeps the days and says so when the save fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failPatch = 503;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    fireEvent.press(await screen.findByRole('tab', { name: 'Fixed days' }));
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Training days, Wed' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save schedule' }));
    expect(await screen.findByText('Couldn’t save. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByRole('togglebutton', { name: 'Training days, Wed' }).props.accessibilityState).toMatchObject({ checked: true });
  });

  it('locks every control while the save runs, so an edit can’t be overwritten and called saved', async () => {
    holdPatch = true;
    settings = { ...settings, activeProgram: '5-3-1' } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    fireEvent.press(await screen.findByRole('tab', { name: 'Fixed days' }));
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Training days, Wed' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save schedule' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(screen.getByRole('tab', { name: 'Rotating weeks' }).props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByRole('togglebutton', { name: 'Training days, Fri' }).props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByRole('checkbox', { name: 'Also re-date the workouts left in my current macrocycle' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    releasePatch();
    await screen.findByText(/^Saved\./);
    expect(screen.getByRole('togglebutton', { name: 'Training days, Fri' }).props.accessibilityState.disabled).toBeFalsy();
  });
});

// spec: requirement-321
describe('Settings → Schedule: the compliance goal (#3489)', () => {
  const goalField = () => screen.getByLabelText('Goal, in percent of due workouts done');

  it('shows the saved goal and saves a new one', async () => {
    settings = { ...settings, complianceGoal: 85 } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    await screen.findByText('Compliance goal');
    expect(goalField().props.value).toBe('85');
    expect(screen.getByText('1 to 100. Leave it empty to use 90.')).toBeTruthy();
    fireEvent.changeText(goalField(), '80');
    fireEvent.press(screen.getByRole('button', { name: 'Save goal' }));
    await screen.findByText('Saved.');
    expect(patches).toEqual([{ complianceGoal: 80 }]);
  });

  it('saves an empty field as no goal of the lifter’s own, and shows the default it comes back as', async () => {
    settings = { ...settings, complianceGoal: 75 } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    fireEvent.changeText(await screen.findByLabelText('Goal, in percent of due workouts done'), '');
    fireEvent.press(screen.getByRole('button', { name: 'Save goal' }));
    await screen.findByText('Saved.');
    expect(patches).toEqual([{ complianceGoal: null }]);
    expect(goalField().props.value).toBe('90');
  });

  it.each(['0', '101', '85.5', 'ninety'])('refuses %s beside the field without sending, and clears the refusal on an edit', async (typed) => {
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    fireEvent.changeText(await screen.findByLabelText('Goal, in percent of due workouts done'), typed);
    fireEvent.press(screen.getByRole('button', { name: 'Save goal' }));
    expect(await screen.findByText('Enter a whole percent from 1 to 100.')).toBeTruthy();
    expect(patches).toEqual([]);
    fireEvent.changeText(goalField(), '9');
    expect(screen.queryByText('Enter a whole percent from 1 to 100.')).toBeNull();
  });

  it('keeps the typed goal and says so when the save fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failPatch = 503;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    fireEvent.changeText(await screen.findByLabelText('Goal, in percent of due workouts done'), '70');
    fireEvent.press(screen.getByRole('button', { name: 'Save goal' }));
    expect(await screen.findByText('Couldn’t save. Check your connection and try again.')).toBeTruthy();
    expect(goalField().props.value).toBe('70');
  });

  it('shows no goal field when the settings can’t be read, rather than the default as the lifter’s', async () => {
    const answer = global.fetch;
    global.fetch = jest.fn((input: unknown, init?: RequestInit) =>
      String(input).endsWith('/users/me/settings')
        ? Promise.resolve(new Response(JSON.stringify({ message: 'x' }), { status: 503 }))
        : answer(input as RequestInfo, init),
    ) as typeof fetch;
    renderRouter(ROUTES, { initialUrl: '/settings/schedule' });
    expect(await screen.findByText('Couldn’t load your schedule. Check your connection and try again.')).toBeTruthy();
    expect(screen.queryByLabelText('Goal, in percent of due workouts done')).toBeNull();
  });
});

describe('Settings → Progression (#3375)', () => {
  it('saves a type with its increment and rep range', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/progression' });
    await screen.findByTestId('settings-progression');
    expect(screen.getByLabelText('Increment').props.editable).toBe(false);
    fireEvent.press(screen.getByRole('button', { name: 'Default progression: Each lift’s catalog default' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Double: work up a rep range, then add weight' }));
    fireEvent.changeText(screen.getByLabelText('Increment'), '2.5');
    fireEvent.changeText(screen.getByLabelText('Rep range bottom'), '8');
    fireEvent.changeText(screen.getByLabelText('Rep range top'), '12');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved.');
    expect(patches).toEqual([{ defaultProgression: { type: 'double', increment: 2.5, repsLow: 8, repsHigh: 12 } }]);
  });

  it('clears the default back to each lift’s catalog default', async () => {
    settings = { ...settings, defaultProgression: { type: 'linear', increment: 5, repsLow: null, repsHigh: null } } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/progression' });
    expect((await screen.findByLabelText('Increment')).props.value).toBe('5');
    fireEvent.press(screen.getByRole('button', { name: /^Default progression: Linear/ }));
    fireEvent.press(screen.getByRole('radio', { name: 'Each lift’s catalog default' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved.');
    expect(patches).toEqual([{ defaultProgression: null }]);
  });

  it('refuses an increment that isn’t a number above 0 without sending', async () => {
    settings = { ...settings, defaultProgression: { type: 'linear', increment: 5, repsLow: null, repsHigh: null } } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/progression' });
    fireEvent.changeText(await screen.findByLabelText('Increment'), 'abc');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Increment must be a number above 0.')).toBeTruthy();
    expect(patches).toEqual([]);
  });

  it('keeps the entry and says so when the save fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failPatch = 503;
    settings = { ...settings, defaultProgression: { type: 'linear', increment: 5, repsLow: null, repsHigh: null } } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/progression' });
    fireEvent.changeText(await screen.findByLabelText('Increment'), '10');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Couldn’t save. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByLabelText('Increment').props.value).toBe('10');
  });

  it('locks the progression type while the save runs, as the web does', async () => {
    holdPatch = true;
    settings = { ...settings, defaultProgression: { type: 'linear', increment: 5, repsLow: null, repsHigh: null } } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/progression' });
    fireEvent.changeText(await screen.findByLabelText('Increment'), '10');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    const picker = screen.getByRole('button', { name: /^Default progression: Linear/ });
    expect(picker.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(picker);
    expect(screen.queryByRole('radio', { name: 'Each lift’s catalog default' })).toBeNull();
    releasePatch();
    await screen.findByText('Saved.');
  });

  it('clears a refusal once the entry changes', async () => {
    settings = { ...settings, defaultProgression: { type: 'linear', increment: 5, repsLow: null, repsHigh: null } } as UserSettingsResponse;
    renderRouter(ROUTES, { initialUrl: '/settings/progression' });
    fireEvent.changeText(await screen.findByLabelText('Increment'), 'abc');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Increment must be a number above 0.');
    fireEvent.changeText(screen.getByLabelText('Increment'), '2.5');
    expect(screen.queryByText('Increment must be a number above 0.')).toBeNull();
  });
});

describe('Settings → Equipment (#3375)', () => {
  it('saves the ticked list in the checklist’s order and counts the program lifts it can’t do', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/equipment' });
    await screen.findByTestId('settings-equipment');
    expect(screen.getByRole('radio', { name: 'I have everything' }).props.accessibilityState).toMatchObject({ checked: true });
    fireEvent.press(screen.getByRole('radio', { name: 'Only what I tick' }));
    expect(screen.getByText('Nothing ticked: only lifts that need no equipment will count as ones you can do.')).toBeTruthy();
    fireEvent.press(screen.getByRole('checkbox', { name: 'Kettlebells' }));
    fireEvent.press(screen.getByRole('checkbox', { name: 'Dumbbells' }));
    expect(screen.getByText('2 of 16 ticked')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save equipment' }));
    // Squat and Deadlift need a barbell; the custom lift isn't counted.
    expect(
      await screen.findByText('Saved: 2 items. 2 lifts in your program need equipment you don’t have.'),
    ).toBeTruthy();
    expect(sent).toEqual([{ key: 'PUT /v1/equipment', body: { equipment: ['dumbbells', 'kettlebells'] } }]);
    expect(screen.getByRole('link', { name: 'See them marked, with swaps' })).toBeTruthy();
  });

  it('saves "I have everything" as no list, keeping the ticks to come back to', async () => {
    equipment = ['barbell', 'rack'];
    renderRouter(ROUTES, { initialUrl: '/settings/equipment' });
    expect((await screen.findByRole('checkbox', { name: 'Barbell and plates' })).props.accessibilityState).toMatchObject({ checked: true });
    fireEvent.press(screen.getByRole('radio', { name: 'I have everything' }));
    expect(screen.queryByRole('checkbox', { name: 'Barbell and plates' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Save equipment' }));
    expect(await screen.findByText('Saved: you have everything.')).toBeTruthy();
    expect(sent).toEqual([{ key: 'PUT /v1/equipment', body: { equipment: null } }]);
    fireEvent.press(screen.getByRole('radio', { name: 'Only what I tick' }));
    expect(screen.getByRole('checkbox', { name: 'Squat or power rack' }).props.accessibilityState).toMatchObject({ checked: true });
  });

  it('ticks and unticks everything with Select all', async () => {
    equipment = [];
    renderRouter(ROUTES, { initialUrl: '/settings/equipment' });
    fireEvent.press(await screen.findByRole('checkbox', { name: 'Select all equipment' }));
    expect(screen.getByText('16 of 16 ticked')).toBeTruthy();
    fireEvent.press(screen.getByRole('checkbox', { name: 'Select all equipment' }));
    expect(screen.getByText('Nothing ticked: only lifts that need no equipment will count as ones you can do.')).toBeTruthy();
  });

  it('shows no form when the list can’t be read', async () => {
    failEquipmentRead = true;
    renderRouter(ROUTES, { initialUrl: '/settings/equipment' });
    expect(await screen.findByText('Couldn’t load your equipment. Check your connection and try again.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save equipment' })).toBeNull();
  });

  it('keeps the ticks and says so when the save fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failEquipmentSave = true;
    equipment = ['barbell'];
    renderRouter(ROUTES, { initialUrl: '/settings/equipment' });
    fireEvent.press(await screen.findByRole('checkbox', { name: 'Dumbbells' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save equipment' }));
    expect(await screen.findByText('Couldn’t save. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Dumbbells' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByRole('checkbox', { name: 'Barbell and plates' }).props.accessibilityState).toMatchObject({ checked: true });
  });

  it('still saves, with no count, when the program can’t be read', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failProgramRead = true;
    equipment = [];
    renderRouter(ROUTES, { initialUrl: '/settings/equipment' });
    fireEvent.press(await screen.findByRole('checkbox', { name: 'Kettlebells' }));
    await waitFor(() => expect(console.warn).toHaveBeenCalledWith('[settings] equipment program read failed, no count after a save', expect.anything()));
    fireEvent.press(screen.getByRole('button', { name: 'Save equipment' }));
    expect(await screen.findByText('Saved: 1 item.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'See them marked, with swaps' })).toBeNull();
  });
});
