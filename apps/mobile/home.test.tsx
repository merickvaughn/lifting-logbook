import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import HomeScreen from './app/(authed)/(tabs)/index';
import { ThemeProvider } from './theme';

// Home reads only while its path is shown; outside a router, say it is.
jest.mock('expo-router', () => ({ usePathname: () => '/' }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const respond = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const bodyHeight = () => StyleSheet.flatten(screen.getByTestId('weigh-in-body').props.style).minHeight;
const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

function renderHome() {
  return render(
    <ThemeProvider>
      <HomeScreen />
    </ThemeProvider>,
  );
}

describe('the Today tab (#3122)', () => {
  it('keeps the weigh-in card the same height while it loads, fails and shows a weigh-in', async () => {
    let answer: 'none' | 'error' | 'weigh-in' = 'none';
    global.fetch = jest.fn(() =>
      answer === 'none' ? new Promise<Response>(() => {})
      : answer === 'error' ? respond(500, { code: 'internal-error', message: 'boom' })
      : respond(200, { date: '2026-12-10', weight: 181.4, unit: 'lbs' }),
    );
    const { unmount } = renderHome();
    // Loading: the spinner, still announced.
    expect(screen.getByLabelText('Loading your latest weigh-in')).toBeTruthy();
    const loading = bodyHeight();
    expect(loading).toBeGreaterThan(0);
    unmount();
    answer = 'error';
    renderHome();
    expect(await screen.findByText(/Couldn’t load your latest weigh-in/)).toBeTruthy();
    expect(bodyHeight()).toBe(loading);
    answer = 'weigh-in';
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('181.4 lbs on 2026-12-10')).toBeTruthy();
    expect(bodyHeight()).toBe(loading);
  });

  it('opens the dashboard on the web, where it is until the app has it', () => {
    global.fetch = jest.fn(() => new Promise<Response>(() => {}));
    renderHome();
    expect(screen.getByRole('link', { name: 'Open your dashboard on the web' })).toBeTruthy();
  });
});
