'use client';

import { useAuth } from '@clerk/nextjs';
import { useEffect } from 'react';
import { setAuthTokenGetter } from '@/lib/client-api';

/**
 * Wires the Clerk session token into client-side API calls via setAuthTokenGetter.
 *
 * The getter is registered once Clerk has loaded, so it answers at once with the session's
 * token (or null when signed out). A request a page starts before then, such as a read in a
 * mount effect, waits in lib/client-api.ts for this registration, up to
 * AUTH_TOKEN_GETTER_WAIT_MS, rather than going out without a token (#708).
 */
export function ClerkApiInitializer() {
  const { isLoaded, getToken } = useAuth();

  useEffect(() => {
    if (isLoaded) setAuthTokenGetter(getToken);
  }, [isLoaded, getToken]);

  return null;
}
