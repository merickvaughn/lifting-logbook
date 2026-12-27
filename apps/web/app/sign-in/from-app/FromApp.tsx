'use client';

import { useAuth, useSignIn } from '@clerk/nextjs';
import { useEffect, useRef, useState } from 'react';
import { logClientError } from '@/lib/log-client-error';
import { ticketFromHash } from './destination';
import { go } from './go';

/** How long to wait for Clerk's script before giving up on the hand-off for the sign-in page. */
export const CLERK_LOAD_WAIT_MS = 10_000;

/** The sign-in page, which returns to `to` afterwards. */
const signInPage = (to: string) =>
  `/sign-in?redirect_url=${encodeURIComponent(new URL(to, window.location.origin).href)}`;

/**
 * Redeems the mobile app's one-time token (#2997) and goes on to `to`. A browser already signed in
 * goes straight there and keeps its account, so a link can never switch a signed-in browser to
 * another account. A token that is missing, used or expired, or a Clerk that doesn't load, falls
 * back to the sign-in page, which returns to `to` afterwards.
 */
export function FromApp({ to }: { to: string }) {
  const { isLoaded: authLoaded, isSignedIn } = useAuth();
  const { isLoaded, signIn, setActive } = useSignIn();
  const [failed, setFailed] = useState(false);
  // Once: React may run the effect twice, and a token signs in only once.
  const started = useRef(false);
  const ticketRef = useRef<string | null>(null);

  useEffect(() => {
    // Read, then out of the address bar and the history entry at once. Kept when React runs this
    // twice, since the second run finds the fragment already gone.
    const ticket = ticketFromHash(window.location.hash);
    if (ticket !== null) {
      ticketRef.current = ticket;
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    const timer = window.setTimeout(() => {
      if (started.current) return;
      started.current = true;
      logClientError('signInFromApp', new Error('Clerk did not load'));
      setFailed(true);
      go(signInPage(to));
    }, CLERK_LOAD_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [to]);

  useEffect(() => {
    if (!authLoaded || !isLoaded || started.current) return;
    started.current = true;
    const ticket = ticketRef.current;

    if (isSignedIn) return go(to);
    if (ticket === null) return go(signInPage(to));
    signIn
      .create({ strategy: 'ticket', ticket })
      .then(async (attempt) => {
        if (attempt.status !== 'complete' || !attempt.createdSessionId) throw new Error(`sign-in ${attempt.status}`);
        await setActive({ session: attempt.createdSessionId });
        go(to);
      })
      .catch((e: unknown) => {
        logClientError('signInFromApp', e);
        setFailed(true);
        go(signInPage(to));
      });
  }, [authLoaded, isLoaded, isSignedIn, signIn, setActive, to]);

  return <p aria-live="polite">{failed ? 'Couldn’t sign you in from the app. Opening the sign-in page…' : 'Signing you in…'}</p>;
}
