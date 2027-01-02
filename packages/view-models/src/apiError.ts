/**
 * The status and code of an error the API client threw, or `undefined` for any other error. Only
 * its `ApiClientError` is read, by `name`, so this package needn't depend on the client: another
 * error carrying a `status` is not taken for an answer from the API.
 */
export function apiErrorOf(err: unknown): { status: number; code: string | undefined } | undefined {
  if (!(err instanceof Error) || err.name !== 'ApiClientError' || !('status' in err)) return undefined;
  const { status, code } = err as Error & { status: unknown; code?: unknown };
  if (typeof status !== 'number') return undefined;
  return { status, code: typeof code === 'string' ? code : undefined };
}
