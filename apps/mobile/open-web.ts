import { useAuth } from '@clerk/expo';
import { useCallback, useRef } from 'react';

import { useApiClient } from './api';
import { resolveConfig } from './config';
import { openInBrowser } from './open-in-browser';

const { webUrl } = resolveConfig();

/**
 * How long to wait for a sign-in token before opening the page without one. Before #2997 the
 * browser opened at once; past this, the lifter is better off signing in there than waiting.
 */
export const WEB_SIGN_IN_WAIT_MS = 5_000;

/**
 * The web's hand-off page for `path`, carrying a one-time sign-in token (#2997) and the app's user
 * id as an account hint (#3321): a browser signed in to that user goes straight on, and one signed
 * in to anyone else asks which account to use. Both go in the fragment, which the browser never
 * sends to the server, so they stay out of request logs.
 */
export function signedInWebUrl(path: string, token: string, userId: string | null | undefined): string {
  const hint = userId ? `&user=${encodeURIComponent(userId)}` : '';
  return `${webUrl}/sign-in/from-app?to=${encodeURIComponent(path)}#ticket=${encodeURIComponent(token)}${hint}`;
}

/**
 * Opens a web page in the phone's browser signed in as the app's user. A signed-out browser is
 * signed in with the token, where before each page started at the sign-in page (#2997); a browser
 * signed in to another account asks which one to use first (#3321). When the
 * token can't be had in time (no connection, Clerk down), it opens the page anyway, which asks the
 * lifter to sign in as before. A second tap while a token is on its way does nothing, so one tap
 * opens one tab.
 */
export function useOpenWeb(): (path: string) => void {
  const client = useApiClient();
  const { userId } = useAuth();
  const busy = useRef(false);
  return useCallback(
    (path: string) => {
      if (busy.current) return;
      busy.current = true;
      const page = `${webUrl}${path}`;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no sign-in token after ${WEB_SIGN_IN_WAIT_MS} ms`)), WEB_SIGN_IN_WAIT_MS);
      });
      Promise.race([client.createWebSignInToken(), late])
        .then(
          ({ token }) => openInBrowser(signedInWebUrl(path, token, userId), page),
          (e: unknown) => {
            // Greppable in the device log: the lifter still gets the page, signed out.
            console.warn('[open-web] web sign-in token failed; opening the page signed out', e);
            openInBrowser(page);
          },
        )
        .finally(() => {
          clearTimeout(timer);
          busy.current = false;
        });
    },
    [client, userId],
  );
}
