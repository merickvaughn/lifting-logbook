import { Module } from '@nestjs/common';
import { ClerkWebSignInTokenIssuer } from '../adapters/clerk/clerk-web-sign-in.adapter';
import { DevWebSignInTokenIssuer } from '../adapters/dev/dev-web-sign-in.adapter';
import { WEB_SIGN_IN_TOKEN_ISSUER } from '../ports/tokens';
import { WebSignInController } from './web-sign-in.controller';

@Module({
  controllers: [WebSignInController],
  providers: [
    {
      provide: WEB_SIGN_IN_TOKEN_ISSUER,
      // The auth provider's choice (select-auth-provider.ts): Clerk exactly when the secret key is
      // set, so a user Clerk verified gets a Clerk token. AuthModule refuses the unsafe cases.
      useFactory: () => {
        const secretKey = process.env.CLERK_SECRET_KEY;
        return secretKey ? new ClerkWebSignInTokenIssuer(secretKey) : new DevWebSignInTokenIssuer();
      },
    },
  ],
})
export class WebSignInModule {}
