import { existsSync } from 'fs';
import { join } from 'path';

import { SETTINGS_SECTIONS } from '@lifting-logbook/view-models/settingsSections';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Linking, Text } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import MoreScreen from './app/(authed)/(tabs)/more';
import SettingsScreen from './app/(authed)/settings';
import AppearanceScreen from './app/(authed)/settings/appearance';
import GroupsSettingsScreen from './app/(authed)/settings/groups';
import EquipmentScreen from './app/(authed)/settings/equipment';
import ProgressionScreen from './app/(authed)/settings/progression';
import ScheduleScreen from './app/(authed)/settings/schedule';
import UnitsScreen from './app/(authed)/settings/units';
import WeightRoundingScreen from './app/(authed)/settings/weight-rounding';
import PhasesScreen from './app/(authed)/settings/phases';
import RootLayout from './app/_layout';
import { ENVIRONMENTS } from './config';
import * as settingsLib from './lib/settings';
import { IN_APP_SETTINGS, settingsHubRows } from './lib/settings';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const WEB = ENVIRONMENTS.staging.webUrl;
/** A web page as the app opens it: through the web's hand-off page, signed in (#2997). */
const signedIn = (path: string) => `${WEB}/sign-in/from-app?to=${encodeURIComponent(path)}#ticket=ticket-1&user=user_test`;

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/more': MoreScreen,
  '(authed)/settings': SettingsScreen,
  '(authed)/settings/units': UnitsScreen,
  '(authed)/settings/weight-rounding': WeightRoundingScreen,
  '(authed)/settings/appearance': AppearanceScreen,
  '(authed)/settings/training-maxes': () => <Text testID="training-maxes-screen">Training Maxes</Text>,
  '(authed)/settings/strength-goals': () => <Text testID="strength-goals-screen">Strength Goals</Text>,
  '(authed)/settings/data': () => <Text testID="data-settings-screen">Data</Text>,
  '(authed)/settings/phases': PhasesScreen,
  '(authed)/settings/schedule': ScheduleScreen,
  '(authed)/settings/progression': ProgressionScreen,
  '(authed)/settings/equipment': EquipmentScreen,
  '(authed)/settings/physique': () => <Text testID="physique-settings-screen">Physique</Text>,
  '(authed)/settings/lift-aliases': () => <Text testID="lift-aliases-screen">Lift Aliases</Text>,
};

