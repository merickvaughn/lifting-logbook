import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import * as Notifications from 'expo-notifications';

import AuthedLayout from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import MoreScreen from './app/(authed)/(tabs)/more';
import PhysiqueScreen from './app/(authed)/(tabs)/physique';
import RootLayout from './app/_layout';
import SignInScreen from './app/sign-in';
import { Linking } from 'react-native';

import { makeGetAuthHeaders } from './auth';
import { REMINDER_IDS } from './lib/workoutReminders';
import { ThemeProvider } from './theme';

// Jest applies __mocks__/@clerk/expo.tsx to every mobile test; `clerk` steers it.
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// The Today tab's macrocycle reads elsewhere (todayDashboard.test.tsx); here it stays loading, so
// these weigh-in tests don't depend on how this file's fetch stub answers its reads (#3195).
jest.mock('./lib/dashboard', () => ({ ...jest.requireActual('./lib/dashboard'), loadDashboard: () => new Promise(() => {}) }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { clerk, resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const TOKEN = 'test-session-token';
const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': AuthedLayout,
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/physique': PhysiqueScreen,
  'sign-in': SignInScreen,
};

const realFetch = global.fetch;
beforeEach(() => resetClerk());
afterEach(() => {
  global.fetch = realFetch;
});

function respond(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

/**
 * Home's reads besides the latest weigh-in: its form's settings and today's entries (#2998). The
 * tests here are about the latest weigh-in, so these always answer.
 */
function homeFetch(latest: (input: unknown) => Promise<Response>) {
  return jest.fn((input: unknown) =>
    String(input).endsWith('/users/me/settings') ? respond(200, { unit: 'lbs' })
    : String(input).includes('/body-weight?') ? respond(200, [])
    : latest(input),
  ) as jest.Mock;
}

describe('getAuthHeaders', () => {
  it('sends the Clerk session token as a bearer header while signed in', async () => {
    await expect(makeGetAuthHeaders(async () => TOKEN)()).resolves.toEqual({ Authorization: `Bearer ${TOKEN}` });
  });

  it('sends no auth header while signed out', async () => {
    await expect(makeGetAuthHeaders(async () => null)()).resolves.toEqual({});
  });
});

// spec: use-case-25
describe('the signed-in routes', () => {
  it('send a signed-out visit to the sign-in screen', async () => {
    clerk.isSignedIn = false;
    const router = renderRouter(ROUTES, { initialUrl: '/' });
    expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/sign-in');
  });

  // An unfinished workout's reminders (#3440) are the signed-out account's: they go.
  it('cancel the unfinished-workout reminders once signed out, and keep them while signed in', async () => {
    const cancelled = () => jest.mocked(Notifications.cancelScheduledNotificationAsync).mock.calls.map(([id]) => id);
    global.fetch = jest.fn(() => respond(404, {}));
    renderRouter(ROUTES, { initialUrl: '/physique' });
    expect(await screen.findByTestId('physique-screen')).toBeTruthy();
    expect(cancelled()).toEqual([]);
    screen.unmount();

    clerk.isSignedIn = false;
    renderRouter(ROUTES, { initialUrl: '/' });
    expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
    await waitFor(() => expect(cancelled()).toEqual([REMINDER_IDS.morning, REMINDER_IDS.evening]));
  });

  // spec: requirement-283
  // A link to a page (an App Link, #3117) opened while signed out comes back to that page after
  // sign-in, not to Today.
  it('remember the page a signed-out visit asked for, and go there after sign-in', async () => {
    clerk.isSignedIn = false;
    const router = renderRouter(ROUTES, { initialUrl: '/physique' });
    expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/sign-in');
    expect(router.getSearchParams()).toEqual({ to: '/physique' });
    screen.unmount();

    clerk.isSignedIn = true;
    global.fetch = jest.fn(() => respond(404, {}));
    const signedIn = renderRouter(ROUTES, { initialUrl: '/sign-in?to=%2Fphysique' });
    expect(await screen.findByTestId('physique-screen')).toBeTruthy();
    expect(signedIn.getPathname()).toBe('/physique');
  });

  it.each([['//example.com'], ['https://example.com'], ['physique'], ['/sign-in'], ['/\\example.com']])(
    'go to Today after sign-in when the page to return to is %s',
    async (to) => {
      global.fetch = jest.fn(() => respond(404, {}));
      const router = renderRouter(ROUTES, { initialUrl: `/sign-in?to=${encodeURIComponent(to)}` });
      expect(await screen.findByTestId('home-screen')).toBeTruthy();
      expect(router.getPathname()).toBe('/');
    },
  );

  it('show the home screen, with the API read, to a signed-in visit', async () => {
    global.fetch = homeFetch(() => respond(200, { date: '2026-12-10', weight: 181.4, unit: 'lbs' }));
    const router = renderRouter(ROUTES, { initialUrl: '/' });
    expect(await screen.findByText('181.4 lbs on 2026-12-10')).toBeTruthy();
    expect(router.getPathname()).toBe('/');
    const read = jest.mocked(global.fetch).mock.calls.find(([url]) => /\/body-weight\/latest$/.test(String(url)));
    expect(read).toBeDefined();
    expect(new Headers(read?.[1]?.headers).get('Authorization')).toBe(`Bearer ${TOKEN}`);
  });
});

describe('the home screen', () => {
  it('shows an error with a retry when the read fails, and the retry loads it', async () => {
    const latest = jest
      .fn()
      .mockImplementationOnce(() => respond(500, { code: 'internal-error', message: 'boom' }))
      .mockImplementation(() => respond(200, { date: '2026-12-10', weight: 82.3, unit: 'kg' }));
    global.fetch = homeFetch(latest);
    render(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText(/Couldn’t load your latest weigh-in/)).toBeTruthy();
    // The weigh-in card's own Retry: the macrocycle below has one when its read fails (#3195).
    fireEvent.press(within(screen.getByTestId('weigh-in-card')).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('82.3 kg on 2026-12-10')).toBeTruthy();
  });

  it('says so when the lifter has no weigh-ins', async () => {
    global.fetch = jest.fn(() => Promise.resolve(new Response(null, { status: 404 })));
    render(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('No weigh-ins yet.')).toBeTruthy();
  });

});

// Sign out moved from home to the More tab (#3128).
describe('the More tab', () => {
  it('signs out', async () => {
    render(
      <ThemeProvider>
        <MoreScreen />
      </ThemeProvider>,
    );
    fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }));
    expect(clerk.signOut).toHaveBeenCalled();
  });

  it('says so when signing out fails', async () => {
    clerk.signOut.mockRejectedValueOnce(new Error('offline'));
    render(
      <ThemeProvider>
        <MoreScreen />
      </ThemeProvider>,
    );
    fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/Couldn’t sign out/)).toBeTruthy();
  });
});

