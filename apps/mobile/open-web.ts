import { useCallback } from 'react';

import { useApiClient } from './api';
import { resolveConfig } from './config';
import { openInBrowser } from './open-in-browser';

const { webUrl } = resolveConfig();

/**
 * The web's hand-off page for `path`, carrying a one-time sign-in token (#2997). The token goes in
 * the fragment, which the browser never sends to the server, so it stays out of request logs.
 */
export function signedInWebUrl(path: string, token: string): string {
  return `${webUrl}/sign-in/from-app?to=${encodeURIComponent(path)}#ticket=${encodeURIComponent(token)}`;
}

/**
 * Opens a web page in the phone's browser already signed in as the app's user: the browser has no
 * session of its own, so without the token each page started at the sign-in page (#2997). When the
 * token can't be had (no connection, Clerk down), it opens the page anyway, which asks the lifter
 * to sign in as before.
 */
export function useOpenWeb(): (path: string) => void {
  const client = useApiClient();
  return useCallback(
    (path: string) => {
      const page = `${webUrl}${path}`;
      client.createWebSignInToken().then(
        ({ token }) => openInBrowser(signedInWebUrl(path, token), page),
        () => openInBrowser(page),
      );
    },
    [client],
  );
}
