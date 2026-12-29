import { Module } from '@nestjs/common';
import { ClerkAuthProvider } from '../adapters/clerk/clerk-auth.adapter';
import { ClerkWebSignInTokenIssuer } from '../adapters/clerk/clerk-web-sign-in.adapter';
import { DevWebSignInTokenIssuer } from '../adapters/dev/dev-web-sign-in.adapter';
import { selectAuthProvider } from '../auth/select-auth-provider';
import { WEB_SIGN_IN_TOKEN_ISSUER } from '../ports/tokens';
import { WebSignInController } from './web-sign-in.controller';

@Module({
  controllers: [WebSignInController],
  providers: [
    {
      provide: WEB_SIGN_IN_TOKEN_ISSUER,
      // The auth provider's own choice, so a user Clerk verified gets a Clerk token. Clerk is
      // chosen only with the secret key set; the check keeps the type honest.
      useFactory: () => {
        const secretKey = process.env.CLERK_SECRET_KEY;
        return selectAuthProvider(process.env) === ClerkAuthProvider && secretKey
          ? new ClerkWebSignInTokenIssuer(secretKey)
          : new DevWebSignInTokenIssuer();
      },
    },
  ],
})
export class WebSignInModule {}
