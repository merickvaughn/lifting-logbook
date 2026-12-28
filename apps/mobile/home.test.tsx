import { localToday } from '@lifting-logbook/core';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import HomeScreen from './app/(authed)/(tabs)/index';
import { ThemeProvider } from './theme';

// Home reads only while its path is shown; outside a router, say it is, unless a test leaves.
let mockPath = '/';
jest.mock('expo-router', () => ({ usePathname: () => mockPath }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const respond = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const bodyHeight = () => StyleSheet.flatten(screen.getByTestId('weigh-in-body').props.style).minHeight;
const isSettings = (input: unknown) => String(input).endsWith('/users/me/settings');
const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
  mockPath = '/';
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
    global.fetch = jest.fn((input: unknown) =>
      isSettings(input) ? respond(200, { unit: 'lbs' })
      : answer === 'none' ? new Promise<Response>(() => {})
      : answer === 'error' ? respond(500, { code: 'internal-error', message: 'boom' })
      : String(input).includes('/body-weight?') ? respond(200, [])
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
    fireEvent.press(within(screen.getByTestId('weigh-in-body')).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('181.4 lbs on 2026-12-10')).toBeTruthy();
    expect(bodyHeight()).toBe(loading);
  });

  it('opens the dashboard on the web, where it is until the app has it', () => {
    global.fetch = jest.fn(() => new Promise<Response>(() => {}));
    renderHome();
    expect(screen.getByRole('link', { name: 'Open your dashboard on the web' })).toBeTruthy();
  });
});

// spec: requirement-284
describe('recording a weigh-in from the Today tab (#2998)', () => {
  it('saves today’s weigh-in from the Latest weigh-in card, in the lifter’s unit, and shows it as the latest', async () => {
    let latest: object | null = null;
    global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
      if (isSettings(input)) return respond(200, { unit: 'kg' });
      if (String(input).endsWith('/body-weight/latest')) {
        return Promise.resolve(latest === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify(latest), { status: 200 }));
      }
      if (String(input).includes('/body-weight?')) return respond(200, []);
      latest = { date: String(input).split('/').pop(), ...JSON.parse(String(init?.body)) };
      return Promise.resolve(new Response(null, { status: 204 }));
    }) as typeof fetch;
    renderHome();
    expect(await screen.findByText('No weigh-ins yet.')).toBeTruthy();
    // The field is on the card itself: no other screen to open first.
    const card = within(screen.getByTestId('weigh-in-card'));
    fireEvent.changeText(await card.findByLabelText(`Weight today, ${localToday()} (kg)`), '82.3');
    fireEvent.press(card.getByRole('button', { name: 'Save weigh-in' }));
    expect(await screen.findByText(`Saved 82.3 kg for ${localToday()}.`)).toBeTruthy();
    const put = jest.mocked(global.fetch).mock.calls.find(([, i]) => i?.method === 'PUT');
    expect(String(put?.[0]).endsWith(`/body-weight/${localToday()}`)).toBe(true);
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ weight: 82.3, unit: 'kg' });
    // The card reads the latest again and shows the new weigh-in.
    expect(await screen.findByText(`82.3 kg on ${localToday()}`)).toBeTruthy();
  });

  it('holds the form back until it knows the lifter’s unit, and offers a Retry when that read fails', async () => {
    let settingsFail = true;
    global.fetch = jest.fn((input: unknown) =>
      isSettings(input) ? (settingsFail ? respond(500, { code: 'internal-error', message: 'boom' }) : respond(200, { unit: 'kg' }))
      : String(input).includes('/body-weight?') ? respond(200, [])
      : Promise.resolve(new Response(null, { status: 204 })),
    ) as typeof fetch;
    renderHome();
    expect(await screen.findByText(/Couldn’t load your weight unit/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save weigh-in' })).toBeNull();
    // The latest weigh-in still shows: only the form waits.
    expect(screen.getByText('No weigh-ins yet.')).toBeTruthy();
    settingsFail = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText(`Weight today, ${localToday()} (kg)`)).toBeTruthy();
  });
});

// spec: requirement-290
describe('the Today tab after Settings → Units (#3179)', () => {
  it('reads the weight unit again on coming back, so the weigh-in form uses the one just saved', async () => {
    let unit = 'lbs';
    global.fetch = jest.fn((input: unknown) =>
      isSettings(input) ? respond(200, { unit })
      : String(input).includes('/body-weight?') ? respond(200, [])
      : Promise.resolve(new Response(null, { status: 204 })),
    ) as typeof fetch;
    const settingsReads = () => jest.mocked(global.fetch).mock.calls.filter(([input]) => isSettings(input)).length;
    // A new element each time: React skips re-rendering the same one.
    const home = () => (
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>
    );
    const { rerender } = render(home());
    expect(await screen.findByLabelText(`Weight today, ${localToday()} (lbs)`)).toBeTruthy();
    // Mounting reads the unit once.
    expect(settingsReads()).toBe(1);
    unit = 'kg';
    mockPath = '/settings/units';
    rerender(home());
    mockPath = '/';
    rerender(home());
    expect(await screen.findByLabelText(`Weight today, ${localToday()} (kg)`)).toBeTruthy();
    expect(settingsReads()).toBe(2);
  });
});
