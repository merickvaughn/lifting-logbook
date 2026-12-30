import { addDaysUTC, localToday, parseIsoDate, toIsoDate } from '@lifting-logbook/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import HomeScreen from './app/(authed)/(tabs)/index';
import { ThemeProvider } from './theme';

// Home reads only while its path is shown; outside a router, say it is, unless a test leaves.
let mockPath = '/';
jest.mock('expo-router', () => ({ usePathname: () => mockPath }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// The Today tab's macrocycle reads elsewhere (todayDashboard.test.tsx); here it stays loading, so
// these weigh-in tests don't depend on how this file's fetch stub answers its reads (#3195).
jest.mock('./lib/dashboard', () => ({ ...jest.requireActual('./lib/dashboard'), loadDashboard: () => new Promise(() => {}) }));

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

  it('shows the macrocycle loading below the weigh-in, not a link to the web (#3195)', () => {
    global.fetch = jest.fn(() => new Promise<Response>(() => {}));
    // The mocked dashboard read never settles, so the macrocycle stays loading.
    renderHome();
    expect(screen.getByLabelText('Loading your macrocycle')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open your dashboard on the web' })).toBeNull();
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

  // spec: requirement-287
  it('steps back to an earlier day and saves that day’s weigh-in with PUT /body-weight/<that date> (#3001)', async () => {
    const yesterday = toIsoDate(addDaysUTC(parseIsoDate(localToday()), -1));
    const twoDaysAgo = toIsoDate(addDaysUTC(parseIsoDate(localToday()), -2));
    // Yesterday already has a weigh-in, so the form says a save replaces it.
    const stored: Record<string, object> = { [yesterday]: { date: yesterday, weight: 81, unit: 'kg' } };
    global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (isSettings(url)) return respond(200, { unit: 'kg' });
      if (url.endsWith('/body-weight/latest')) return Promise.resolve(new Response(null, { status: 204 }));
      if (url.includes('/body-weight?')) {
        const day = new URL(url).searchParams.get('from') ?? '';
        return respond(200, stored[day] ? [stored[day]] : []);
      }
      const day = url.split('/').pop() ?? '';
      stored[day] = { date: day, ...JSON.parse(String(init?.body)) };
      return Promise.resolve(new Response(null, { status: 204 }));
    }) as typeof fetch;
    renderHome();
    const card = within(screen.getByTestId('weigh-in-card'));
    await card.findByLabelText(`Weight today, ${localToday()} (kg)`);
    // No weigh-in for a day that hasn't come.
    expect(card.getByRole('button', { name: 'Later day' }).props.accessibilityState).toEqual({ disabled: true });
    // Two days back, then one forward: yesterday.
    fireEvent.press(card.getByRole('button', { name: `Earlier day, ${yesterday}` }));
    fireEvent.press(await card.findByRole('button', { name: `Earlier day, ${twoDaysAgo}` }));
    expect(await card.findByLabelText(`Weight 2 days ago, ${twoDaysAgo} (kg)`)).toBeTruthy();
    // A day with nothing on it says so, rather than looking like it's still loading.
    expect(await card.findByText(`Nothing recorded for ${twoDaysAgo} yet.`)).toBeTruthy();
    // Typed for one day, then the day changes: the text doesn't follow to the other day.
    fireEvent.changeText(card.getByLabelText(`Weight 2 days ago, ${twoDaysAgo} (kg)`), '79.9');
    fireEvent.press(card.getByRole('button', { name: `Later day, ${yesterday}` }));
    expect(card.getByLabelText(`Weight yesterday, ${yesterday} (kg)`).props.value).toBe('');
    expect(await card.findByText(`Recorded for ${yesterday}: 81 kg. Saving again replaces it.`)).toBeTruthy();
    fireEvent.changeText(card.getByLabelText(`Weight yesterday, ${yesterday} (kg)`), '80.6');
    fireEvent.press(card.getByRole('button', { name: 'Save weigh-in' }));
    expect(await card.findByText(`Saved 80.6 kg for ${yesterday}, replacing 81 kg.`)).toBeTruthy();
    const put = jest.mocked(global.fetch).mock.calls.find(([, i]) => i?.method === 'PUT');
    expect(String(put?.[0]).endsWith(`/body-weight/${yesterday}`)).toBe(true);
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ weight: 80.6, unit: 'kg' });
  });

  // spec: requirement-287
  it('doesn’t call a day empty while its weigh-in is being read again (#3001)', async () => {
    const yesterday = toIsoDate(addDaysUTC(parseIsoDate(localToday()), -1));
    const twoDaysAgo = toIsoDate(addDaysUTC(parseIsoDate(localToday()), -2));
    const reads: Record<string, number> = {};
    global.fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (isSettings(url)) return respond(200, { unit: 'kg' });
      if (url.endsWith('/body-weight/latest')) return Promise.resolve(new Response(null, { status: 204 }));
      const day = new URL(url).searchParams.get('from') ?? '';
      reads[day] = (reads[day] ?? 0) + 1;
      // Each day's first read says it's empty; a later one never returns, as on a slow connection.
      return reads[day] === 1 ? respond(200, []) : new Promise<Response>(() => {});
    }) as typeof fetch;
    renderHome();
    const card = within(screen.getByTestId('weigh-in-card'));
    await card.findByLabelText(`Weight today, ${localToday()} (kg)`);
    fireEvent.press(card.getByRole('button', { name: `Earlier day, ${yesterday}` }));
    fireEvent.press(await card.findByRole('button', { name: `Earlier day, ${twoDaysAgo}` }));
    expect(await card.findByText(`Nothing recorded for ${twoDaysAgo} yet.`)).toBeTruthy();
    // Away and straight back, before either day's new read returns.
    fireEvent.press(card.getByRole('button', { name: `Later day, ${yesterday}` }));
    fireEvent.press(await card.findByRole('button', { name: `Earlier day, ${twoDaysAgo}` }));
    await waitFor(() => expect(reads[twoDaysAgo]).toBe(2));
    // The answer isn't in yet, so the form says nothing about the day.
    expect(card.queryByText(`Nothing recorded for ${twoDaysAgo} yet.`)).toBeNull();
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
    // The weigh-in card's own Retry: the macrocycle below has one when its read fails (#3195).
    fireEvent.press(within(screen.getByTestId('weigh-in-card')).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText(`Weight today, ${localToday()} (kg)`)).toBeTruthy();
  });
});

// spec: requirement-318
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

  it('reads it again on first being shown when it mounted under another screen', async () => {
    let unit = 'lbs';
    global.fetch = jest.fn((input: unknown) =>
      isSettings(input) ? respond(200, { unit })
      : String(input).includes('/body-weight?') ? respond(200, [])
      : Promise.resolve(new Response(null, { status: 204 })),
    ) as typeof fetch;
    const settingsReads = () => jest.mocked(global.fetch).mock.calls.filter(([input]) => isSettings(input)).length;
    const home = () => (
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>
    );
    // A link straight to Settings → Units mounts Today underneath, hidden.
    mockPath = '/settings/units';
    const { rerender } = render(home());
    await waitFor(() => expect(settingsReads()).toBe(1));
    unit = 'kg';
    mockPath = '/';
    rerender(home());
    expect(await screen.findByLabelText(`Weight today, ${localToday()} (kg)`)).toBeTruthy();
    expect(settingsReads()).toBe(2);
  });
});