const realFetch = global.fetch;
beforeEach(() => {
  global.fetch = jest.fn((input: unknown) =>
    Promise.resolve(
      String(input).endsWith('/web-sign-in-tokens')
        ? new Response(JSON.stringify({ token: 'ticket-1' }), { status: 201, headers: { 'Content-Type': 'application/json' } })
        : new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    ),
  ) as typeof fetch;
  // React Native's jest setup already makes openURL a mock, which restoreAllMocks leaves holding
  // its calls, so clear them or one test's call shows up in the next.
  jest.spyOn(Linking, 'openURL').mockClear().mockResolvedValue(true);
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

/** The hub's rows as a screen reader names them, top to bottom, with their roles. */
const rows = () =>
  screen
    .getByTestId('settings-screen')
    .findAll((n: { props: Record<string, unknown> }) => typeof n.props.accessibilityLabel === 'string' && (n.props.accessibilityRole === 'link' || n.props.accessibilityRole === 'button') && typeof n.props.onPress === 'function')
    .map((n: { props: Record<string, unknown> }) => `${String(n.props.accessibilityRole)}: ${String(n.props.accessibilityLabel)}`);

// spec: requirement-289
describe('the Settings hub (#3160)', () => {
  it('opens from More, no longer marked as on the web', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/more' });
    fireEvent.press(await screen.findByRole('button', { name: 'Settings, Units, maxes, schedule, reminders and more' }));
    expect(await screen.findByTestId('settings-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/settings');
  });

  it('lists every web settings section in the web’s order, each with its description', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings' });
    await screen.findByTestId('settings-screen');
    expect(SETTINGS_SECTIONS).toHaveLength(14);
    expect(rows()).toEqual(
      SETTINGS_SECTIONS.map((s) =>
        IN_APP_SETTINGS.has(s.href) ? `button: ${s.label}, ${s.description}` : `link: ${s.label}, ${s.description}\nOn the web for now.`,
      ),
    );
  });

  // spec: requirement-290
  it('opens Complexes & Groups in the app, not on the web (#3181)', async () => {
    // Its lists: complexes, saved groups and custom lifts, all empty.
    global.fetch = jest.fn(() =>
      Promise.resolve(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })),
    ) as typeof fetch;
    const router = renderRouter({ ...ROUTES, '(authed)/settings/groups': GroupsSettingsScreen }, { initialUrl: '/settings' });
    fireEvent.press(
      await screen.findByRole('button', {
        name: 'Complexes & Groups, Build barbell complexes to plan in a program, and save supersets and circuits by name.',
      }),
    );
    expect(await screen.findByTestId('groups-settings-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/settings/groups');
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('opens a section the app doesn’t have yet on the web, signed in, and says so before the tap', async () => {
    // Every section has a screen in the app once #3375 and #3378 land, so the hub is given a
    // narrower set here to keep its web fallback covered.
    const allRows = settingsLib.settingsHubRows;
    jest.spyOn(settingsLib, 'settingsHubRows').mockImplementation(() => allRows(new Set()));
    renderRouter(ROUTES, { initialUrl: '/settings' });
    const physique = await screen.findByRole('link', { name: /^Physique, .*\sOn the web for now\.$/ });
    expect(physique.props.accessibilityHint).toBe('Opens in your browser');
    fireEvent.press(physique);
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(signedIn('/settings/physique')));
  });

  it.each([
    ['Units', '/settings/units', 'settings-units'],
    ['Weight Rounding', '/settings/weight-rounding', 'settings-weight-rounding'],
    ['Appearance', '/settings/appearance', 'settings-appearance'],
    ['Schedule', '/settings/schedule', 'settings-schedule'],
    ['Progression', '/settings/progression', 'settings-progression'],
    ['Equipment', '/settings/equipment', 'settings-equipment'],
  ])('opens %s in the app (#3179, #3375)', async (label, path, testID) => {
    const router = renderRouter(ROUTES, { initialUrl: '/settings' });
    fireEvent.press(await screen.findByRole('button', { name: new RegExp(`^${label}, `) }));
    expect(await screen.findByTestId(testID)).toBeTruthy();
    expect(router.getPathname()).toBe(path);
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  // spec: requirement-291
  it('opens Training Maxes in the app, not on the web (#3163)', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings' });
    const row = await screen.findByRole('button', { name: /^Training Maxes, / });
    expect(String(row.props.accessibilityLabel)).not.toMatch(/On the web for now/);
    fireEvent.press(row);
    expect(await screen.findByTestId('training-maxes-screen')).toBeTruthy();
    expect(Linking.openURL).not.toHaveBeenCalledWith(signedIn('/settings/training-maxes'));
  });

  // spec: requirement-292
  it('opens Strength Goals in the app, not on the web (#3165)', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings' });
    const row = await screen.findByRole('button', { name: /^Strength Goals, / });
    expect(String(row.props.accessibilityLabel)).not.toMatch(/On the web for now/);
    fireEvent.press(row);
    expect(await screen.findByTestId('strength-goals-screen')).toBeTruthy();
    expect(Linking.openURL).not.toHaveBeenCalledWith(signedIn('/settings/strength-goals'));
  });

  // spec: requirement-301
  it('opens Data in the app, not on the web (#3233)', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings' });
    const row = await screen.findByRole('button', { name: /^Data, / });
    expect(String(row.props.accessibilityLabel)).not.toMatch(/On the web for now/);
    fireEvent.press(row);
    expect(await screen.findByTestId('data-settings-screen')).toBeTruthy();
    expect(Linking.openURL).not.toHaveBeenCalledWith(signedIn('/settings/data'));
  });

  // spec: requirement-300
  it('opens Phases in the app, not on the web (#3166)', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings' });
    const row = await screen.findByRole('button', { name: /^Phases, / });
    expect(String(row.props.accessibilityLabel)).not.toMatch(/On the web for now/);
    fireEvent.press(row);
    expect(await screen.findByTestId('phases-screen')).toBeTruthy();
    expect(Linking.openURL).not.toHaveBeenCalledWith(signedIn('/settings/phases'));
  });

  // spec: requirement-328
  it.each([
    ['Physique', '/settings/physique', 'physique-settings-screen'],
    ['Lift Aliases', '/settings/lift-aliases', 'lift-aliases-screen'],
  ])('opens %s in the app, not on the web (#3378)', async (label, path, testID) => {
    const router = renderRouter(ROUTES, { initialUrl: '/settings' });
    const row = await screen.findByRole('button', { name: new RegExp(`^${label}, `) });
    expect(String(row.props.accessibilityLabel)).not.toMatch(/On the web for now/);
    fireEvent.press(row);
    expect(await screen.findByTestId(testID)).toBeTruthy();
    expect(router.getPathname()).toBe(path);
    expect(Linking.openURL).not.toHaveBeenCalled();
  });
});

describe('IN_APP_SETTINGS', () => {
  // The hub pushes these paths with a cast to a typed route, so the compiler can't see a missing
  // screen: this test does. A section's screen sits beside the hub, at settings/<slug>.tsx.
  it('has a screen in app/(authed)/settings/ for each path', () => {
    const missing = [...IN_APP_SETTINGS].filter((href) => !existsSync(join(__dirname, 'app', '(authed)', `${href.slice(1)}.tsx`)));
    expect(missing).toEqual([]);
  });

  // spec: requirement-328
  it('lists every section the web has, now that each is built in the app (#3159)', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.href).filter((href) => !IN_APP_SETTINGS.has(href))).toEqual([]);
  });

  it('names only sections the web has', () => {
    const webPaths = new Set(SETTINGS_SECTIONS.map((s) => s.href));
    expect([...IN_APP_SETTINGS].filter((href) => !webPaths.has(href))).toEqual([]);
  });
});

describe('settingsHubRows', () => {
  it('marks the sections built in the app, and only those', () => {
    const rows = settingsHubRows(new Set(['/settings/units', '/settings/appearance']));
    expect(rows.map((r) => r.href)).toEqual(SETTINGS_SECTIONS.map((s) => s.href));
    expect(rows.filter((r) => r.inApp).map((r) => r.href)).toEqual(['/settings/units', '/settings/appearance']);
  });
});
