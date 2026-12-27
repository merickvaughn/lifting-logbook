'use client';

import { useAuth, useSignIn } from '@clerk/nextjs';
import { useEffect, useRef, useState } from 'react';
import { logClientError } from '@/lib/log-client-error';
import { ticketFromHash } from './destination';
import { go } from './go';

/**
 * Redeems the mobile app's one-time token (#2997) and goes on to `to`. A browser already signed in
 * goes straight there. A token that is missing, used or expired falls back to the sign-in page,
 * which returns to `to` afterwards.
 */
export function FromApp({ to }: { to: string }) {
  const { isLoaded: authLoaded, isSignedIn } = useAuth();
  const { isLoaded, signIn, setActive } = useSignIn();
  const [failed, setFailed] = useState(false);
  // Once: React may run the effect twice, and a token signs in only once.
  const started = useRef(false);

  useEffect(() => {
    if (!authLoaded || !isLoaded || started.current) return;
    started.current = true;
    const ticket = ticketFromHash(window.location.hash);
    // Out of the address bar and the history entry at once.
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    const signInPage = `/sign-in?redirect_url=${encodeURIComponent(new URL(to, window.location.origin).href)}`;

    if (isSignedIn) return go(to);
    if (ticket === null) return go(signInPage);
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
        go(signInPage);
      });
  }, [authLoaded, isLoaded, isSignedIn, signIn, setActive, to]);

  return <p aria-live="polite">{failed ? 'Couldn’t sign you in from the app. Opening the sign-in page…' : 'Signing you in…'}</p>;
}
