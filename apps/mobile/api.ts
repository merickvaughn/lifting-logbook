import { useAuth } from '@clerk/expo';
import { createApiClient, type ApiClient } from '@lifting-logbook/api-client';
import { useMemo } from 'react';

import { makeGetAuthHeaders } from './auth';
import { resolveConfig } from './config';

const { apiUrl } = resolveConfig();

/** The one API client, signed in as the current Clerk user (ADR-050 decision 2). */
export function useApiClient(): ApiClient {
  const { getToken } = useAuth();
  return useMemo(
    () => createApiClient({ baseUrl: apiUrl, getAuthHeaders: makeGetAuthHeaders(() => getToken()) }),
    [getToken],
  );
}
