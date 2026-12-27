import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';

const useAuth = jest.fn();
const useSignIn = jest.fn();
jest.mock('@clerk/nextjs', () => ({ useAuth: () => useAuth(), useSignIn: () => useSignIn() }));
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

  // Even when the app's user differs from the browser's: a link can never switch a signed-in browser
  // to another account (login cross-site request forgery, #2997 design record).
  it('goes straight to the page, keeping its account, when the browser is already signed in', () => {
    signedOut('#ticket=t-1');
    useAuth.mockReturnValue({ isLoaded: true, isSignedIn: true });
    render(<FromApp to="/settings/physique" />);
    expect(go).toHaveBeenCalledWith('/settings/physique');
    expect(create).not.toHaveBeenCalled();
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
