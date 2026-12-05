import { Injectable, UnauthorizedException } from '@nestjs/common';
import { verifyToken } from '@clerk/backend';
import { AuthUser, IAuthProvider } from '../../ports/auth';

@Injectable()
export class ClerkAuthProvider implements IAuthProvider {
  async verifyToken(token: string): Promise<AuthUser> {
    // Step 1: verify the JWT — throws UnauthorizedException on invalid/expired token
    let payload: Awaited<ReturnType<typeof verifyToken>>;
    try {
      payload = await verifyToken(token, {
        secretKey: process.env.CLERK_SECRET_KEY!,
        ...(process.env.CLERK_AUTHORIZED_PARTY
          ? { authorizedParties: [process.env.CLERK_AUTHORIZED_PARTY] }
          : {}),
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
