'use client';

import { useAuth, useClerk, useSignIn, useUser } from '@clerk/nextjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { logClientError } from '@/lib/log-client-error';
import { accountHintFromHash, ticketFromHash } from './destination';
import { go } from './go';
import styles from './FromApp.module.css';

/** How long to wait for Clerk's script before giving up on the hand-off for the sign-in page. */
export const CLERK_LOAD_WAIT_MS = 10_000;

/** The sign-in page, which returns to `to` afterwards. */
const signInPage = (to: string) =>
  `/sign-in?redirect_url=${encodeURIComponent(new URL(to, window.location.origin).href)}`;

type SignInResource = { create: (params: { strategy: 'ticket'; ticket: string }) => Promise<{ status: string | null; createdSessionId: string | null }> };
type SetActive = (params: { session: string }) => Promise<unknown>;

/** Signs in with the app's token and goes on to `to`; throws when the token doesn't complete a sign-in. */
async function redeem(signIn: SignInResource, setActive: SetActive, ticket: string, to: string) {
  const attempt = await signIn.create({ strategy: 'ticket', ticket });
  if (attempt.status !== 'complete' || !attempt.createdSessionId) throw new Error(`sign-in ${attempt.status}`);
  await setActive({ session: attempt.createdSessionId });
  go(to);
}

/**
 * Redeems the mobile app's one-time token (#2997) and goes on to `to`. A token that is missing,
 * used or expired, or a Clerk that doesn't load, falls back to the sign-in page, which returns to
 * `to` afterwards.
 *
 * A browser already signed in goes straight on when the app's account hint names its own user.
 * Otherwise it asks which account to use (#3321): a link never switches a signed-in browser to
 * another account without the lifter choosing to (login cross-site request forgery, ADR-050), and
 * the lifter doesn't land in the wrong account unawares. A forged hint can only skip the question by
 * naming the browser's own account, which keeps that account.
 */
export function FromApp({ to }: { to: string }) {
  const { isLoaded: authLoaded, isSignedIn, userId } = useAuth();
  const { isLoaded, signIn, setActive } = useSignIn();
  const { user } = useUser();
  const clerk = useClerk();
  const [stage, setStage] = useState<'working' | 'asking' | 'failed'>('working');
  // Once: React may run the effect twice, and a token signs in only once.
  const started = useRef(false);
  const ticketRef = useRef<string | null>(null);
  const hintRef = useRef<string | null>(null);
  const question = useRef<HTMLHeadingElement>(null);

  const fail = useCallback(
    (e: unknown) => {
      logClientError('signInFromApp', e);
      setStage('failed');
      go(signInPage(to));
    },
    [to],
  );

  useEffect(() => {
    // Read, then out of the address bar and the history entry at once. Kept when React runs this
    // twice, since the second run finds the fragment already gone.
    const ticket = ticketFromHash(window.location.hash);
    if (ticket !== null) {
      ticketRef.current = ticket;
      hintRef.current = accountHintFromHash(window.location.hash);
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    const timer = window.setTimeout(() => {
      if (started.current) return;
      started.current = true;
      fail(new Error('Clerk did not load'));
    }, CLERK_LOAD_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [fail]);

  useEffect(() => {
    if (!authLoaded || !isLoaded || started.current) return;
    started.current = true;
    const ticket = ticketRef.current;

    if (isSignedIn) {
      if (ticket === null || hintRef.current === userId) return go(to);
      return setStage('asking');
    }
    if (ticket === null) return go(signInPage(to));
    redeem(signIn, setActive, ticket, to).catch(fail);
  }, [authLoaded, isLoaded, isSignedIn, userId, signIn, setActive, to, fail]);

  // The question replaces "Signing you in…" with no navigation, so it takes focus.
  useEffect(() => {
    if (stage === 'asking') question.current?.focus();
  }, [stage]);

  const switchAccount = async () => {
    const ticket = ticketRef.current;
    setStage('working');
    try {
      // A callback instead of a redirect keeps Clerk on this page once the browser is signed out.
      await clerk.signOut(() => undefined);
      if (ticket === null || !clerk.client) throw new Error('no sign-in to switch to');
      await redeem(clerk.client.signIn, clerk.setActive, ticket, to);
    } catch (e) {
      fail(e);
    }
  };

  if (stage === 'asking') {
    const account = user?.primaryEmailAddress?.emailAddress ?? user?.username ?? 'the account signed in here';
    return (
      <section className={styles.card} aria-labelledby="which-account-heading">
        <h1 id="which-account-heading" className={styles.heading} ref={question} tabIndex={-1}>
          Which account?
        </h1>
        <p className={styles.text}>
          This browser is signed in as <strong>{account}</strong>.{' '}
          {hintRef.current === null
            ? 'The app may be signed in to a different account.'
            : 'The app is signed in to a different account.'}{' '}
          Switching signs this browser out of {account}.
        </p>
        <div className={styles.actions}>
          <button type="button" className={styles.choice} onClick={switchAccount}>
            Switch to the account signed in to the app
          </button>
          <button type="button" className={styles.choice} onClick={() => go(to)}>
            Continue as {account}
          </button>
        </div>
      </section>
    );
  }

  return (
    <p aria-live="polite">
      {stage === 'failed' ? 'Couldn’t sign you in from the app. Opening the sign-in page…' : 'Signing you in…'}
    </p>
  );
}
