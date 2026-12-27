import { Injectable } from '@nestjs/common';
import { IWebSignInTokenIssuer } from '../../ports/web-sign-in';

/**
 * Without Clerk (local development and the in-memory tests) there is no web session to start, and
 * the web app in dev-auth mode ignores the token. It names the user, so a test can see whose it is.
 */
@Injectable()
export class DevWebSignInTokenIssuer implements IWebSignInTokenIssuer {
  async issue(userId: string): Promise<string> {
    return `dev-sign-in-token:${userId}`;
  }
}
