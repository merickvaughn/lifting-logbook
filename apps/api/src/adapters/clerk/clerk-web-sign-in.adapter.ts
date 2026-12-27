import { createClerkClient } from '@clerk/backend';
import { IWebSignInTokenIssuer } from '../../ports/web-sign-in';

/**
 * Seconds a sign-in token stays valid. The app redeems it as soon as the browser opens, so a
 * minute is plenty, and a token copied out of the browser's history is soon useless. Clerk's
 * default is 30 days.
 */
export const WEB_SIGN_IN_TOKEN_SECONDS = 60;

/**
 * Clerk sign-in tokens (https://clerk.com/docs/reference/backend-api/tag/Sign-in-Tokens): each
 * signs in once, through the web's `ticket` strategy, and skips every sign-in factor. The API
 * only asks for one for the user whose session token it has just verified (#2997).
 */
export class ClerkWebSignInTokenIssuer implements IWebSignInTokenIssuer {
  private readonly clerk: ReturnType<typeof createClerkClient>;

  constructor(secretKey: string) {
    this.clerk = createClerkClient({ secretKey });
  }

  async issue(userId: string): Promise<string> {
    const { token } = await this.clerk.signInTokens.createSignInToken({
      userId,
      expiresInSeconds: WEB_SIGN_IN_TOKEN_SECONDS,
    });
    return token;
  }
}
