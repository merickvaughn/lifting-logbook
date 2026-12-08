import { ApiClientError } from '@lifting-logbook/api-client';

/**
 * A rejected request (400 or 422) whose body gives the API's own reason, such as a weight out of
 * range or a bad date, shows that reason; anything else, including an expired session or a rate
 * limit, gets `fallback`.
 */
export function bodyWeightError(e: unknown, fallback: string): string {
  const rejected = e instanceof ApiClientError && (e.status === 400 || e.status === 422);
  return rejected && e.body?.message !== undefined ? e.message : fallback;
}
