import { ENVIRONMENTS, resolveConfig } from './config';

describe('resolveConfig', () => {
  it('talks to staging when no environment is set', () => {
    expect(resolveConfig(undefined)).toBe(ENVIRONMENTS.staging);
    expect(resolveConfig('')).toBe(ENVIRONMENTS.staging);
  });

  it('returns the named environment', () => {
    expect(resolveConfig('staging')).toBe(ENVIRONMENTS.staging);
    expect(resolveConfig('production')).toBe(ENVIRONMENTS.production);
  });

  it('refuses an environment it does not know, naming the ones it does', () => {
    expect(() => resolveConfig('prod')).toThrow('Use one of: staging, production');
  });

  it('points production at the production API and the live Clerk instance', () => {
    // The Cloud Run service in lifting-logbook-prod, and a live key, never staging's test key.
    expect(ENVIRONMENTS.production.apiUrl).toBe('https://lifting-logbook-prod-api-fvijrjuzmq-uc.a.run.app');
    expect(ENVIRONMENTS.production.clerkPublishableKey).toMatch(/^pk_live_/);
    expect(ENVIRONMENTS.production.apiUrl).not.toBe(ENVIRONMENTS.staging.apiUrl);
    expect(ENVIRONMENTS.production.webUrl).toBe('https://liftinglogbook.com');
  });

  it('keeps only public values: an https API URL and a publishable key, never a secret key', () => {
    for (const env of Object.values(ENVIRONMENTS)) {
      expect(env.apiUrl).toMatch(/^https:\/\/[^/]+$/);
      expect(env.webUrl).toMatch(/^https:\/\/[^/]+$/);
      expect(env.clerkPublishableKey).toMatch(/^pk_(test|live)_/);
    }
  });
});