// #3104: Clerk's JavaScript sign-in flows can't take an email link on native, so the screen is
// Clerk's native view. What it must ask of that view is pinned here; the link itself was proven on
// the emulator (PR evidence).
describe('the sign-in screen', () => {
  function renderSignIn() {
    clerk.isSignedIn = false;
    render(
      <ThemeProvider>
        <SignInScreen />
      </ThemeProvider>,
    );
  }

  // #3207: an email with no account makes one, so a new lifter starts in the app (#3073).
  it("shows Clerk's view, sending a link first and signing in or up", () => {
    renderSignIn();
    expect(JSON.parse(String(screen.getByTestId('clerk-auth-view').props.children))).toEqual({
      mode: 'signInOrUp',
      isDismissible: false,
      preferredEmailStrategy: 'email_link',
    });
  });

  it('says the link comes by email to open on this phone, and makes an account for a new email', () => {
    renderSignIn();
    // The new-account sentence comes first and each half says who it is for (#3207 usability test).
    expect(
      screen.getByText(
        /^New to Lifting Logbook\? Enter your email above to make an account: you choose a password, then type a code we email you\. Already have an account\? We email you a sign-in link; open it on this phone\.$/,
      ),
    ).toBeTruthy();
  });

  it('no longer sends a new lifter to the web to make an account', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    try {
      renderSignIn();
      expect(screen.queryByRole('link')).toBeNull();
      expect(screen.queryByText(/on the web/)).toBeNull();
      expect(open).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });
});

describe('logging', () => {
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;

  it('never writes the session token to the console', async () => {
    const spies = methods.map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
    try {
      // A signed-in home screen whose read fails, then succeeds on retry: every path through the
      // auth and API modules that holds the token.
      global.fetch = jest
        .fn()
        .mockImplementationOnce(() => Promise.reject(new TypeError('Network request failed')))
        .mockImplementation(() => respond(500, { code: 'internal-error', message: 'boom' }));
      render(
        <ThemeProvider>
          <HomeScreen />
        </ThemeProvider>,
      );
      // Every read fails, so the weigh-in card and its form (#2998) each offer a Retry.
      fireEvent.press((await screen.findAllByRole('button', { name: 'Retry' }))[0]);
      await screen.findAllByRole('button', { name: 'Retry' });
      await makeGetAuthHeaders(async () => TOKEN)();

      const logged = spies.flatMap((spy) => spy.mock.calls).map((args) => args.map(String).join(' '));
      for (const line of logged) expect(line).not.toContain(TOKEN);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});
