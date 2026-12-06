import { Injectable, UnauthorizedException } from '@nestjs/common';
import { verifyToken } from '@clerk/backend';
import { AuthUser, IAuthProvider } from '../../ports/auth';

/**
 * `CLERK_AUTHORIZED_PARTY` is a comma-separated list of origins whose session tokens the API
 * accepts (the token's `azp` claim), such as `https://app.example.com,https://m.example.com`.
 * Whitespace around entries and empty entries are ignored. Unset or empty leaves the check off.
 * Clerk accepts a token with no `azp` claim (such as a native client's) whatever the list says.
 */
export function parseAuthorizedParties(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((party) => party.trim())
    .filter((party) => party.length > 0);
}

@Injectable()
export class ClerkAuthProvider implements IAuthProvider {
  async verifyToken(token: string): Promise<AuthUser> {
    // Step 1: verify the JWT — throws UnauthorizedException on invalid/expired token
    let payload: Awaited<ReturnType<typeof verifyToken>>;
    try {
      const authorizedParties = parseAuthorizedParties(process.env.CLERK_AUTHORIZED_PARTY);
      payload = await verifyToken(token, {
        secretKey: process.env.CLERK_SECRET_KEY!,
        ...(authorizedParties.length > 0 ? { authorizedParties } : {}),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // Step 2: read the profile from the verified token's claims. `email` and `name` are custom
    // session-token claims set in each Clerk instance's dashboard (#1694); a token without them
    // gets an empty email and no display name. No Clerk Backend API call is made per request,
    // so a Clerk outage can't fail a request whose token verified.
    const result: AuthUser = {
      id: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
      provider: 'clerk',
    };
    if (typeof payload.name === 'string' && payload.name) result.displayName = payload.name;
    return result;
  }
}
