import { Test } from '@nestjs/testing';
import { ClerkAuthProvider } from '../adapters/clerk/clerk-auth.adapter';
import { AUTH_PROVIDER } from '../ports/tokens';
import { AuthModule } from './auth.module';
import { DevAuthProvider } from '../adapters/dev/dev-auth.adapter';
import { selectAuthProvider } from './select-auth-provider';

describe('selectAuthProvider (#1620)', () => {
  it('selects Clerk when CLERK_SECRET_KEY is set, in any environment', () => {
    for (const NODE_ENV of ['production', 'staging', 'development', undefined]) {
      expect(selectAuthProvider({ CLERK_SECRET_KEY: 'sk_test_x', NODE_ENV })).toBe(ClerkAuthProvider);
    }
  });

  it('selects DevAuthProvider when CLERK_SECRET_KEY is unset and AUTH_PROVIDER=dev outside production', () => {
    expect(selectAuthProvider({ AUTH_PROVIDER: 'dev', NODE_ENV: 'development' })).toBe(DevAuthProvider);
    expect(selectAuthProvider({ AUTH_PROVIDER: 'dev' })).toBe(DevAuthProvider);
    expect(selectAuthProvider({ AUTH_PROVIDER: 'dev', CLERK_SECRET_KEY: '', NODE_ENV: 'test' })).toBe(
      DevAuthProvider,
    );
  });

  it('refuses DevAuthProvider without the AUTH_PROVIDER=dev opt-in', () => {
    for (const AUTH_PROVIDER of [undefined, '', 'clerk', 'DEV']) {
      expect(() => selectAuthProvider({ AUTH_PROVIDER, NODE_ENV: 'development' })).toThrow(
        /AUTH_PROVIDER is not "dev"/,
      );
    }
    expect(() => selectAuthProvider({ NODE_ENV: 'staging' })).toThrow(/AUTH_PROVIDER is not "dev"/);
    expect(() => selectAuthProvider({ CLERK_SECRET_KEY: '', NODE_ENV: 'test' })).toThrow(
      /AUTH_PROVIDER is not "dev"/,
    );
  });

  it('refuses DevAuthProvider under NODE_ENV=production even with the opt-in', () => {
    expect(() => selectAuthProvider({ AUTH_PROVIDER: 'dev', NODE_ENV: 'production' })).toThrow(
      /NODE_ENV is production/,
    );
  });

  describe('AuthModule', () => {
    const saved = process.env.AUTH_PROVIDER;
    afterEach(() => {
      // Assigning undefined to process.env stores the string "undefined", so delete instead.
      if (saved === undefined) delete process.env.AUTH_PROVIDER;
      else process.env.AUTH_PROVIDER = saved;
    });

    it('fails to compile without the opt-in, so the API does not start', async () => {
      delete process.env.AUTH_PROVIDER;
      await expect(Test.createTestingModule({ imports: [AuthModule] }).compile()).rejects.toThrow(
        /AUTH_PROVIDER is not "dev"/,
      );
    });

    it('provides DevAuthProvider with the opt-in', async () => {
      process.env.AUTH_PROVIDER = 'dev';
      const moduleRef = await Test.createTestingModule({ imports: [AuthModule] }).compile();
      expect(moduleRef.get(AUTH_PROVIDER)).toBeInstanceOf(DevAuthProvider);
    });
  });

  it('refuses a set-but-empty CLERK_SECRET_KEY outside tests, even with the opt-in', () => {
    expect(() =>
      selectAuthProvider({ CLERK_SECRET_KEY: '', AUTH_PROVIDER: 'dev', NODE_ENV: 'development' }),
    ).toThrow(/set but empty/);
  });
});
