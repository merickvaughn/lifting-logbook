import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AUTH_PROVIDER } from '../ports/tokens';
import { AuthGuard } from './auth.guard';
import { selectAuthProvider } from './select-auth-provider';

@Module({
  providers: [
    {
      provide: AUTH_PROVIDER,
      // Chosen when the app is created rather than when this file is imported, so the env
      // the API starts with decides it, and a refusal stops NestFactory.create (#1620).
      useFactory: () => new (selectAuthProvider(process.env))(),
    },
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
  ],
})
export class AuthModule {}
