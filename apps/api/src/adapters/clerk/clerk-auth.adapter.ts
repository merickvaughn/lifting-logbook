import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { verifyToken } from '@clerk/backend';
import { verifyJwt } from '@clerk/backend/jwt';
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

/**
 * The instance's PEM public key from `CLERK_JWT_KEY`, or undefined to fetch Clerk's signing keys
 * as before. With the key, a token is verified without a network call, so a token with an
 * unknown key id can't make the API call Clerk (#1753). A value that isn't a PEM public key, such
 * as Terraform's `REPLACE_ME` placeholder before the owner sets the secret, is ignored with a
 * warning: passed on, it would fail every token.
 */
function jwtKeyFromEnv(logger: Logger): string | undefined {
  const value = process.env.CLERK_JWT_KEY?.trim();
  if (!value) return undefined;
  if (value.startsWith('-----BEGIN PUBLIC KEY-----')) return value;
  logger.warn('CLERK_JWT_KEY is not a PEM public key; verifying tokens with keys fetched from Clerk');
  return undefined;
}

@Injectable()
export class ClerkAuthProvider implements IAuthProvider {
  private readonly jwtKey = jwtKeyFromEnv(new Logger(ClerkAuthProvider.name));

  async verifyToken(token: string): Promise<AuthUser> {
    // Step 1: verify the JWT — throws UnauthorizedException on invalid/expired token
    let payload: Awaited<ReturnType<typeof verifyToken>>;
    const parties = parseAuthorizedParties(process.env.CLERK_AUTHORIZED_PARTY);
    const authorizedParties = parties.length > 0 ? { authorizedParties: parties } : {};
    try {
      // With the key, verifyJwt runs the same signature and claim checks as verifyToken's
      // `jwtKey` option. That option caches a key per token key id and never evicts, so tokens
      // with made-up key ids would grow the API's memory without bound.
      payload = this.jwtKey
        ? await verifyJwt(token, { key: this.jwtKey, ...authorizedParties })
        : await verifyToken(token, {
            secretKey: process.env.CLERK_SECRET_KEY!,
            ...authorizedParties,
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
    if (typeof payload.azp === 'string' && payload.azp) result.authorizedParty = payload.azp;
    return result;
  }
}
