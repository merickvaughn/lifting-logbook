import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';

const useAuth = jest.fn();
const useSignIn = jest.fn();
const useUser = jest.fn();
const useClerk = jest.fn();
jest.mock('@clerk/nextjs', () => ({
  useAuth: () => useAuth(),
  useSignIn: () => useSignIn(),
  useUser: () => useUser(),
  useClerk: () => useClerk(),
}));
const logClientError = jest.fn();
jest.mock('@/lib/log-client-error', () => ({ logClientError: (...args: unknown[]) => logClientError(...args) }));
// jsdom can't navigate, so the page's one navigation call is replaced.
const go = jest.fn();
jest.mock('./go', () => ({ go: (url: string) => go(url) }));

import { CLERK_LOAD_WAIT_MS, FromApp } from './FromApp';

const create = jest.fn();
const setActive = jest.fn();
const PAGE = '/sign-in/from-app?to=%2Fsettings%2Fphysique';

function signedOut(hash: string) {
  window.history.replaceState(null, '', `${PAGE}${hash}`);
  useAuth.mockReturnValue({ isLoaded: true, isSignedIn: false });
  useSignIn.mockReturnValue({ isLoaded: true, signIn: { create }, setActive });
  useUser.mockReturnValue({ isLoaded: true, user: null });
  useClerk.mockReturnValue({});
}

const signInPage = `/sign-in?redirect_url=${encodeURIComponent('http://localhost/settings/physique')}`;

