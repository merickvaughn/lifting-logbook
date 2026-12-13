import { ENVIRONMENTS, resolveConfig } from './config';

describe('resolveConfig', () => {
  it('talks to staging when no environment is set', () => {
    expect(resolveConfig(undefined)).toBe(ENVIRONMENTS.staging);
    expect(resolveConfig('')).toBe(ENVIRONMENTS.staging);
  });

  it('returns the named environment', () => {
    expect(resolveConfig('staging')).toBe(ENVIRONMENTS.staging);
  });

  it('refuses an environment it does not know, naming the ones it does', () => {
    expect(() => resolveConfig('prod')).toThrow('Use one of: staging');
  });

  it('keeps only public values: an https API URL and a publishable key, never a secret key', () => {
    for (const env of Object.values(ENVIRONMENTS)) {
      expect(env.apiUrl).toMatch(/^https:\/\/[^/]+$/);
      expect(env.clerkPublishableKey).toMatch(/^pk_(test|live)_/);
    }
  });
});
