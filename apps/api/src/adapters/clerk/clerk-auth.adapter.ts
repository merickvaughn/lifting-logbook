import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createClerkClient, verifyToken } from '@clerk/backend';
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
  private readonly client = createClerkClient({
    secretKey: process.env.CLERK_SECRET_KEY!,
  });

  async verifyToken(token: string): Promise<AuthUser> {
    // Step 1: verify the JWT — throws UnauthorizedException on invalid/expired token
    let sub: string;
    try {
      const authorizedParties = parseAuthorizedParties(process.env.CLERK_AUTHORIZED_PARTY);
      const payload = await verifyToken(token, {
        secretKey: process.env.CLERK_SECRET_KEY!,
        ...(authorizedParties.length > 0 ? { authorizedParties } : {}),
      });
      sub = payload.sub;
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // Step 2: fetch user profile — throws ServiceUnavailableException on Clerk API error
    try {
      const user = await this.client.users.getUser(sub);
      const result: AuthUser = {
        id: user.id,
        email: user.primaryEmailAddress?.emailAddress ?? '',
        provider: 'clerk',
      };
      if (user.fullName) result.displayName = user.fullName;
      return result;
    } catch {
      throw new ServiceUnavailableException('Auth service unavailable');
    }
  }
}