// spec: requirement-279
describe('FromApp: the mobile app’s sign-in hand-off (#2997)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('redeems the ticket once, starts the session and goes on to the page', async () => {
    signedOut('#ticket=t-1');
    create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_1' });
    const { rerender } = render(<FromApp to="/settings/physique" />);
    rerender(<FromApp to="/settings/physique" />);

    await waitFor(() => expect(go).toHaveBeenCalledWith('/settings/physique'));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ strategy: 'ticket', ticket: 't-1' });
    expect(setActive).toHaveBeenCalledWith({ session: 'sess_1' });
    // The token is out of the address bar and the history entry.
    expect(window.location.hash).toBe('');
    expect(`${window.location.pathname}${window.location.search}`).toBe(PAGE);
    expect(screen.getByText('Signing you in…')).toBeTruthy();
  });

  // spec: requirement-326
  describe('a browser already signed in (#3321)', () => {
    // The client Clerk gives after signing out: a fresh sign-in resource to redeem the ticket on.
    const signOut = jest.fn();
    const switchCreate = jest.fn();
    const switchSetActive = jest.fn();

    function signedInAs(userId: string, hash: string) {
      signedOut(hash);
      useAuth.mockReturnValue({ isLoaded: true, isSignedIn: true, userId });
      useUser.mockReturnValue({ isLoaded: true, user: { primaryEmailAddress: { emailAddress: 'a@example.com' } } });
      signOut.mockImplementation(async (stay: () => void) => stay());
      useClerk.mockReturnValue({ signOut, client: { signIn: { create: switchCreate } }, setActive: switchSetActive });
    }

    it('goes straight to the page when the app’s account hint is the browser’s account', () => {
      signedInAs('user_a', '#ticket=t-1&user=user_a');
      render(<FromApp to="/settings/physique" />);
      expect(go).toHaveBeenCalledWith('/settings/physique');
      expect(create).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
    });

    it('goes straight to the page without a ticket', () => {
      signedInAs('user_a', '');
      render(<FromApp to="/settings/physique" />);
      expect(go).toHaveBeenCalledWith('/settings/physique');
    });

    // A link can't switch a signed-in browser without the lifter choosing to (login cross-site
    // request forgery, ADR-050), and the lifter mustn't land in the wrong account unawares.
    it.each([
      ['a hint for another account', '#ticket=t-1&user=user_b'],
      ['no hint', '#ticket=t-1'],
    ])('asks which account to use, with %s', (_, hash) => {
      signedInAs('user_a', hash);
      render(<FromApp to="/settings/physique" />);
      expect(screen.getByRole('heading', { name: 'Which account?' })).toBeTruthy();
      expect(screen.getByText('a@example.com')).toBeTruthy();
      // Says what Switch costs the browser's account (#3321 usability test).
      expect(screen.getByText(/Switching signs this browser out of a@example\.com\./)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Continue as a@example.com' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Switch to the account signed in to the app' })).toBeTruthy();
      expect(go).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
      // The hint leaves the address bar with the ticket.
      expect(window.location.hash).toBe('');
    });

    it('keeps the browser’s account on Continue, without redeeming the ticket', () => {
      signedInAs('user_a', '#ticket=t-1&user=user_b');
      render(<FromApp to="/settings/physique" />);
      fireEvent.click(screen.getByRole('button', { name: 'Continue as a@example.com' }));
      expect(go).toHaveBeenCalledWith('/settings/physique');
      expect(signOut).not.toHaveBeenCalled();
      expect(switchCreate).not.toHaveBeenCalled();
    });

    it('signs out without leaving the page, redeems the ticket and goes on, on Switch', async () => {
      signedInAs('user_a', '#ticket=t-1&user=user_b');
      switchCreate.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_b' });
      render(<FromApp to="/settings/physique" />);
      fireEvent.click(screen.getByRole('button', { name: 'Switch to the account signed in to the app' }));

      await waitFor(() => expect(go).toHaveBeenCalledWith('/settings/physique'));
      // A callback, not a redirect: Clerk then stays on this page.
      expect(signOut).toHaveBeenCalledWith(expect.any(Function));
      expect(switchCreate).toHaveBeenCalledWith({ strategy: 'ticket', ticket: 't-1' });
      expect(switchSetActive).toHaveBeenCalledWith({ session: 'sess_b' });
      expect(signOut.mock.invocationCallOrder[0]).toBeLessThan(switchCreate.mock.invocationCallOrder[0]);
    });

    it('opens the sign-in page, not the old account, when the switch fails', async () => {
      signedInAs('user_a', '#ticket=used&user=user_b');
      const refused = new Error('ticket expired');
      switchCreate.mockRejectedValue(refused);
      render(<FromApp to="/settings/physique" />);
      fireEvent.click(screen.getByRole('button', { name: 'Switch to the account signed in to the app' }));

      await waitFor(() => expect(go).toHaveBeenCalledWith(signInPage));
      expect(go).not.toHaveBeenCalledWith('/settings/physique');
      expect(logClientError).toHaveBeenCalledWith('signInFromApp', refused);
      expect(screen.getByText('Couldn’t sign you in from the app. Opening the sign-in page…')).toBeTruthy();
    });
  });

  it('waits for Clerk to load, then redeems the ticket it read before the address was cleaned', async () => {
    signedOut('#ticket=t-1');
    create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_1' });
    useSignIn.mockReturnValue({ isLoaded: false });
    const { rerender } = render(<FromApp to="/settings/physique" />);
    expect(create).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();

    useSignIn.mockReturnValue({ isLoaded: true, signIn: { create }, setActive });
    rerender(<FromApp to="/settings/physique" />);
    await waitFor(() => expect(go).toHaveBeenCalledWith('/settings/physique'));
    expect(create).toHaveBeenCalledWith({ strategy: 'ticket', ticket: 't-1' });
  });

  it('keeps the ticket when React runs its effects twice (development Strict Mode)', async () => {
    signedOut('#ticket=t-1');
    create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_1' });
    render(
      <StrictMode>
        <FromApp to="/settings/physique" />
      </StrictMode>,
    );
    await waitFor(() => expect(go).toHaveBeenCalledWith('/settings/physique'));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ strategy: 'ticket', ticket: 't-1' });
  });

  it('gives up on a Clerk that never loads, reports it, and opens the sign-in page', () => {
    jest.useFakeTimers();
    try {
      signedOut('#ticket=t-1');
      useSignIn.mockReturnValue({ isLoaded: false });
      render(<FromApp to="/settings/physique" />);
      act(() => jest.advanceTimersByTime(CLERK_LOAD_WAIT_MS - 1));
      expect(go).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(1));
      expect(go).toHaveBeenCalledWith(signInPage);
      expect(logClientError).toHaveBeenCalledWith('signInFromApp', new Error('Clerk did not load'));
      expect(screen.getByText('Couldn’t sign you in from the app. Opening the sign-in page…')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('opens the sign-in page, returning to the page, without a ticket', () => {
    signedOut('');
    render(<FromApp to="/settings/physique" />);
    expect(go).toHaveBeenCalledWith(signInPage);
    expect(create).not.toHaveBeenCalled();
  });

  it('opens the sign-in page and reports the error when the ticket is refused', async () => {
    signedOut('#ticket=used');
    const refused = new Error('ticket expired');
    create.mockRejectedValue(refused);
    render(<FromApp to="/settings/physique" />);

    await waitFor(() => expect(go).toHaveBeenCalledWith(signInPage));
    expect(logClientError).toHaveBeenCalledWith('signInFromApp', refused);
    expect(setActive).not.toHaveBeenCalled();
    expect(screen.getByText('Couldn’t sign you in from the app. Opening the sign-in page…')).toBeTruthy();
  });

  it('does not take an unfinished sign-in (a second factor asked for) as signed in', async () => {
    signedOut('#ticket=t-1');
    create.mockResolvedValue({ status: 'needs_second_factor', createdSessionId: null });
    render(<FromApp to="/settings/physique" />);
    await waitFor(() => expect(go).toHaveBeenCalledWith(signInPage));
    expect(setActive).not.toHaveBeenCalled();
  });
});
