/**
 * The bearer token a request carries, or undefined. Server-to-server calls (apps/web) put the
 * Clerk JWT in X-Clerk-Authorization to avoid colliding with the GCP identity token in
 * Authorization (required for Cloud Run IAM). Browser clients and local dev use Authorization.
 * Shared by AuthGuard and the rate limiter's key, so both read the same token.
 */
export function bearerToken(headers: Record<string, string | string[] | undefined>): string | undefined {
  const headerValue =
    (headers['x-clerk-authorization'] as string | undefined) ??
    (headers['authorization'] as string | undefined);
  return headerValue?.startsWith('Bearer ') ? headerValue.slice(7) : undefined;
}
