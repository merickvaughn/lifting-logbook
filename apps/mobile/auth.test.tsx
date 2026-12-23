import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import AuthedLayout from './app/(authed)/_layout';
import HomeScreen from './app/(authed)/index';
import PhysiqueScreen from './app/(authed)/physique';
import RootLayout from './app/_layout';
import SignInScreen from './app/sign-in';
import { makeGetAuthHeaders } from './auth';
import { ThemeProvider } from './theme';

// Jest applies __mocks__/@clerk/expo.tsx to every mobile test; `clerk` steers it.
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { clerk, resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const TOKEN = 'test-session-token';
const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': AuthedLayout,
  '(authed)/index': HomeScreen,
  '(authed)/physique': PhysiqueScreen,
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

describe('getAuthHeaders', () => {
  it('sends the Clerk session token as a bearer header while signed in', async () => {
    await expect(makeGetAuthHeaders(async () => TOKEN)()).resolves.toEqual({ Authorization: `Bearer ${TOKEN}` });
  });

  it('sends no auth header while signed out', async () => {
    await expect(makeGetAuthHeaders(async () => null)()).resolves.toEqual({});
  });
});

// spec: use-case-22
describe('the signed-in routes', () => {
  it('send a signed-out visit to the sign-in screen', async () => {
    clerk.isSignedIn = false;
    const router = renderRouter(ROUTES, { initialUrl: '/' });
    expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/sign-in');
  });

  it('show the home screen, with the API read, to a signed-in visit', async () => {
    global.fetch = jest.fn(() => respond(200, { date: '2026-12-10', weight: 181.4, unit: 'lbs' }));
    const router = renderRouter(ROUTES, { initialUrl: '/' });
    expect(await screen.findByText('181.4 lbs on 2026-12-10')).toBeTruthy();
    expect(router.getPathname()).toBe('/');
    const [url, init] = jest.mocked(global.fetch).mock.calls[0];
    expect(String(url)).toMatch(/\/body-weight\/latest$/);
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${TOKEN}`);
  });
});

describe('the home screen', () => {
  it('shows an error with a retry when the read fails, and the retry loads it', async () => {
    global.fetch = jest
      .fn()
      .mockImplementationOnce(() => respond(500, { code: 'internal-error', message: 'boom' }))
      .mockImplementation(() => respond(200, { date: '2026-12-10', weight: 82.3, unit: 'kg' }));
    render(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText(/Couldn’t load your latest weigh-in/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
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

  it('signs out', async () => {
    global.fetch = jest.fn(() => respond(200, null));
    render(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }));
    expect(clerk.signOut).toHaveBeenCalled();
  });

  it('says so when signing out fails', async () => {
    global.fetch = jest.fn(() => respond(200, null));
    clerk.signOut.mockRejectedValueOnce(new Error('offline'));
    render(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/Couldn’t sign out/)).toBeTruthy();
  });
});

describe('the sign-in screen', () => {
  function renderSignIn() {
    clerk.isSignedIn = false;
    render(
      <ThemeProvider>
        <SignInScreen />
      </ThemeProvider>,
    );
  }

  it('emails a code, then signs in with it', async () => {
    clerk.signIn.emailCode.verifyCode.mockImplementation(async () => {
      clerk.signIn.status = 'complete';
      return { error: null };
    });
    renderSignIn();
    fireEvent.changeText(screen.getByLabelText('Email'), ' lifter+clerk_test@example.com ');
    fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
    fireEvent.changeText(await screen.findByLabelText('Code'), '424242');
    fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(clerk.signIn.finalize).toHaveBeenCalled());
    expect(clerk.signIn.emailCode.sendCode).toHaveBeenCalledWith({ emailAddress: 'lifter+clerk_test@example.com' });
    expect(clerk.signIn.emailCode.verifyCode).toHaveBeenCalledWith({ code: '424242' });
  });

  it("shows Clerk's message when the code is wrong, and stays on the code step", async () => {
    clerk.signIn.emailCode.verifyCode.mockResolvedValue({
      error: { message: 'Incorrect code', longMessage: 'Incorrect code. Try again.' },
    });
    renderSignIn();
    fireEvent.changeText(screen.getByLabelText('Email'), 'lifter+clerk_test@example.com');
    fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
    fireEvent.changeText(await screen.findByLabelText('Code'), '000000');
    fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Incorrect code. Try again.')).toBeTruthy();
    expect(clerk.signIn.finalize).not.toHaveBeenCalled();
    // Editing the code clears the error, so it never sits under a code that hasn't been tried.
    fireEvent.changeText(screen.getByLabelText('Code'), '424242');
    expect(screen.queryByText('Incorrect code. Try again.')).toBeNull();
  });

  it('tells someone without an account where to make one', async () => {
    clerk.signIn.emailCode.sendCode.mockResolvedValue({ error: { message: "Couldn't find your account." } });
    renderSignIn();
    expect(screen.getByText(/Create your account on the web app first/)).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Email'), 'friend-lifter+clerk_test@example.com');
    fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText("Couldn't find your account.")).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });

  it('ignores the keyboard submit key on an empty field', async () => {
    renderSignIn();
    fireEvent(screen.getByLabelText('Email'), 'submitEditing');
    expect(clerk.signIn.emailCode.sendCode).not.toHaveBeenCalled();
  });

  it('sends one code when submit is pressed twice', async () => {
    renderSignIn();
    fireEvent.changeText(screen.getByLabelText('Email'), 'lifter+clerk_test@example.com');
    // Both presses in one frame, so neither sees a re-render in between.
    const field = screen.getByLabelText('Email');
    act(() => {
      field.props.onSubmitEditing();
      field.props.onSubmitEditing();
    });
    await screen.findByLabelText('Code');
    expect(clerk.signIn.emailCode.sendCode).toHaveBeenCalledTimes(1);
  });

  it('shows an error Clerk throws instead of returning', async () => {
    clerk.signIn.emailCode.sendCode.mockRejectedValueOnce(new Error('Network request failed'));
    renderSignIn();
    fireEvent.changeText(screen.getByLabelText('Email'), 'lifter+clerk_test@example.com');
    fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText('Network request failed')).toBeTruthy();
  });

  it('starts over, saying why, when the account needs a step the app lacks', async () => {
    clerk.signIn.emailCode.verifyCode.mockImplementation(async () => {
      clerk.signIn.status = 'needs_second_factor';
      return { error: null };
    });
    renderSignIn();
    fireEvent.changeText(screen.getByLabelText('Email'), 'lifter+clerk_test@example.com');
    fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
    fireEvent.changeText(await screen.findByLabelText('Code'), '424242');
    fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/needs a sign-in step the app doesn’t support yet/)).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(clerk.signIn.reset).toHaveBeenCalled();
    expect(clerk.signIn.finalize).not.toHaveBeenCalled();
  });

  it('goes back to the email step', async () => {
    renderSignIn();
    fireEvent.changeText(screen.getByLabelText('Email'), 'lifter+clerk_test@example.com');
    fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Use a different email' }));
    expect(await screen.findByLabelText('Email')).toBeTruthy();
    expect(clerk.signIn.reset).toHaveBeenCalled();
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
      fireEvent.press(await screen.findByRole('button', { name: 'Retry' }));
      await screen.findByRole('button', { name: 'Retry' });
      await makeGetAuthHeaders(async () => TOKEN)();

      const logged = spies.flatMap((spy) => spy.mock.calls).map((args) => args.map(String).join(' '));
      for (const line of logged) expect(line).not.toContain(TOKEN);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});
