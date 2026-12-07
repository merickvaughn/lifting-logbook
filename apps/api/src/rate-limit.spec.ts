import { PATH_METADATA } from '@nestjs/common/constants';
import { HealthController } from './health/health.controller';
import { addressKey, EXEMPT_PATHS, RATE_LIMIT_DEFAULTS, rateLimitOptionsFromEnv } from './rate-limit';

describe('rateLimitOptionsFromEnv', () => {
  it('uses the defaults when nothing is set', () => {
    expect(rateLimitOptionsFromEnv({})).toEqual(RATE_LIMIT_DEFAULTS);
  });

  it('reads each limit from its variable', () => {
    expect(
      rateLimitOptionsFromEnv({
        API_RATE_LIMIT_USER_MAX: '50',
        API_RATE_LIMIT_ADDRESS_MAX: '10',
        API_RATE_LIMIT_WINDOW_MS: '30000',
      }),
    ).toEqual({ userMax: 50, addressMax: 10, windowMs: 30_000 });
  });

  it.each(['0', '-5', '1.5', 'many'])('refuses %s rather than run without a limit', (raw) => {
    expect(() => rateLimitOptionsFromEnv({ API_RATE_LIMIT_USER_MAX: raw })).toThrow(
      'API_RATE_LIMIT_USER_MAX must be a positive integer',
    );
  });
});

describe('addressKey', () => {
  it.each([
    ['198.51.100.7', '198.51.100.7'],
    ['::ffff:198.51.100.7', '198.51.100.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::9', '2001:db8:1:2::/64'],
    ['2001:0db8:0001:0002:ffff::1', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['not-an-address', 'not-an-address'],
  ])('counts %s as %s', (address, key) => {
    expect(addressKey(address)).toBe(key);
  });
});

describe('EXEMPT_PATHS', () => {
  it("is exactly HealthController's routes, the paths the probes call", () => {
    const routes = Object.getOwnPropertyNames(HealthController.prototype)
      .filter((name) => name !== 'constructor')
      .map((name) => Reflect.getMetadata(PATH_METADATA, HealthController.prototype[name as keyof HealthController]))
      .filter((path): path is string => typeof path === 'string')
      .map((path) => `/${path}`);
    expect(new Set(routes)).toEqual(EXEMPT_PATHS);
  });
});
