import type { UserSettingsResponse } from '@lifting-logbook/types';
import { resolveMidThighDistanceCm } from '@lifting-logbook/types/values';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Appearance } from 'react-native';

import AuthedLayout from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import AppearanceScreen from './app/(authed)/settings/appearance';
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
};

let settings: UserSettingsResponse;
/** The distance the lifter chose, or null: the API then sends the length unit's default. */
let chosenCm: number | null;
let patches: Record<string, unknown>[];
let failPatch: number | null;
/** When set, a distance save is answered only once `releaseDistance` is called. */
let holdDistance: boolean;
let releaseDistance: () => void;

const realFetch = global.fetch;
beforeEach(() => {
  holdDistance = false;
  settings = { unit: 'lbs', lengthUnit: 'in', defaultWeightIncrement: 5 } as UserSettingsResponse;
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
        if (holdDistance && 'midThighDistanceCm' in body) {
          // Answered later, from the settings as they are then.
          return new Promise<Response>((resolve) => {
            releaseDistance = () => resolve(json({ ...settings, midThighDistanceCm: chosenCm }));
          });
        }
      }
      return json({ ...settings, midThighDistanceCm: resolveMidThighDistanceCm(chosenCm, settings.lengthUnit) });
    }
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
