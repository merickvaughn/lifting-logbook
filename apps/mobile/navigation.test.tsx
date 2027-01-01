import { act, fireEvent, screen } from '@testing-library/react-native';
import { router as appRouter } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HistoryScreen from './app/(authed)/(tabs)/history';
import HomeScreen from './app/(authed)/(tabs)/index';
import MoreScreen from './app/(authed)/(tabs)/more';
import PhysiqueScreen from './app/(authed)/(tabs)/physique';
import WorkoutScreen from './app/(authed)/(tabs)/workout';
import CalendarScreen from './app/(authed)/calendar';
import GlossaryScreen from './app/(authed)/glossary';
import ImportScreen from './app/(authed)/import';
import ProgramsScreen from './app/(authed)/programs';
import SettingsScreen from './app/(authed)/settings';
import SupplementsScreen from './app/(authed)/supplements';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const ROUTES = {
  _layout: RootLayout,
  // The module's settings as well: its initial route puts the tabs under a linked screen.
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/workout': WorkoutScreen,
  '(authed)/(tabs)/history': HistoryScreen,
  '(authed)/(tabs)/physique': PhysiqueScreen,
  '(authed)/(tabs)/more': MoreScreen,
  '(authed)/programs': ProgramsScreen,
  '(authed)/calendar': CalendarScreen,
  '(authed)/supplements': SupplementsScreen,
  '(authed)/import': ImportScreen,
  '(authed)/settings': SettingsScreen,
  '(authed)/glossary': GlossaryScreen,
};

// spec: requirement-281
describe('the tab bar (#3128)', () => {
  it('has the five tabs the owner chose, in order, with Today open', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/' });
    const tabs = ['Today', 'Workout', 'History', 'Physique', 'More'];
    // The bar's items are buttons on Android (React Navigation's bottom tabs).
    await screen.findByRole('button', { name: 'More' });
    const named = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(named.filter((name) => tabs.includes(name))).toEqual(tabs);
    expect(router.getPathname()).toBe('/');
    expect(screen.getByTestId('home-screen')).toBeTruthy();
  });

  // The screen itself is tested in history.test.tsx (#3148).
  it('opens History in the app', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/' });
    fireEvent.press(await screen.findByRole('button', { name: 'History' }));
    expect(await screen.findByTestId('history-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/history');
  });
});

describe('the More tab (#3128)', () => {
  // Each place's screen is tested with it; this checks the stack's header and going back, with Calendar.
  it('opens a More place over the tabs, with a header that goes back', async () => {
    const title = 'Calendar';
    const router = renderRouter(ROUTES, { initialUrl: '/' });
    fireEvent.press(await screen.findByRole('button', { name: 'More' }));
    fireEvent.press(await screen.findByRole('button', { name: `${title}, Your training calendar` }));
    expect(await screen.findByTestId('calendar-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/calendar');
    // The stack's native header, a host element with its title as a prop; going back lands on More.
    const headers = screen.root.findAll(
      (n: { type: unknown; props: Record<string, unknown> }) => String(n.type) === 'RNSScreenStackHeaderConfig' && n.props.title === title,
    );
    expect(headers.map((h: { props: { hidden?: boolean } }) => h.props.hidden ?? false)).toEqual([false]);
    act(() => appRouter.back());
    expect(router.getPathname()).toBe('/more');
  });

  it('opens a More screen from a link with the tabs under it to go back to', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/settings' });
    expect(await screen.findByTestId('settings-screen')).toBeTruthy();
    expect(appRouter.canGoBack()).toBe(true);
    act(() => appRouter.back());
    expect(router.getPathname()).toBe('/');
    expect(await screen.findByTestId('home-screen')).toBeTruthy();
  });
});
