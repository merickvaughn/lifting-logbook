import { Controller, ForbiddenException, HttpCode, HttpStatus, Inject, Post } from '@nestjs/common';
import type { WebSignInTokenResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { WEB_SIGN_IN_TOKEN_ISSUER } from '../ports/tokens';
import { IWebSignInTokenIssuer } from '../ports/web-sign-in';

/**
 * Signs the web app in as the caller (#2997). The mobile app opens some web pages in the phone's
 * browser, which has no session; it asks for a token here first and hands it to the web's
 * `/sign-in/from-app` page, which redeems it and goes on to the page.
 */
@Controller('web-sign-in-tokens')
export class WebSignInController {
  constructor(@Inject(WEB_SIGN_IN_TOKEN_ISSUER) private readonly issuer: IWebSignInTokenIssuer) {}

  /**
   * Always for the caller: the route takes no user id, so it can't sign anyone else in. Only the
   * app may ask: a browser already has a web session, and a browser session token (short-lived,
   * marked with its origin) must not become a new long-lived session if it leaks.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@CurrentUser() user: AuthUser): Promise<WebSignInTokenResponse> {
    if (user.authorizedParty !== undefined) throw new ForbiddenException('Only the mobile app can ask for a web sign-in token');
    return { token: await this.issuer.issue(user.id) };
  }
}
